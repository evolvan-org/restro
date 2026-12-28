import {
  addTerm,
  isUpgrade,
  type QuoteKind,
  type QuoteSubscription,
  runningTermEnd,
  runningTrialEnd,
  type TermEnd,
  termEnd,
} from '@rms/entitlements';

/** The subscription a checkout was priced against. */
export interface CheckoutBasis {
  baseStatus: QuoteSubscription['status'] | null;
  basePackageId: string | null;
  basePricePaise: number | null;
  basePeriodEnd: Date | null;
}

/** How long auto-debit gets to collect a renewal before the plan lapses. */
const GRACE_DAYS = 7;

export function graceAfter(periodEnd: Date): Date {
  return new Date(periodEnd.getTime() + GRACE_DAYS * 24 * 60 * 60_000);
}

export function checkoutBasis(
  sub: QuoteSubscription,
): CheckoutBasis & { baseStatus: QuoteSubscription['status']; basePackageId: string } {
  return {
    baseStatus: sub.status,
    basePackageId: sub.package.id,
    basePricePaise: sub.pricePaise,
    basePeriodEnd: sub.currentPeriodEnd,
  };
}

export interface SettledPayment extends CheckoutBasis {
  kind: QuoteKind;
  interval: 'MONTHLY' | 'ANNUAL';
  pricePaise: number;
  package: { id: string; sortOrder: number };
  periodStart: Date;
  periodEnd: Date;
}

export interface SubscriptionTerms {
  packageId?: string;
  status?: 'ACTIVE';
  interval?: 'MONTHLY' | 'ANNUAL';
  pricePaise?: number;
  trialEndsAt?: null;
  currentPeriodStart?: Date;
  currentPeriodEnd?: Date;
  graceUntil?: Date;
  pendingPackageId?: string | null;
  pendingChangeAt?: Date | null;
}

export interface Settlement {
  /**
   * `applied`: the package is on the subscription now. `scheduled`: a smaller package is paid for
   * and starts when the running term ends. `outdated`: the subscription changed after this checkout
   * was priced, so nothing is applied and the money has to be refunded.
   */
  outcome: 'applied' | 'scheduled' | 'outdated';
  update: SubscriptionTerms | null;
  /** Copy the package's current modules onto the restaurant. */
  snapshot: boolean;
  /** What the payment covers, worked out at capture rather than at checkout. */
  periodStart: Date;
  periodEnd: Date;
}

/** The quoted price only holds for the subscription it was worked out from. */
export function basisMatches(sub: QuoteSubscription, basis: CheckoutBasis): boolean {
  const current = checkoutBasis(sub);
  return (
    current.baseStatus === basis.baseStatus &&
    current.basePackageId === basis.basePackageId &&
    current.basePricePaise === basis.basePricePaise &&
    current.basePeriodEnd?.getTime() === basis.basePeriodEnd?.getTime()
  );
}

function isOutdated(sub: QuoteSubscription, payment: SettledPayment, now: Date): boolean {
  return (
    !basisMatches(sub, payment) ||
    // An upgrade only covers the rest of a term, so it is worth nothing once that term has ended.
    (payment.kind === 'UPGRADE' && !runningTermEnd(sub, now))
  );
}

/**
 * What a captured payment does to the subscription as it is now. A checkout can be paid long after
 * it was opened, so one priced against a different subscription is refused, and a full term starts
 * from the dates at capture rather than the quoted ones.
 */
export function settle(
  sub: QuoteSubscription,
  payment: SettledPayment,
  now: Date,
  /** `dueFrom`: the start of the term an unpaid invoice is for, which this payment then covers. */
  { dueFrom = null, endOfTerm = addTerm }: { dueFrom?: Date | null; endOfTerm?: TermEnd } = {},
): Settlement {
  const packageChanged = sub.package.id !== payment.package.id;
  const bought = {
    packageId: payment.package.id,
    interval: payment.interval,
    pricePaise: payment.pricePaise,
  };
  const noPending = { pendingPackageId: null, pendingChangeAt: null };

  const quoted = { periodStart: payment.periodStart, periodEnd: payment.periodEnd };

  if (isOutdated(sub, payment, now)) {
    return { outcome: 'outdated', update: null, snapshot: false, ...quoted };
  }
  if (payment.kind === 'UPGRADE') {
    return { outcome: 'applied', update: { ...bought, ...noPending }, snapshot: true, ...quoted };
  }

  const runningEnd = runningTermEnd(sub, now);
  const trialEnd = runningTrialEnd(sub, now);
  const periodStart = runningEnd ?? trialEnd ?? dueFrom ?? now;
  const periodEnd = endOfTerm(periodStart, payment.interval);
  const period = { periodStart, periodEnd };

  if (runningEnd && packageChanged && !isUpgrade(sub.package, payment.package)) {
    return {
      outcome: 'scheduled',
      update: {
        currentPeriodEnd: periodEnd,
        pendingPackageId: payment.package.id,
        pendingChangeAt: runningEnd,
      },
      snapshot: false,
      ...period,
    };
  }
  return {
    outcome: 'applied',
    update: {
      ...bought,
      ...noPending,
      status: 'ACTIVE',
      // Bought during the trial, the free days stay and an upgrade must not charge for them.
      ...(!trialEnd && { trialEndsAt: null }),
      currentPeriodStart: periodStart,
      currentPeriodEnd: periodEnd,
    },
    // A same-package renewal keeps the modules the restaurant bought.
    snapshot: packageChanged || payment.kind === 'NEW',
    ...period,
  };
}

export interface ChargeSettlement {
  kind: Exclude<QuoteKind, 'UPGRADE'>;
  update: SubscriptionTerms;
  snapshot: boolean;
  periodStart: Date;
  periodEnd: Date;
}

/** What one auto-debited month does: follows on from the trial or last term unless the plan had lapsed. */
export function settleCharge(
  sub: QuoteSubscription,
  mandate: { package: { id: string }; pricePaise: number },
  billingEnd: Date | null,
  now: Date,
): ChargeSettlement {
  const paidUntil = termEnd(sub);
  const continues = paidUntil !== null && (paidUntil > now || (sub.graceUntil ?? 0) > now);
  const periodStart = continues ? paidUntil : now;
  const month = addTerm(periodStart, 'MONTHLY');
  // Razorpay bills on the original day (31 Jan, 28 Feb, 31 Mar); never end before its next charge.
  const periodEnd = billingEnd && billingEnd > month ? billingEnd : month;
  const boughtBefore =
    sub.package.id === mandate.package.id && sub.status !== 'TRIALING' && sub.pricePaise !== null;
  return {
    kind: boughtBefore ? 'RENEWAL' : 'NEW',
    update: {
      packageId: mandate.package.id,
      status: 'ACTIVE',
      interval: 'MONTHLY',
      pricePaise: mandate.pricePaise,
      trialEndsAt: null,
      currentPeriodStart: periodStart,
      currentPeriodEnd: periodEnd,
      graceUntil: graceAfter(periodEnd),
      pendingPackageId: null,
      pendingChangeAt: null,
    },
    // A same-package renewal keeps the modules the restaurant bought.
    snapshot: !boughtBefore,
    periodStart,
    periodEnd,
  };
}
