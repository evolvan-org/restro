import type { SubscriptionSummary } from '@rms/api-contract';
import { subscriptionState, type SubscriptionStatus } from '@rms/entitlements';

/** The subscription columns both the actor and the profile select. */
export type SubscriptionSummaryRecord = {
  status: SubscriptionStatus;
  interval: SubscriptionSummary['interval'];
  trialEndsAt: Date | null;
  currentPeriodEnd: Date | null;
  graceUntil: Date | null;
  pendingChangeAt: Date | null;
  package: { id: string; key: string; name: string };
  pendingPackage: { id: string; key: string; name: string } | null;
};

/** Prisma `subscription` select shared by `ActorRepository` and `ProfileRepository`. */
export const subscriptionSummarySelect = {
  status: true,
  interval: true,
  trialEndsAt: true,
  currentPeriodEnd: true,
  graceUntil: true,
  pendingChangeAt: true,
  package: { select: { id: true, key: true, name: true, isAllAccess: true } },
  pendingPackage: { select: { id: true, key: true, name: true } },
} as const;

export function toSubscriptionSummary(
  sub: SubscriptionSummaryRecord,
  now: Date,
): SubscriptionSummary {
  const state = subscriptionState(sub, now);
  const autoRenew = sub.status === 'ACTIVE' && sub.graceUntil !== null && state === 'ACTIVE';
  return {
    package: { id: sub.package.id, key: sub.package.key, name: sub.package.name },
    status: sub.status,
    state,
    interval: sub.interval,
    trialEndsAt: sub.trialEndsAt?.toISOString() ?? null,
    currentPeriodEnd: sub.currentPeriodEnd?.toISOString() ?? null,
    complimentary: sub.status === 'COMPLIMENTARY',
    pendingPackage: sub.pendingPackage,
    pendingChangeAt: sub.pendingChangeAt?.toISOString() ?? null,
    autoRenew,
    paymentRetrying: autoRenew && sub.currentPeriodEnd !== null && sub.currentPeriodEnd <= now,
  };
}
