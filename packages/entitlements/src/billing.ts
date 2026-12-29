import type { SubscriptionStatus } from './resolve';

/** Pure billing maths. Every amount is integer paise; prices are ex-GST. */

export type BillingInterval = 'MONTHLY' | 'ANNUAL';

/**
 * Monthly plans are invoiced. Razorpay auto-debit stays in the code but can't be started: its
 * scheduled charges have not been seen to work (REST-172).
 */
export const AUTO_DEBIT_ENABLED: boolean = false;

/** The end of a term that starts at `start`. */
export type TermEnd = (start: Date, interval: BillingInterval) => Date;

export const GST_RATE = 0.18;
const GST_PERCENT = Math.round(GST_RATE * 100);
const DAY_MS = 24 * 60 * 60 * 1000;

/** One term later in UTC, clamped to the month's last day (31 Jan + 1 month = 28/29 Feb). */
export function addTerm(start: Date, interval: BillingInterval): Date {
  const end = new Date(start);
  const day = end.getUTCDate();
  end.setUTCDate(1);
  end.setUTCMonth(end.getUTCMonth() + (interval === 'ANNUAL' ? 12 : 1));
  const lastDay = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + 1, 0)).getUTCDate();
  end.setUTCDate(Math.min(day, lastDay));
  return end;
}

export function priceFor(
  pkg: { monthlyPricePaise: number; annualPricePaise: number },
  interval: BillingInterval,
): number {
  return interval === 'ANNUAL' ? pkg.annualPricePaise : pkg.monthlyPricePaise;
}

/** GST on top of an ex-GST amount, rounded half-up to the paisa. */
export function withGst(amountPaise: number): {
  amountPaise: number;
  gstPaise: number;
  totalPaise: number;
} {
  const gstPaise = Math.floor((amountPaise * GST_PERCENT + 50) / 100);
  return { amountPaise, gstPaise, totalPaise: amountPaise + gstPaise };
}

export interface Proration {
  /** Unused value of the old price. */
  creditPaise: number;
  /** (new price - old price) x remaining days / term days; never negative. */
  chargePaise: number;
  remainingDays: number;
  termDays: number;
}

/**
 * Whole days, with today counted as remaining. A term renewed early has `periodStart` in the
 * future, so more than one term's worth of days can remain and the charge covers all of them.
 */
export function prorateUpgrade(input: {
  oldPricePaise: number;
  newPricePaise: number;
  periodStart: Date;
  periodEnd: Date;
  now: Date;
}): Proration {
  const { oldPricePaise, newPricePaise, periodStart, periodEnd, now } = input;
  const termDays = Math.max(1, Math.round((periodEnd.getTime() - periodStart.getTime()) / DAY_MS));
  const remainingDays = Math.max(0, Math.ceil((periodEnd.getTime() - now.getTime()) / DAY_MS));
  const share = (paise: number): number => Math.round((paise * remainingDays) / termDays);
  return {
    creditPaise: share(oldPricePaise),
    chargePaise: share(Math.max(0, newPricePaise - oldPricePaise)),
    remainingDays,
    termDays,
  };
}

/** Packages are ranked by `sortOrder`. */
export function isUpgrade(current: { sortOrder: number }, target: { sortOrder: number }): boolean {
  return target.sortOrder > current.sortOrder;
}

export interface QuotePackage {
  id: string;
  sortOrder: number;
  monthlyPricePaise: number;
  annualPricePaise: number;
}

export interface QuoteSubscription {
  status: SubscriptionStatus;
  package: QuotePackage;
  interval: BillingInterval | null;
  /** Locked at purchase; null when nothing was ever bought. */
  pricePaise: number | null;
  trialEndsAt: Date | null;
  currentPeriodStart: Date | null;
  currentPeriodEnd: Date | null;
  /** In the future while auto-debit is on. */
  graceUntil: Date | null;
  pendingPackageId: string | null;
  pendingChangeAt: Date | null;
}

export type QuoteKind = 'NEW' | 'RENEWAL' | 'UPGRADE';

export interface Quote {
  kind: QuoteKind;
  interval: BillingInterval;
  /** Ex-GST price of a full term, locked by this purchase. */
  pricePaise: number;
  /** Ex-GST amount due now. */
  amountPaise: number;
  gstPaise: number;
  totalPaise: number;
  creditPaise: number;
  /** How an upgrade's charge was worked out; null for full-price purchases. */
  proration: { remainingDays: number; termDays: number } | null;
  periodStart: Date;
  periodEnd: Date;
}

export type QuoteRefusal =
  /** A smaller annual package while an annual term is running: it has to be scheduled first. */
  | 'DOWNGRADE'
  /** The next term is already paid for, so another annual one can't be added. */
  | 'ALREADY_RENEWED'
  /** The move to a smaller package is already paid for. */
  | 'CHANGE_PAID'
  /** Free access with no end date already covers this package. */
  | 'ALREADY_INCLUDED'
  /** The prorated difference is zero. */
  | 'NOTHING_TO_PAY';

export type QuoteResult = { ok: true; quote: Quote } | { ok: false; reason: QuoteRefusal };

/** The end of the paid term that is running now, or null. */
export function runningTermEnd(
  sub: { status: SubscriptionStatus; currentPeriodEnd: Date | null },
  now: Date,
): Date | null {
  const end = sub.status === 'ACTIVE' ? sub.currentPeriodEnd : null;
  return end && end.getTime() > now.getTime() ? end : null;
}

/** The end of the free trial that is running now, or null. */
export function runningTrialEnd(
  sub: { status: SubscriptionStatus; trialEndsAt: Date | null },
  now: Date,
): Date | null {
  const end = sub.status === 'TRIALING' ? sub.trialEndsAt : null;
  return end && end.getTime() > now.getTime() ? end : null;
}

/** A scheduled change is paid for once the paid-up period runs past the date it takes effect. */
export function isPendingChangePaid(sub: {
  pendingPackageId: string | null;
  pendingChangeAt: Date | null;
  currentPeriodEnd: Date | null;
}): boolean {
  return (
    sub.pendingPackageId !== null &&
    sub.pendingChangeAt !== null &&
    sub.currentPeriodEnd !== null &&
    sub.pendingChangeAt.getTime() < sub.currentPeriodEnd.getTime()
  );
}

/** The unpaid invoice for the term that follows the one that has just ended. */
export interface DueInvoice {
  packageId: string;
  interval: BillingInterval;
  pricePaise: number;
  periodStart: Date;
}

/** Works out what `target` costs right now, or why it can't be bought. */
export function quote(input: {
  subscription: QuoteSubscription;
  target: QuotePackage;
  interval: BillingInterval;
  now: Date;
  /** Whatever is bought instead of this invoice covers the same dates. */
  due?: DueInvoice | null;
  endOfTerm?: TermEnd;
}): QuoteResult {
  const { subscription: sub, target, interval, now, due, endOfTerm = addTerm } = input;
  const samePackage = sub.package.id === target.id;
  const fullTerm = (kind: 'NEW' | 'RENEWAL', start: Date, pricePaise: number): QuoteResult => ({
    ok: true,
    quote: {
      kind,
      interval,
      pricePaise,
      ...withGst(pricePaise),
      creditPaise: 0,
      proration: null,
      periodStart: start,
      periodEnd: endOfTerm(start, interval),
    },
  });
  // The locked price is for the term that was bought; another interval pays today's price.
  const renewalPrice =
    samePackage && sub.pricePaise !== null && sub.interval === interval
      ? sub.pricePaise
      : priceFor(target, interval);

  const runningEnd = runningTermEnd(sub, now);
  if (!runningEnd) {
    // Complimentary, or active with no end date.
    const freeAccess =
      sub.status === 'COMPLIMENTARY' || (sub.status === 'ACTIVE' && !sub.currentPeriodEnd);
    if (freeAccess && !isUpgrade(sub.package, target)) {
      return { ok: false, reason: 'ALREADY_INCLUDED' };
    }
    const boughtBefore = samePackage && sub.status !== 'TRIALING' && sub.pricePaise !== null;
    // Bought during the trial, the term starts after the free days.
    const start = runningTrialEnd(sub, now) ?? due?.periodStart ?? now;
    const invoiced = due?.packageId === target.id && due.interval === interval;
    const kind = boughtBefore ? 'RENEWAL' : 'NEW';
    return fullTerm(kind, start, invoiced ? due.pricePaise : renewalPrice);
  }

  if (isPendingChangePaid(sub)) return { ok: false, reason: 'CHANGE_PAID' };

  if (isUpgrade(sub.package, target)) {
    const term = sub.interval ?? interval;
    const pricePaise = priceFor(target, term);
    const periodStart =
      sub.currentPeriodStart ??
      new Date(runningEnd.getTime() - (term === 'ANNUAL' ? 365 : 30) * DAY_MS);
    const { chargePaise, creditPaise, remainingDays, termDays } = prorateUpgrade({
      oldPricePaise: sub.pricePaise ?? priceFor(sub.package, term),
      newPricePaise: pricePaise,
      periodStart,
      periodEnd: runningEnd,
      // Free days left over from the trial aren't charged for.
      now: sub.trialEndsAt && sub.trialEndsAt > now ? sub.trialEndsAt : now,
    });
    if (chargePaise === 0) return { ok: false, reason: 'NOTHING_TO_PAY' };
    return {
      ok: true,
      quote: {
        kind: 'UPGRADE',
        interval: term,
        pricePaise,
        ...withGst(chargePaise),
        creditPaise,
        proration: { remainingDays, termDays },
        periodStart,
        periodEnd: runningEnd,
      },
    };
  }

  // Monthly plans are auto-debited from the end of what is paid for, so they need neither check.
  if (interval === 'ANNUAL') {
    if (!samePackage && sub.pendingPackageId !== target.id && sub.interval !== 'MONTHLY') {
      return { ok: false, reason: 'DOWNGRADE' };
    }
    if (sub.currentPeriodStart && sub.currentPeriodStart.getTime() > now.getTime()) {
      return { ok: false, reason: 'ALREADY_RENEWED' };
    }
  }
  return fullTerm('RENEWAL', runningEnd, renewalPrice);
}
