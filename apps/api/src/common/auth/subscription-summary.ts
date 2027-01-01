import type { SubscriptionSummary } from '@rms/api-contract';
import { termEnd } from '@rms/entitlements';

import { paymentDueAt } from '../billing/billing-terms';
import { planAccess, type PlanAccessRecord, planAccessSelect } from './plan-access';

/** The subscription columns both the actor and the profile select. */
export type SubscriptionSummaryRecord = PlanAccessRecord & {
  interval: SubscriptionSummary['interval'];
  pendingChangeAt: Date | null;
  package: { id: string; key: string; name: string };
  pendingPackage: { id: string; key: string; name: string } | null;
};

/** Prisma `subscription` select shared by `ActorRepository` and `ProfileRepository`. */
export const subscriptionSummarySelect = {
  ...planAccessSelect,
  interval: true,
  pendingChangeAt: true,
  package: { select: { id: true, key: true, name: true, isAllAccess: true } },
  pendingPackage: { select: { id: true, key: true, name: true } },
} as const;

export function toSubscriptionSummary(
  sub: SubscriptionSummaryRecord,
  now: Date,
): SubscriptionSummary {
  const { state, lock, locksAt } = planAccess(sub, now);
  const autoRenew = sub.graceUntil !== null && sub.graceUntil > now && state !== 'LAPSED';
  const end = termEnd(sub);
  const awaitsPayment = !autoRenew && end !== null && end <= now && state !== 'LAPSED';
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
    paymentRetrying: autoRenew && end !== null && end <= now,
    paymentDueBy: awaitsPayment ? paymentDueAt(end, sub.restaurant.timezone).toISOString() : null,
    lock,
    locksAt: autoRenew ? null : (locksAt?.toISOString() ?? null),
    fullLockAt: sub.fullLockAt && sub.fullLockAt > now ? sub.fullLockAt.toISOString() : null,
  };
}
