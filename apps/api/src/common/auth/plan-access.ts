import type { AccessLock } from '@rms/api-contract';
import {
  coveredUntil,
  type SubscriptionDates,
  type SubscriptionState,
  subscriptionState,
} from '@rms/entitlements';
import { businessDateFor, businessDayWindow } from '@rms/shared';

import { locksExactly, paymentDueAt } from '../billing/billing-terms';

/** Prisma `subscription` select for everything that decides whether a restaurant can be used. */
export const planAccessSelect = {
  status: true,
  trialEndsAt: true,
  currentPeriodEnd: true,
  graceUntil: true,
  fullLockAt: true,
  restaurant: { select: { timezone: true, dayClosingCutoffMinute: true } },
} as const;

export type PlanAccessRecord = SubscriptionDates & {
  fullLockAt: Date | null;
  restaurant: { timezone: string; dayClosingCutoffMinute: number };
};

export interface PlanAccess {
  state: SubscriptionState;
  lock: AccessLock;
  /** When access stops unless something is paid; null when it has no end. */
  locksAt: Date | null;
}

/** The end of the business day `end` falls in, so nobody is locked out in the middle of service. */
function endOfBusinessDay(end: Date, { restaurant }: PlanAccessRecord): Date {
  const { timezone, dayClosingCutoffMinute: cutoff } = restaurant;
  // An end exactly at the cutoff still belongs to the day that is closing.
  const lastMoment = new Date(end.getTime() - 1);
  return businessDayWindow(businessDateFor(lastMoment, timezone, cutoff), timezone, cutoff).endsAt;
}

export function planAccess(sub: PlanAccessRecord, now: Date): PlanAccess {
  const dueAt = (end: Date): Date => paymentDueAt(end, sub.restaurant.timezone);
  const locksAt = (end: Date): Date => (locksExactly() ? end : endOfBusinessDay(end, sub));
  const until = coveredUntil(sub, dueAt);
  const state = subscriptionState(sub, now, locksAt, dueAt);
  const noticePeriod = sub.fullLockAt !== null && sub.fullLockAt > now;
  return {
    state,
    lock: state !== 'LAPSED' ? 'NONE' : noticePeriod ? 'READ_ONLY' : 'FULL',
    locksAt: until && locksAt(until),
  };
}
