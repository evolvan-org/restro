const DAY_MS = 24 * 60 * 60 * 1000;

/** Whole days left until `endsAt` (rounded up, so the last day reads "1 day"); never negative. */
export function trialDaysLeft(endsAt: string, now: Date = new Date()): number {
  return Math.max(0, Math.ceil((new Date(endsAt).getTime() - now.getTime()) / DAY_MS));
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
