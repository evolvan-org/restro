import { TRIAL_DAYS } from '@rms/entitlements';

import { startOfDayAfter } from '../common/billing/billing-terms';

/** Length of a new free trial in milliseconds. */
export const TRIAL_PERIOD_MS = Symbol('TRIAL_PERIOD_MS');

const UNIT_MS = { s: 1000, m: 60_000, h: 60 * 60_000, d: 24 * 60 * 60_000 } as const;
export const DEFAULT_TRIAL_PERIOD_MS = TRIAL_DAYS * UNIT_MS.d;

/**
 * The trial covers the rest of today and 14 full days, so the first invoice comes at the start of
 * the next one: picked on the 10th, free to the 24th, invoiced on the 25th.
 */
export function trialEnd(now: Date, timezone: string, periodMs: number): Date {
  return periodMs === DEFAULT_TRIAL_PERIOD_MS
    ? startOfDayAfter(now, TRIAL_DAYS + 1, timezone)
    : new Date(now.getTime() + periodMs);
}

/** "30s", "2m", "1h" or "14d" in milliseconds; null for anything else. */
export function parseTrialPeriod(value: string): number | null {
  const match = /^([1-9]\d{0,4})([smhd])$/.exec(value.trim());
  return match ? Number(match[1]) * UNIT_MS[match[2] as keyof typeof UNIT_MS] : null;
}
