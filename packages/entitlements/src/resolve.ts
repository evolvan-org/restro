import { ALL_FEATURES, type Feature, isFeature } from './features';

export const TRIAL_DAYS = 14;

export type SubscriptionStatus = 'TRIALING' | 'ACTIVE' | 'COMPLIMENTARY' | 'EXPIRED' | 'CANCELED';

export type SubscriptionState = 'TRIAL' | 'ACTIVE' | 'LAPSED';

/** All-access packages get the whole catalog; otherwise the stored keys that are in the catalog. */
export function resolveFeatures(input: {
  isAllAccess: boolean;
  keys: readonly string[];
}): Feature[] {
  if (input.isAllAccess) return [...ALL_FEATURES];
  return [...new Set(input.keys.filter(isFeature))];
}

export interface SubscriptionDates {
  status: SubscriptionStatus;
  trialEndsAt: Date | null;
  currentPeriodEnd: Date | null;
  /** How long auto-debit gets to collect a late charge. */
  graceUntil: Date | null;
}

/** When the trial or paid term ends (or ended); null when it has no end date. */
export function termEnd(
  sub: Pick<SubscriptionDates, 'status' | 'trialEndsAt' | 'currentPeriodEnd'>,
): Date | null {
  if (sub.status === 'TRIALING') return sub.trialEndsAt;
  return sub.status === 'ACTIVE' ? sub.currentPeriodEnd : null;
}

/**
 * The last moment that is covered: the time to pay the invoice that comes when a trial or term
 * ends (`dueAt`), or the wait for a late auto-debit charge.
 */
export function coveredUntil(
  sub: SubscriptionDates,
  dueAt: (end: Date) => Date = (end) => end,
): Date | null {
  const end = termEnd(sub);
  if (!end) return null;
  const due = dueAt(end);
  return sub.graceUntil && sub.graceUntil > due ? sub.graceUntil : due;
}

/** `locksAt` can put the lapse later than the end itself, e.g. at the end of the business day. */
export function subscriptionState(
  sub: SubscriptionDates,
  now: Date,
  locksAt: (end: Date) => Date = (end) => end,
  dueAt?: (end: Date) => Date,
): SubscriptionState {
  const until = coveredUntil(sub, dueAt);
  const covered = until !== null && locksAt(until).getTime() > now.getTime();
  switch (sub.status) {
    case 'COMPLIMENTARY':
      return 'ACTIVE';
    case 'TRIALING':
      return covered ? 'TRIAL' : 'LAPSED';
    case 'ACTIVE':
      return until === null || covered ? 'ACTIVE' : 'LAPSED';
    case 'EXPIRED':
    case 'CANCELED':
      return 'LAPSED';
  }
}
