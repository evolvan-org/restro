const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
export const DAY_MS = 24 * HOUR_MS;

/** The Restro team works in India, so every date reads in IST whatever the browser is set to. */
function formatter(options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  return new Intl.DateTimeFormat('en-GB', { ...options, timeZone: 'Asia/Kolkata' });
}

const DATE = formatter({ day: 'numeric', month: 'short', year: 'numeric' });
const TIME = formatter({ hour: '2-digit', minute: '2-digit' });

/** "8 Jan 2027" */
export function formatDate(date: Date): string {
  return DATE.format(date);
}

/** "14:22" */
export function formatTime(date: Date): string {
  return TIME.format(date);
}

/** Whole calendar days from `from` to `to` in IST. */
function calendarDays(from: Date, to: Date): number {
  const IST_OFFSET_MS = 5.5 * HOUR_MS;
  const day = (date: Date): number => Math.floor((date.getTime() + IST_OFFSET_MS) / DAY_MS);
  return day(to) - day(from);
}

/** "12 min ago", "3 h ago", "Yesterday", "5 days ago", then the date after a month. */
export function formatAgo(date: Date, now: Date): string {
  const elapsed = now.getTime() - date.getTime();
  const days = calendarDays(date, now);
  if (elapsed < MINUTE_MS) return 'Just now';
  if (elapsed < HOUR_MS) return `${Math.floor(elapsed / MINUTE_MS)} min ago`;
  if (days <= 0) return `${Math.floor(elapsed / HOUR_MS)} h ago`;
  if (days === 1) return 'Yesterday';
  return days <= 30 ? `${days} days ago` : formatDate(date);
}
