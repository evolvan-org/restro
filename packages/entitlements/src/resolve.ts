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

export function subscriptionState(
  sub: {
    status: SubscriptionStatus;
    trialEndsAt: Date | null;
    currentPeriodEnd: Date | null;
    /** Only while auto-debit is on: how long to wait for a late renewal charge. */
    graceUntil: Date | null;
  },
  now: Date,
): SubscriptionState {
  switch (sub.status) {
    case 'COMPLIMENTARY':
      return 'ACTIVE';
    case 'TRIALING':
      return sub.trialEndsAt !== null && sub.trialEndsAt.getTime() > now.getTime()
        ? 'TRIAL'
        : 'LAPSED';
    case 'ACTIVE':
      return sub.currentPeriodEnd !== null &&
        sub.currentPeriodEnd.getTime() <= now.getTime() &&
        (sub.graceUntil === null || sub.graceUntil.getTime() <= now.getTime())
        ? 'LAPSED'
        : 'ACTIVE';
    case 'EXPIRED':
    case 'CANCELED':
      return 'LAPSED';
  }
}
