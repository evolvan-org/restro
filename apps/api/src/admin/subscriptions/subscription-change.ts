import type { AdminSubscriptionChange, BillingIntervalValue } from '@rms/api-contract';
import type { SubscriptionStatus } from '@rms/entitlements';

const DAY_MS = 24 * 60 * 60 * 1000;

export interface SubscriptionTerms {
  status: SubscriptionStatus;
  trialEndsAt: Date | null;
  currentPeriodEnd: Date | null;
}

/** The end of the running trial or term; null when it has no end date or has already ended. */
export function runningEnd(sub: SubscriptionTerms, now: Date): Date | null {
  const end =
    sub.status === 'TRIALING'
      ? sub.trialEndsAt
      : sub.status === 'ACTIVE'
        ? sub.currentPeriodEnd
        : null;
  return end && end > now ? end : null;
}

/** One term later in UTC, clamped to the month's last day (31 Jan + 1 month = 28/29 Feb). */
export function addTerm(from: Date, interval: BillingIntervalValue): Date {
  const end = new Date(from);
  const day = end.getUTCDate();
  end.setUTCDate(1);
  end.setUTCMonth(end.getUTCMonth() + (interval === 'ANNUAL' ? 12 : 1));
  const lastDay = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + 1, 0)).getUTCDate();
  end.setUTCDate(Math.min(day, lastDay));
  return end;
}

/** End date for a package change that applies now: as requested, else kept, else one new term. */
export function periodEndFor(
  requested: AdminSubscriptionChange['currentPeriodEnd'],
  current: SubscriptionTerms | null,
  interval: BillingIntervalValue,
  now: Date,
): Date | null {
  if (requested !== undefined) return requested === null ? null : new Date(requested);
  return (current && runningEnd(current, now)) ?? addTerm(now, interval);
}

export type Extension =
  { status: 'TRIALING'; trialEndsAt: Date } | { status: 'ACTIVE'; currentPeriodEnd: Date };

/**
 * Adds days to the trial, or to the paid term once the restaurant has had one. Ended access is
 * restored, counting from now. Null when there is no end date to extend.
 */
export function extend(sub: SubscriptionTerms, days: number, now: Date): Extension | null {
  if (sub.status === 'COMPLIMENTARY') return null;
  if (sub.status === 'ACTIVE' && !sub.currentPeriodEnd) return null;
  const from = (end: Date | null): Date =>
    new Date(Math.max(end?.getTime() ?? 0, now.getTime()) + days * DAY_MS);

  return sub.status === 'TRIALING' || !sub.currentPeriodEnd
    ? { status: 'TRIALING', trialEndsAt: from(sub.trialEndsAt) }
    : { status: 'ACTIVE', currentPeriodEnd: from(sub.currentPeriodEnd) };
}
