import type { GuestStatisticsRow, GuestStatisticsView } from '@rms/api-contract';
import { LAPSED_AFTER_DAYS, LAPSED_MIN_VISITS } from '@rms/api-contract';
import type { DateRangePreset } from '@rms/shared';

import { formatAmount } from '@/lib/format';

export const GUEST_VIEWS: ReadonlyArray<{ value: GuestStatisticsView; label: string }> = [
  { value: 'TOP_SPENDERS', label: 'Top spenders' },
  { value: 'MOST_FREQUENT', label: 'Most frequent' },
  { value: 'LAPSED', label: 'Lapsed regulars' },
  { value: 'NO_SHOWS', label: 'No-shows' },
];

export const VIEW_LABELS: Record<GuestStatisticsView, string> = {
  TOP_SPENDERS: 'top spenders',
  MOST_FREQUENT: 'most frequent',
  LAPSED: 'lapsed regulars',
  NO_SHOWS: 'no-shows',
};

export const VIEW_HELP: Record<GuestStatisticsView, string> = {
  TOP_SPENDERS:
    "Ranked by spend in the selected dates. Spend includes GST and excludes tips; a shared table's bill is credited to its main guest.",
  MOST_FREQUENT:
    'Ranked by visits in the selected dates, then by spend. Joining a shared table counts as a visit.',
  LAPSED: `Guests with ${LAPSED_MIN_VISITS} or more visits whose last visit was ${LAPSED_AFTER_DAYS} or more days ago. Figures are lifetime.`,
  NO_SHOWS:
    "Ranked by no-shows, then cancellations. Cancellations can be made by staff, so they aren't always the guest's doing.",
};

export const RANGE_OPTIONS: ReadonlyArray<{ value: DateRangePreset; label: string }> = [
  { value: 'today', label: 'Today' },
  { value: 'yesterday', label: 'Yesterday' },
  { value: 'last7', label: 'Last 7 days' },
  { value: 'last30', label: 'Last 30 days' },
  { value: 'thisMonth', label: 'This month' },
  { value: 'allTime', label: 'All time' },
  { value: 'custom', label: 'Custom range' },
];

export function formatCount(value: number, singular: string, plural = `${singular}s`): string {
  return `${value} ${value === 1 ? singular : plural}`;
}

function localDay(value: string, timezone: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(new Date(value));
}

/** Whole restaurant-local days from `value` to now. */
export function daysSince(value: string, timezone: string, now = new Date()): number {
  const then = Date.parse(`${localDay(value, timezone)}T00:00:00Z`);
  const today = Date.parse(`${localDay(now.toISOString(), timezone)}T00:00:00Z`);
  return Math.max(0, Math.round((today - then) / 86_400_000));
}

export function formatShortDate(value: string, timezone: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    timeZone: timezone,
  }).format(new Date(value));
}

export function formatLongDate(value: string, timezone: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: timezone,
  }).format(new Date(value));
}

export function agoText(value: string, timezone: string): string {
  const days = daysSince(value, timezone);
  if (days === 0) return 'Today';
  return `${formatCount(days, 'day')} ago`;
}

/** The headline figure and its caption on the right of a list row. */
export function rowMetric(
  view: GuestStatisticsView,
  row: GuestStatisticsRow,
  currency: string,
): { value: string; caption: string } {
  switch (view) {
    case 'TOP_SPENDERS':
      return { value: formatAmount(row.spend, currency), caption: 'Spend' };
    case 'MOST_FREQUENT':
      return { value: String(row.visits), caption: row.visits === 1 ? 'Visit' : 'Visits' };
    case 'LAPSED':
      return { value: formatAmount(row.spend, currency), caption: 'Lifetime spend' };
    case 'NO_SHOWS':
      return { value: String(row.noShows), caption: 'No-shows' };
  }
}

/** The second line of a list row. */
export function rowDetail(
  view: GuestStatisticsView,
  row: GuestStatisticsRow,
  timezone: string,
  currency: string,
): { text: string; emphasis: boolean } {
  const last = row.lastVisitAt;
  switch (view) {
    case 'TOP_SPENDERS':
      return {
        text: last ? `Last visit ${formatShortDate(last, timezone)}` : '—',
        emphasis: false,
      };
    case 'MOST_FREQUENT':
      return {
        text: `${formatAmount(row.spend, currency)} spent${last ? ` · last ${formatShortDate(last, timezone)}` : ''}`,
        emphasis: false,
      };
    case 'LAPSED':
      return {
        text: last ? `${daysSince(last, timezone)} days since last visit` : '—',
        emphasis: true,
      };
    case 'NO_SHOWS':
      return {
        text: `${formatCount(row.cancellations, 'cancellation')}${last ? ` · last ${formatShortDate(last, timezone)}` : ''}`,
        emphasis: false,
      };
  }
}
