import type { AssistantCard, AssistantToolOutput, AssistantUnit } from '@rms/api-contract';
import type { Permission } from '@rms/permissions';
import { z } from 'zod';

import type { Actor } from '../../common/auth/authenticated-request';
import type { AssistantToolsRepository, DayRange } from './assistant-tools.repository';

/** What the model sees instead of the full output. Totals and ≤ 10 rows; never phone numbers. */
export type ToolSummary = Record<string, unknown>;

/** Streamed and stored tool output. The web reads `cards` and `followUps` and ignores `summary`. */
export type ToolResult = AssistantToolOutput & { summary: ToolSummary };

export type ToolContext = {
  actor: Actor;
  timezone: string;
  /** Restaurant-local today, YYYY-MM-DD. */
  today: string;
  repo: AssistantToolsRepository;
};

export type AssistantToolDef<S extends z.ZodTypeAny = z.ZodTypeAny> = {
  name: string;
  permission: Permission;
  /** Human domain for the system prompt ("reservations and guests"). */
  domain: string;
  description: string;
  inputSchema: S;
  /** Measures used when the model names none (data sets only); the live eval reads this. */
  defaultMeasuresFor?: (rankBy: string) => readonly string[];
  execute(ctx: ToolContext, input: z.infer<S>): Promise<ToolResult>;
};

export function defineTool<S extends z.ZodTypeAny>(def: AssistantToolDef<S>): AssistantToolDef<S> {
  return def;
}

export const MAX_RANGE_DAYS = 366;
const DAY_MS = 24 * 60 * 60_000;

export const isoDay = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .describe('Restaurant-local calendar date, YYYY-MM-DD');

export const rangeInput = {
  from: isoDay.describe('First day, inclusive (YYYY-MM-DD, restaurant-local)'),
  to: isoDay.describe('Last day, inclusive (YYYY-MM-DD, restaurant-local)'),
};

function parseDay(value: string): Date | null {
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value ? null : date;
}

export function addDays(day: string, days: number): string {
  return new Date(new Date(`${day}T00:00:00.000Z`).getTime() + days * DAY_MS)
    .toISOString()
    .slice(0, 10);
}

export function spanDays(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS) + 1;
}

/** Validates a from/to pair; tools answer an error summary (no cards) instead of throwing. */
export function checkRange(
  ctx: ToolContext,
  input: { from: string; to: string },
): DayRange | { error: 'RANGE_INVALID' | 'RANGE_TOO_LONG' } {
  const from = parseDay(input.from);
  const to = parseDay(input.to);
  if (!from || !to || from > to) return { error: 'RANGE_INVALID' };
  if (spanDays(input.from, input.to) > MAX_RANGE_DAYS) return { error: 'RANGE_TOO_LONG' };
  return { from: input.from, to: input.to, tz: ctx.timezone };
}

export function isRangeError(
  value: DayRange | { error: string },
): value is { error: 'RANGE_INVALID' | 'RANGE_TOO_LONG' } {
  return 'error' in value;
}

export function errorResult(error: string, detail: Record<string, unknown> = {}): ToolResult {
  return { cards: [], followUps: [], summary: { error, ...detail } };
}

/** The same-length window just before `from`. */
export function previousRange(r: DayRange): DayRange {
  const days = spanDays(r.from, r.to);
  return { from: addDays(r.from, -days), to: addDays(r.from, -1), tz: r.tz };
}

/** What a range is compared with: the days right before it, the same days a month or a year ago. */
export const COMPARE_TO = ['previous', 'lastWeek', 'lastMonth', 'lastYear'] as const;
export type CompareTo = (typeof COMPARE_TO)[number];

/** `day` moved back `months` calendar months, clamped to the target month's last day. */
function shiftMonths(day: string, months: number): string {
  const [y = 0, m = 1, d = 1] = day.split('-').map(Number);
  const index = y * 12 + (m - 1) - months;
  const year = Math.floor(index / 12);
  const month = (index % 12) + 1;
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}

/**
 * The window a range is compared with. `previous` is the same number of days directly before.
 * `lastMonth` / `lastYear` are the same calendar days one month / year earlier, so 1–17 Dec is
 * compared with 1–17 Nov, not with the 17 days before 1 Dec; a full month stays a full month.
 */
export function comparisonRange(r: DayRange, compareTo: CompareTo): DayRange {
  if (compareTo === 'previous') return previousRange(r);
  // The same weekdays one week earlier: Mon–Thu this week against Mon–Thu last week.
  if (compareTo === 'lastWeek')
    return { from: addDays(r.from, -7), to: addDays(r.to, -7), tz: r.tz };
  const back = compareTo === 'lastMonth' ? 1 : 12;
  const fullMonth = r.from.slice(8) === '01' && addDays(r.to, 1).slice(8) === '01';
  const from = shiftMonths(r.from, back);
  const to = fullMonth ? addDays(shiftMonths(addDays(r.to, 1), back), -1) : shiftMonths(r.to, back);
  return { from, to, tz: r.tz };
}

/** "the same days last month", for the model and "How I read this". */
export function compareLabel(compareTo: CompareTo): string {
  if (compareTo === 'previous') return 'the same number of days right before';
  if (compareTo === 'lastWeek') return 'the same weekdays last week';
  return compareTo === 'lastMonth' ? 'the same days last month' : 'the same days last year';
}

const dayOfWeek = (day: string): number => new Date(`${day}T00:00:00Z`).getUTCDay();

/**
 * What a reader must know before trusting a comparison: today is still in progress, or the two
 * windows start on different weekdays (Mon–Thu against Thu–Sun) so their day mix differs.
 */
export function comparisonCaveats(
  range: DayRange,
  previous: DayRange | null,
  today: string,
): string[] {
  const notes: string[] = [];
  if (range.to >= today && range.from <= today) {
    notes.push(
      `Today (${dayLabel(today, false)}) is still in progress, so its figures are partial.`,
    );
  }
  if (previous && spanDays(range.from, range.to) % 7 !== 0) {
    if (dayOfWeek(range.from) !== dayOfWeek(previous.from)) {
      notes.push(
        `The two periods start on different weekdays (${WEEKDAYS[(dayOfWeek(range.from) + 6) % 7]} and ${WEEKDAYS[(dayOfWeek(previous.from) + 6) % 7]}), so their mix of weekdays differs.`,
      );
    }
  }
  return notes;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

function parts(day: string): { y: number; m: number; d: number } {
  const [y, m, d] = day.split('-').map(Number);
  return { y: y ?? 0, m: m ?? 1, d: d ?? 1 };
}

/** "25 Dec 2025" */
export function dayLabel(day: string, withYear = true): string {
  const { y, m, d } = parts(day);
  return `${d} ${MONTHS[m - 1]}${withYear ? ` ${y}` : ''}`;
}

/** "1–11 Dec 2026", "8 Nov – 11 Dec 2026", "25 Dec 2025" */
export function rangeLabel(from: string, to: string): string {
  if (from === to) return dayLabel(from);
  const a = parts(from);
  const b = parts(to);
  if (a.y === b.y && a.m === b.m) return `${a.d}–${b.d} ${MONTHS[b.m - 1]} ${b.y}`;
  if (a.y === b.y) return `${dayLabel(from, false)} – ${dayLabel(to)}`;
  return `${dayLabel(from)} – ${dayLabel(to)}`;
}

export function csvName(slug: string, r: { from: string; to: string }): string {
  return `chotu-${slug}-${r.from}_${r.to}`;
}

export function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] ?? '';
}

/** 98xxxxx321: the first 2 and last 3 digits of the national number. */
export function maskPhone(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  const national = digits.length > 10 ? digits.slice(-10) : digits;
  if (national.length < 6) return 'xxxxx';
  return `${national.slice(0, 2)}xxxxx${national.slice(-3)}`;
}

export const round2 = (value: number): number => Math.round(value * 100) / 100;

/** Local date-time as "YYYY-MM-DDTHH:mm" in the restaurant zone (the web formats it). */
export function localDateTime(at: Date, timeZone: string): string {
  const p = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).formatToParts(at);
  const get = (type: string): string => p.find((x) => x.type === type)?.value ?? '00';
  return `${get('year')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}`;
}

export const links = {
  reservations: { href: '/reservations', label: 'Open Reservations' },
  billing: (r: { from: string; to: string }) => ({
    href: `/billing?range=custom&from=${r.from}&to=${r.to}`,
    label: 'Open Billing',
  }),
  menu: { href: '/menu', label: 'Open Menu' },
  inventory: { href: '/inventory', label: 'Open Inventory' },
  waste: { href: '/waste/log', label: 'Open Waste log' },
  loss: { href: '/inventory/loss?tab=flags', label: 'Open Loss Detective' },
};

export function top(
  rows: { label: string; value: number }[],
  count = 10,
): { label: string; value: number }[] {
  return rows.slice(0, count);
}

export type SeriesPoint = { label: string; value: number };

/**
 * Fills every day of the range (zeros for missing days), or buckets by ISO week / month.
 * Day series longer than the line card allows (62) fall back to weeks.
 */
export function timeSeries(
  rows: { key: string; value: number }[],
  r: { from: string; to: string },
  grain: 'day' | 'week' | 'month',
): { grain: 'day' | 'week' | 'month'; points: SeriesPoint[] } {
  const effective = grain === 'day' && spanDays(r.from, r.to) > 62 ? 'week' : grain;
  const byDay = new Map(rows.map((row) => [row.key, row.value]));
  const buckets = new Map<string, { label: string; value: number }>();
  for (let day = r.from; day <= r.to; day = addDays(day, 1)) {
    let key = day;
    let label = dayLabel(day, false);
    if (effective === 'week') {
      const weekday = (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7;
      key = addDays(day, -weekday);
      label = `w/c ${dayLabel(key < r.from ? r.from : key, false)}`;
    } else if (effective === 'month') {
      key = day.slice(0, 7);
      const { y, m } = parts(day);
      label = `${MONTHS[m - 1]} ${y}`;
    }
    const bucket = buckets.get(key) ?? { label, value: 0 };
    bucket.value = round2(bucket.value + (byDay.get(day) ?? 0));
    buckets.set(key, bucket);
  }
  return { grain: effective, points: [...buckets.values()] };
}

export function kpi(
  base: CardBase,
  tiles: { label: string; value: number | null; unit: AssistantUnit; hint?: string | null }[],
): AssistantCard {
  return { ...base, kind: 'kpi', tiles: tiles.map((t) => ({ ...t, hint: t.hint ?? null })) };
}

export type CardBase = {
  id: string;
  title: string;
  subtitle: string;
  interpretation: string;
  link: { href: string; label: string } | null;
  csvName: string;
};

export const NET_SALES_NOTE =
  'Revenue here is net sales: bill subtotal minus discount on PAID bills, before GST, by the local date the bill was paid.';
