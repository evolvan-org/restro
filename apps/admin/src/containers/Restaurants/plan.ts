import type { AdminRestaurantRow } from '@rms/api-contract';

import { DAY_MS, formatDate } from '@/lib/dates';

export type PlanStatus = 'Trial' | 'Active' | 'Expired' | 'Complimentary' | 'No plan';

type Plan = Pick<
  AdminRestaurantRow,
  'status' | 'state' | 'interval' | 'trialEndsAt' | 'currentPeriodEnd' | 'complimentary'
>;

const STATE_LABELS = { TRIAL: 'Trial', ACTIVE: 'Active', LAPSED: 'Expired' } as const;

export const INTERVAL_LABELS = { MONTHLY: 'Monthly', ANNUAL: 'Annual' } as const;

export function planStatus({ state, complimentary }: Plan): PlanStatus {
  if (complimentary) return 'Complimentary';
  return state ? STATE_LABELS[state] : 'No plan';
}

/** The trial's end until the restaurant has had a paid term, then the term's end. */
export function planEnd({ status, trialEndsAt, currentPeriodEnd }: Plan): Date | null {
  if (status === 'COMPLIMENTARY') return null;
  const end = status === 'TRIALING' ? trialEndsAt : (currentPeriodEnd ?? trialEndsAt);
  return end ? new Date(end) : null;
}

export function planTerm(plan: Plan): string | null {
  if (!plan.status) return null;
  if (plan.complimentary) return 'Backfill';
  return plan.interval ? INTERVAL_LABELS[plan.interval] : 'Trial';
}

/** The end date and what to say under it; `urgent` under 3 days, or once access has ended. */
export function planDates(
  plan: Plan,
  now: Date,
): { name: string; date: string; note: string | null; urgent: boolean } {
  const status = planStatus(plan);
  if (status === 'No plan') return { name: 'Ends', date: '—', note: null, urgent: false };

  const end = planEnd(plan);
  if (status === 'Expired') {
    // A plan canceled early is expired before its end date.
    if (!end || end > now) return { name: 'Ended', date: 'Ended early', note: null, urgent: true };
    const days = Math.floor((now.getTime() - end.getTime()) / DAY_MS);
    return {
      name: 'Lapsed',
      date: formatDate(end),
      note: days < 1 ? 'Expired today' : `Expired ${days} ${days === 1 ? 'day' : 'days'}`,
      urgent: true,
    };
  }
  if (!end) return { name: 'Ends', date: 'No expiry', note: null, urgent: false };
  // The 7 days to pay the invoice that follows.
  if (end <= now)
    return { name: 'Ended', date: formatDate(end), note: 'Payment due', urgent: true };
  if (status === 'Active') {
    return { name: 'Renews', date: formatDate(end), note: null, urgent: false };
  }
  const left = Math.ceil((end.getTime() - now.getTime()) / DAY_MS);
  return {
    name: 'Trial ends',
    date: formatDate(end),
    note: `${left} ${left === 1 ? 'day' : 'days'} left`,
    urgent: left < 3,
  };
}

/** The API refuses to extend a plan that has no end date. */
export function canExtend(plan: Plan): boolean {
  if (!plan.status || plan.status === 'COMPLIMENTARY') return false;
  return plan.status !== 'ACTIVE' || plan.currentPeriodEnd !== null;
}

/** Mirrors the API: days count from the end date, or from now once access has ended. */
export function extendedEnd(plan: Plan, days: number, now: Date): Date {
  const from = Math.max(planEnd(plan)?.getTime() ?? 0, now.getTime());
  return new Date(from + days * DAY_MS);
}

/** The end a package change can wait for: a running trial or term, never one already over. */
export function runningEnd(plan: Plan, now: Date): Date | null {
  if (plan.status !== 'TRIALING' && plan.status !== 'ACTIVE') return null;
  const end = planEnd(plan);
  return end && end > now ? end : null;
}
