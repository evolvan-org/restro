import { TRIAL_DAYS } from '@rms/entitlements';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Whole days left until `endsAt` (rounded up, so the last day reads "1 day"); never negative. The
 * rest of the signup day comes on top of the trial's days, and isn't counted as one more.
 */
export function trialDaysLeft(endsAt: string, now: Date = new Date()): number {
  const days = Math.ceil((new Date(endsAt).getTime() - now.getTime()) / DAY_MS);
  return Math.min(TRIAL_DAYS, Math.max(0, days));
}

/** "26 Dec 2026". */
export function formatTrialEnd(endsAt: string): string {
  return new Date(endsAt).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

/** "26 Dec, 04:00". */
export function formatLockTime(at: string): string {
  return new Date(at).toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}
