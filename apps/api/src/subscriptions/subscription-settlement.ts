import {
  addTerm,
  isPendingChangePaid,
  isUpgrade,
  type QuoteKind,
  type QuoteSubscription,
  runningTermEnd,
} from '@rms/entitlements';

export interface SettledPayment {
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
   * and starts when the running term ends. `superseded`: an equal or larger package was put on the
   * restaurant while this upgrade was being paid, so there is nothing left to apply.
   */
  outcome: 'applied' | 'scheduled' | 'superseded';
  update: SubscriptionTerms | null;
  /** Copy the package's current modules onto the restaurant. */
  snapshot: boolean;
  /** What the payment covers, worked out at capture rather than at checkout. */
  periodStart: Date;
  periodEnd: Date;
}

/**
 * What a captured payment does to the subscription as it is now. The subscription may have changed
 * since checkout (another payment, an admin override), so nothing here trusts the quoted dates.
 */
export function settle(sub: QuoteSubscription, payment: SettledPayment, now: Date): Settlement {
  const packageChanged = sub.package.id !== payment.package.id;
  const bought = {
    packageId: payment.package.id,
    interval: payment.interval,
    pricePaise: payment.pricePaise,
  };
  const noPending = { pendingPackageId: null, pendingChangeAt: null };

  if (payment.kind === 'UPGRADE') {
    const period = { periodStart: payment.periodStart, periodEnd: payment.periodEnd };
    if (!isUpgrade(sub.package, payment.package)) {
      return { outcome: 'superseded', update: null, snapshot: false, ...period };
    }
    return {
      outcome: 'applied',
      update: { ...bought, ...(!isPendingChangePaid(sub) && noPending) },
      snapshot: true,
      ...period,
    };
  }

  const runningEnd = runningTermEnd(sub, now);
  const periodStart = runningEnd ?? now;
  const periodEnd = addTerm(periodStart, payment.interval);
  const period = { periodStart, periodEnd };

  if (runningEnd && isPendingChangePaid(sub)) {
    // A second payment on top of a paid change only adds time.
    return {
      outcome: 'applied',
      update: { currentPeriodEnd: periodEnd },
      snapshot: false,
      ...period,
    };
  }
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
