import type { AssistantUnit } from '@rms/api-contract';

import { formatAmount } from '@/lib/format';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function formatValue(value: number | null, unit: AssistantUnit): string {
  if (value === null) return '—';
  if (unit === 'money') return formatAmount(String(value), 'INR');
  if (unit === 'percent') return `${value.toLocaleString('en-IN', { maximumFractionDigits: 1 })}%`;
  return value.toLocaleString('en-IN', { maximumFractionDigits: 2 });
}

/** "2026-01-02T20:00" (restaurant-local) → "2 Jan, 8:00 PM". */
export function formatLocalDateTime(value: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/.exec(value);
  if (!match) return value;
  const [, , month, day, hour, minute] = match;
  const date = `${Number(day)} ${MONTHS[Number(month) - 1]}`;
  if (hour === undefined || minute === undefined) return date;
  const h = Number(hour);
  return `${date}, ${h % 12 || 12}:${minute} ${h < 12 ? 'AM' : 'PM'}`;
}

function parts(day: string): { y: number; m: number; d: number } {
  const [y, m, d] = day.split('-').map(Number);
  return { y: y ?? 0, m: m ?? 1, d: d ?? 1 };
}

/** "1–11 Dec 2026"; the year is dropped when it is the current one and `short` is set. */
export function rangeLabel(from: string, to: string, short = false): string {
  const a = parts(from);
  const b = parts(to);
  const year = short && b.y === new Date().getFullYear() ? '' : ` ${b.y}`;
  if (from === to) return `${b.d} ${MONTHS[b.m - 1]}${year}`;
  if (a.y === b.y && a.m === b.m) return `${a.d}–${b.d} ${MONTHS[b.m - 1]}${year}`;
  if (a.y === b.y) return `${a.d} ${MONTHS[a.m - 1]} – ${b.d} ${MONTHS[b.m - 1]}${year}`;
  return `${a.d} ${MONTHS[a.m - 1]} ${a.y} – ${b.d} ${MONTHS[b.m - 1]} ${b.y}`;
}

type StepInput =
  | {
      from?: unknown;
      to?: unknown;
      dateField?: unknown;
      groupBy?: unknown;
      compareTo?: unknown;
      compareWithPrevious?: unknown;
      filters?: unknown;
    }
  | undefined;

const COMPARE_LABELS: Record<string, string> = {
  previous: 'vs the days before',
  lastWeek: 'vs last week',
  lastMonth: 'vs last month',
  lastYear: 'vs last year',
};

/** What makes one step different from the next: the grouping, the filter and the comparison. */
function stepExtras(input: StepInput): string[] {
  const extras: string[] = [];
  if (typeof input?.groupBy === 'string') {
    extras.push(`by ${input.groupBy.replace(/([A-Z])/g, ' $1').toLowerCase()}`);
  }
  if (input?.filters && typeof input.filters === 'object') {
    const named = Object.values(input.filters).filter(
      (value): value is string => typeof value === 'string',
    );
    if (named.length) extras.push(named.join(', '));
  }
  const compare =
    typeof input?.compareTo === 'string'
      ? input.compareTo
      : input?.compareWithPrevious === true
        ? 'previous'
        : null;
  if (compare) extras.push(COMPARE_LABELS[compare] ?? 'vs before');
  return extras;
}

/**
 * The step chip shown while Chotu runs a tool, e.g. "Reading bills · 1–11 Dec 2026" or
 * "Comparing orders · 1–17 Dec 2026 · by category · vs last month".
 */
export function stepLabel(toolName: string, input: StepInput): string {
  const base = baseStepLabel(toolName, input);
  const extras = stepExtras(input);
  if (!extras.length) return base;
  const compared = extras.some((e) => e.startsWith('vs '));
  return `${compared ? base.replace(/^Reading/, 'Comparing') : base} · ${extras.join(' · ')}`;
}

function baseStepLabel(toolName: string, input: StepInput): string {
  const from = typeof input?.from === 'string' ? input.from : null;
  const to = typeof input?.to === 'string' ? input.to : null;
  const range = from && to ? rangeLabel(from, to) : null;
  const span = from && to ? (Date.parse(to) - Date.parse(from)) / 86_400_000 + 1 : 0;
  const endsToday = to === new Date().toLocaleDateString('en-CA');
  const withDetail = (label: string, detail: string | null): string =>
    detail ? `${label} · ${detail}` : label;
  switch (toolName) {
    case 'reservations':
      return withDetail(
        'Reading reservations',
        range && `${input?.dateField === 'created' ? 'created' : 'visiting'} ${range}`,
      );
    case 'sales':
      return withDetail('Reading bills', range);
    case 'dishes':
      return withDetail('Reading orders', span === 30 && endsToday ? 'last 30 days' : range);
    case 'voidsAndLoss':
      return withDetail('Reading voids', range);
    case 'waste':
      return withDetail('Reading waste', from && to ? rangeLabel(from, to, true) : null);
    case 'stock':
      return 'Reading stock';
    // Tools from before the data sets, still in older chats.
    case 'searchReservations':
      return withDetail(
        'Reading reservations',
        range && `${input?.dateField === 'created' ? 'created' : 'visiting'} ${range}`,
      );
    case 'reservationStats':
      return withDetail('Reading reservations', range);
    case 'findGuest':
      return 'Looking up guests';
    case 'salesSummary':
    case 'revenueByTable':
    case 'paymentBreakdown':
    case 'discountsAndCancellations':
      return withDetail('Reading bills', range);
    case 'itemPerformance':
    case 'reorderInsights':
      return withDetail('Reading orders', span === 30 && endsToday ? 'last 30 days' : range);
    case 'stockLevels':
      return 'Reading stock';
    case 'wasteSummary':
      return withDetail('Reading waste', from && to ? rangeLabel(from, to, true) : null);
    case 'voidsSummary':
      return withDetail('Reading voids', range);
    case 'lossFlags':
      return withDetail('Reading loss flags', range);
    default:
      return 'Reading your data';
  }
}
