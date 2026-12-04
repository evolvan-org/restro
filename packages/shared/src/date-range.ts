/**
 * Date-range presets resolved against a restaurant-local "today" (`YYYY-MM-DD`). Pure and
 * framework-free: the web resolves presets in the restaurant's timezone, the API takes the
 * resulting inclusive `from`/`to` dates.
 */

export const DATE_RANGE_PRESETS = [
  'today',
  'yesterday',
  'last7',
  'last30',
  'thisMonth',
  'allTime',
  'custom',
] as const;

export type DateRangePreset = (typeof DATE_RANGE_PRESETS)[number];

export type LocalDateRange = { from: string; to: string };

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

export function isDateRangePreset(value: unknown): value is DateRangePreset {
  return typeof value === 'string' && (DATE_RANGE_PRESETS as readonly string[]).includes(value);
}

/** Today's calendar date in `timeZone`, as `YYYY-MM-DD`. */
export function todayInTimeZone(timeZone: string, now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const part = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((entry) => entry.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
}

/** Adds whole days to a `YYYY-MM-DD` date (calendar arithmetic, no timezone involved). */
export function addDays(date: string, days: number): string {
  if (!DATE_ONLY.test(date)) throw new RangeError(`Invalid date: ${date}`);
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

/**
 * Inclusive range for a preset. Returns `null` for `allTime` (the server resolves it from the
 * first bill) and for `custom` (the caller supplies its own dates).
 */
export function resolveDateRangePreset(
  preset: DateRangePreset,
  today: string,
): LocalDateRange | null {
  switch (preset) {
    case 'today':
      return { from: today, to: today };
    case 'yesterday': {
      const yesterday = addDays(today, -1);
      return { from: yesterday, to: yesterday };
    }
    case 'last7':
      return { from: addDays(today, -6), to: today };
    case 'last30':
      return { from: addDays(today, -29), to: today };
    case 'thisMonth':
      return { from: `${today.slice(0, 8)}01`, to: today };
    case 'allTime':
    case 'custom':
      return null;
  }
}
