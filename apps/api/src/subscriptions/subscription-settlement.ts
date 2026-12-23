import {
  addTerm,
  isUpgrade,
  type QuoteKind,
  type QuoteSubscription,
  runningTermEnd,
} from '@rms/entitlements';

/** The subscription a checkout was priced against. */
export interface CheckoutBasis {
  baseStatus: QuoteSubscription['status'] | null;
  basePackageId: string | null;
  basePricePaise: number | null;
  basePeriodEnd: Date | null;
}

export function checkoutBasis(sub: QuoteSubscription): CheckoutBasis {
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
function isOutdated(sub: QuoteSubscription, payment: SettledPayment, now: Date): boolean {
  const current = checkoutBasis(sub);
  return (
    current.baseStatus !== payment.baseStatus ||
    current.basePackageId !== payment.basePackageId ||
    current.basePricePaise !== payment.basePricePaise ||
    current.basePeriodEnd?.getTime() !== payment.basePeriodEnd?.getTime() ||
    // An upgrade only covers the rest of a term, so it is worth nothing once that term has ended.
    (payment.kind === 'UPGRADE' && !runningTermEnd(sub, now))
  );
}

/**
 * What a captured payment does to the subscription as it is now. A checkout can be paid long after
 * it was opened, so one priced against a different subscription is refused, and a full term starts
 * from the dates at capture rather than the quoted ones.
 */
export function settle(sub: QuoteSubscription, payment: SettledPayment, now: Date): Settlement {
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
  const periodStart = runningEnd ?? now;
  const periodEnd = addTerm(periodStart, payment.interval);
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
      trialEndsAt: null,
      currentPeriodStart: periodStart,
      currentPeriodEnd: periodEnd,
    },
    // A same-package renewal keeps the modules the restaurant bought.
    snapshot: packageChanged || payment.kind === 'NEW',
    ...period,
  };
}
