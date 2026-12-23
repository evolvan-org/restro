import { TRIAL_DAYS } from '@rms/entitlements';

/** Length of a new free trial in milliseconds. */
export const TRIAL_PERIOD_MS = Symbol('TRIAL_PERIOD_MS');

const UNIT_MS = { s: 1000, m: 60_000, h: 60 * 60_000, d: 24 * 60 * 60_000 } as const;
export const DEFAULT_TRIAL_PERIOD_MS = TRIAL_DAYS * UNIT_MS.d;

/** "30s", "2m", "1h" or "14d" in milliseconds; null for anything else. */
export function parseTrialPeriod(value: string): number | null {
  const match = /^([1-9]\d{0,4})([smhd])$/.exec(value.trim());
  return match ? Number(match[1]) * UNIT_MS[match[2] as keyof typeof UNIT_MS] : null;
}
