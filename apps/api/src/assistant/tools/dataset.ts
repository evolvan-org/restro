import type { AssistantCard, AssistantUnit } from '@rms/api-contract';
import { Prisma } from '@rms/db';
import type { Permission } from '@rms/permissions';
import { z } from 'zod';

import {
  addDays,
  type AssistantToolDef,
  checkRange,
  csvName,
  dayLabel,
  defineTool,
  errorResult,
  isoDay,
  isRangeError,
  kpi,
  previousRange,
  rangeInput,
  rangeLabel,
  round2,
  spanDays,
  type ToolContext,
  type ToolResult,
  WEEKDAYS,
} from './shared';
import { type DayRange, servicePeriodJoin } from './sql';

/*
 * The data-set tool engine (REST-156 addendum). A data set is one or more facts (a FROM clause
 * whose rows share a meaning, e.g. "paid bills") with measures (aggregates), groupings and filters.
 * The model asks for `measures` grouped `groupBy`, narrowed by `filters`; the engine checks the
 * request, matches name filters against real names (suggesting close ones on a miss), runs one
 * grouped and one totals query per fact, merges them, and builds the cards and the compact summary
 * the model sees. Business rules live in each fact's SQL, so every question gets them.
 */

export type Measure = {
  label: string;
  unit: AssistantUnit;
  /** Aggregate expression over the fact's rows. */
  sql: Prisma.Sql;
  /** Missing time buckets / groups are 0 (sums, counts) rather than empty (ratios). */
  additive: boolean;
  /** One sentence for "How I read this" and for the model. */
  note?: string;
};

export type Dimension = {
  label: string;
  /** Text grouping expression; null keys show as `nullLabel`. */
  key: Prisma.Sql;
  labels?: Record<string, string>;
  nullLabel?: string;
  /** "numeric" sorts keys as numbers (party size); "fixed" follows `fixedOrder`. Default: by value. */
  order?: 'numeric' | 'fixed';
  fixedOrder?: readonly string[];
  /** For bottom lists: every possible key, so groups with nothing still appear (dishes that never sold). */
  allValues?: (rid: string, filters: Prisma.Sql) => Prisma.Sql;
};

export type Filter =
  | {
      kind: 'name';
      describe: string;
      /** SELECT DISTINCT <text> AS name … for this restaurant. */
      candidates: (rid: string) => Prisma.Sql;
      condition: (names: string[]) => Prisma.Sql;
    }
  | {
      kind: 'values';
      describe: string;
      values: readonly [string, ...string[]];
      condition: (values: string[]) => Prisma.Sql;
    }
  | { kind: 'flag'; describe: string; condition: Prisma.Sql }
  | { kind: 'number'; describe: string; min: number; condition: (value: number) => Prisma.Sql }
  | { kind: 'text'; describe: string; condition: (value: string) => Prisma.Sql };

export type TimeColumn = { column: string; kind: 'instant' | 'day' };

export type Fact = {
  measures: Record<string, Measure>;
  /** FROM clause (tables and joins), without the FROM keyword. */
  from: (rid: string) => Prisma.Sql;
  /** Tenant scope and date range; null range only for range-less data sets (stock). */
  where: (rid: string, range: DayRange | null, input: DatasetInput) => Prisma.Sql;
  time: ((input: DatasetInput) => TimeColumn) | null;
  /** Column holding restaurant_id, for the service-period join. */
  restaurantColumn: string;
  dimensions: readonly string[];
  filters: readonly string[];
  timeNote: (tz: string, input: DatasetInput) => string;
};

export type DatasetInput = {
  from?: string;
  to?: string;
  measures?: string[];
  groupBy?: string;
  filters?: Record<string, unknown>;
  sort: 'top' | 'bottom';
  limit: number;
  mode: 'summary' | 'list';
  compareWithPrevious: boolean;
  [extra: string]: unknown;
};

export type ResolvedFilters = {
  /** What was applied, for the summary and "How I read this". */
  applied: Record<string, unknown>;
  conditions: Record<string, Prisma.Sql>;
};

export type DatasetHelpers = {
  /** WHERE for a fact with the resolved filters it supports. */
  whereFor(fact: Fact, range: DayRange | null): Prisma.Sql;
};

export type Dataset = {
  name: string;
  title: string;
  permission: Permission;
  domain: string;
  description: string;
  link: (range: DayRange | null) => { href: string; label: string } | null;
  dimensions: Record<string, Dimension>;
  filters: Record<string, Filter>;
  facts: readonly Fact[];
  defaultMeasures: readonly string[];
  extraInput?: z.ZodRawShape;
  rangeOptional?: boolean;
  defaultMode?: 'summary' | 'list';
  /** Rows mode; omit when the data set has no row view. */
  list?: (
    ctx: ToolContext,
    range: DayRange | null,
    input: DatasetInput,
    filters: ResolvedFilters,
    helpers: DatasetHelpers,
  ) => Promise<ToolResult>;
  /** Handles requests the generic path can't (special measures, guest grouping); null = not mine. */
  custom?: (
    ctx: ToolContext,
    range: DayRange | null,
    input: DatasetInput,
    filters: ResolvedFilters,
    helpers: DatasetHelpers,
  ) => Promise<ToolResult | null>;
  /** Extra request checks; returns an error summary or null. */
  validate?: (input: DatasetInput) => Record<string, unknown> | null;
  /** Measures fetched but not shown (e.g. covers for the revenue-by-table insight). */
  hiddenMeasures?: (input: DatasetInput) => string[];
  insight?: (groups: Group[], input: DatasetInput) => string | null;
  followUps?: readonly string[];
};

export type Group = { key: string | null; label: string; values: Record<string, number | null> };

const TIME_DIMENSIONS = ['day', 'week', 'month', 'weekday', 'hour', 'servicePeriod'] as const;
type TimeDimension = (typeof TIME_DIMENSIONS)[number];
const SERIES: readonly string[] = ['day', 'week', 'month'];
const INSTANT_ONLY: readonly string[] = ['hour', 'servicePeriod'];
const TIME_LABELS: Record<TimeDimension, string> = {
  day: 'Day',
  week: 'Week',
  month: 'Month',
  weekday: 'Weekday',
  hour: 'Hour',
  servicePeriod: 'Service period',
};
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** Filter values that mean "no filter". */
const NO_FILTER = new Set(['all', 'any', 'every', 'everything', '*', 'none', 'all categories']);
const MAX_BARS = 15;
const SUMMARY_GROUPS = 10;

const isTime = (dim: string | undefined): dim is TimeDimension =>
  (TIME_DIMENSIONS as readonly string[]).includes(dim ?? '');

function measureOf(ds: Dataset, name: string): { fact: Fact; measure: Measure } {
  for (const fact of ds.facts) {
    const measure = fact.measures[name];
    if (measure) return { fact, measure };
  }
  throw new Error(`Unknown measure ${name} in ${ds.name}`);
}

// ─── Input schema ─────────────────────────────────────────────────────────────

function filterSchema(filter: Filter): z.ZodTypeAny {
  switch (filter.kind) {
    case 'name':
      return z
        .string()
        .trim()
        .min(1)
        .max(80)
        .describe(`${filter.describe}. Partial names are fine. Omit for all.`);
    case 'values':
      return z.array(z.enum(filter.values)).min(1).describe(filter.describe);
    case 'flag':
      return z.boolean().describe(filter.describe);
    case 'number':
      return z.number().int().min(filter.min).describe(filter.describe);
    case 'text':
      return z.string().trim().min(1).max(80).describe(filter.describe);
  }
}

function groupByOptions(ds: Dataset): string[] {
  const timed = ds.facts.filter((f) => f.time);
  const instant = timed.some((f) => f.time && f.time({} as DatasetInput).kind === 'instant');
  const time = timed.length
    ? TIME_DIMENSIONS.filter((d) => instant || !INSTANT_ONLY.includes(d))
    : [];
  return [...time, ...Object.keys(ds.dimensions)];
}

export function datasetInputSchema(ds: Dataset): z.ZodObject<z.ZodRawShape> {
  const measures = ds.facts.flatMap((f) => Object.keys(f.measures));
  const groupBy = groupByOptions(ds);
  const filters = Object.fromEntries(
    Object.entries(ds.filters).map(([key, filter]) => [key, filterSchema(filter).optional()]),
  );
  const range = ds.rangeOptional
    ? {
        from: isoDay.optional().describe('Only for history; omit for now'),
        to: isoDay.optional(),
      }
    : rangeInput;
  return z.object({
    ...range,
    ...(ds.extraInput ?? {}),
    measures: z
      .array(z.enum(measures as [string, ...string[]]))
      .min(1)
      .max(4)
      .optional()
      .describe(
        `What to measure; the first one sorts groups. Default: ${ds.defaultMeasures.join(', ')}`,
      ),
    groupBy: z
      .enum(groupBy as [string, ...string[]])
      .optional()
      .describe('Break the numbers down by this. Omit for totals only.'),
    filters: z
      .object(filters)
      .optional()
      .describe('Narrow the rows. Omit a filter to include all.'),
    sort: z.enum(['top', 'bottom']).default('top').describe('top = biggest first'),
    limit: z.number().int().min(1).max(30).default(10).describe('How many groups or rows to show'),
    ...(ds.list
      ? {
          mode: z
            .enum(['summary', 'list'])
            .default(ds.defaultMode ?? 'summary')
            .describe('summary = totals and groups; list = the individual records'),
        }
      : {}),
    ...(ds.rangeOptional
      ? {}
      : {
          compareWithPrevious: z
            .boolean()
            .default(false)
            .describe('Also compare totals with the previous period of the same length'),
        }),
  });
}

// ─── Filters ──────────────────────────────────────────────────────────────────

function bigrams(value: string): string[] {
  const s = ` ${value.toLowerCase()} `;
  return Array.from({ length: Math.max(s.length - 1, 0) }, (_, i) => s.slice(i, i + 2));
}

/** Dice similarity on letter pairs, plus a bonus per shared word. */
function similarity(a: string, b: string): number {
  const x = bigrams(a);
  const y = bigrams(b);
  const pool = [...y];
  let shared = 0;
  for (const pair of x) {
    const i = pool.indexOf(pair);
    if (i >= 0) {
      shared++;
      pool.splice(i, 1);
    }
  }
  const words = new Set(b.toLowerCase().split(/\s+/));
  const wordBonus = a
    .toLowerCase()
    .split(/\s+/)
    .filter((w) => w.length > 2 && words.has(w)).length;
  return (2 * shared) / Math.max(x.length + y.length, 1) + wordBonus * 0.3;
}

export function closestNames(value: string, names: readonly string[], count = 8): string[] {
  return [...names]
    .map((name) => ({ name, score: similarity(value, name) }))
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name))
    .slice(0, count)
    .map((s) => s.name);
}

/** Case-insensitive contains, then every word contained, against the real names. */
export function matchNames(value: string, names: readonly string[]): string[] {
  const needle = value.toLowerCase().trim();
  const contains = names.filter((n) => n.toLowerCase().includes(needle));
  if (contains.length) return contains;
  const words = needle.split(/\s+/).filter(Boolean);
  return names.filter((n) => words.every((w) => n.toLowerCase().includes(w)));
}

async function resolveFilters(
  ctx: ToolContext,
  ds: Dataset,
  raw: Record<string, unknown>,
): Promise<ResolvedFilters | Record<string, unknown>> {
  const resolved: ResolvedFilters = { applied: {}, conditions: {} };
  for (const [key, value] of Object.entries(raw)) {
    const filter = ds.filters[key];
    if (!filter || value === undefined || value === null) continue;
    switch (filter.kind) {
      case 'name': {
        const text = String(value).trim();
        if (!text || NO_FILTER.has(text.toLowerCase())) continue;
        const rows = await ctx.repo.query<{ name: string | null }>(
          Prisma.sql`${filter.candidates(ctx.actor.restaurantId)} LIMIT 2000`,
        );
        const names = rows.map((r) => r.name).filter((n): n is string => Boolean(n));
        const matched = matchNames(text, names);
        if (!matched.length) {
          return {
            error: 'FILTER_NO_MATCH',
            filter: key,
            value: text,
            suggestions: closestNames(text, names),
            hint: 'Retry with one of the suggestions, or omit the filter.',
          };
        }
        resolved.applied[key] =
          matched.length <= 5 ? matched : `${matched.length} matching "${text}"`;
        resolved.conditions[key] = filter.condition(matched);
        break;
      }
      case 'values': {
        const values = (value as string[]).filter((v) => filter.values.includes(v));
        if (!values.length) continue;
        resolved.applied[key] = values;
        resolved.conditions[key] = filter.condition(values);
        break;
      }
      case 'flag':
        if (value === true) {
          resolved.applied[key] = true;
          resolved.conditions[key] = filter.condition;
        }
        break;
      case 'number':
        resolved.applied[key] = value;
        resolved.conditions[key] = filter.condition(Number(value));
        break;
      case 'text': {
        const text = String(value).trim();
        if (!text || NO_FILTER.has(text.toLowerCase())) continue;
        resolved.applied[key] = text;
        resolved.conditions[key] = filter.condition(text);
        break;
      }
    }
  }
  return resolved;
}

// ─── Queries ──────────────────────────────────────────────────────────────────

function localTime(fact: Fact, input: DatasetInput, tz: string): Prisma.Sql | null {
  const time = fact.time?.(input);
  if (!time) return null;
  return time.kind === 'instant'
    ? Prisma.sql`(${Prisma.raw(time.column)} AT TIME ZONE ${tz})`
    : Prisma.sql`(${Prisma.raw(time.column)})::timestamp`;
}

function groupKey(
  ds: Dataset,
  fact: Fact,
  dim: string,
  input: DatasetInput,
  rid: string,
  tz: string,
): { key: Prisma.Sql; join: Prisma.Sql } {
  if (!isTime(dim)) {
    const dimension = ds.dimensions[dim];
    if (!dimension) throw new Error(`Unknown dimension ${dim}`);
    return { key: dimension.key, join: Prisma.empty };
  }
  const local = localTime(fact, input, tz)!;
  switch (dim) {
    case 'day':
      return { key: Prisma.sql`TO_CHAR(${local}::date, 'YYYY-MM-DD')`, join: Prisma.empty };
    case 'week':
      return {
        key: Prisma.sql`TO_CHAR(date_trunc('week', ${local})::date, 'YYYY-MM-DD')`,
        join: Prisma.empty,
      };
    case 'month':
      return { key: Prisma.sql`TO_CHAR(${local}, 'YYYY-MM')`, join: Prisma.empty };
    case 'weekday':
      return { key: Prisma.sql`EXTRACT(ISODOW FROM ${local})::int::text`, join: Prisma.empty };
    case 'hour':
      return { key: Prisma.sql`EXTRACT(HOUR FROM ${local})::int::text`, join: Prisma.empty };
    case 'servicePeriod':
      return {
        key: Prisma.sql`COALESCE(sp.name, 'Other')`,
        join: servicePeriodJoin(rid, local, fact.restaurantColumn),
      };
  }
}

function selectMeasures(names: readonly string[], fact: Fact): Prisma.Sql {
  return Prisma.join(
    names.map(
      (name) =>
        Prisma.sql`ROUND((${fact.measures[name]!.sql})::numeric, 2)::float8 AS ${Prisma.raw(`"${name}"`)}`,
    ),
  );
}

function makeHelpers(ds: Dataset, filters: ResolvedFilters, ctx: ToolContext, input: DatasetInput) {
  return {
    whereFor(fact: Fact, range: DayRange | null): Prisma.Sql {
      const parts = [fact.where(ctx.actor.restaurantId, range, input)];
      for (const key of fact.filters) {
        const condition = filters.conditions[key];
        if (condition) parts.push(condition);
      }
      return Prisma.join(parts, ' AND ');
    },
  };
}

type Row = Record<string, number | string | null>;

// ─── Labels & shaping ─────────────────────────────────────────────────────────

function keyLabel(ds: Dataset, dim: string, key: string | null, range: DayRange | null): string {
  if (key === null) return ds.dimensions[dim]?.nullLabel ?? 'None';
  switch (dim) {
    case 'day':
      return dayLabel(key, false);
    case 'week':
      return `w/c ${dayLabel(range && key < range.from ? range.from : key, false)}`;
    case 'month': {
      const [y, m] = key.split('-');
      return `${MONTHS[Number(m) - 1]} ${y}`;
    }
    case 'weekday':
      return WEEKDAYS[Number(key) - 1] ?? key;
    case 'hour':
      return `${key.padStart(2, '0')}:00`;
    default:
      return ds.dimensions[dim]?.labels?.[key] ?? key;
  }
}

/** Every bucket of a day/week/month series, so gaps show as zero. */
function seriesKeys(dim: string, range: DayRange): string[] {
  const keys: string[] = [];
  for (let day = range.from; day <= range.to; day = addDays(day, 1)) {
    let key = day;
    if (dim === 'week') {
      const weekday = (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7;
      key = addDays(day, -weekday);
    } else if (dim === 'month') key = day.slice(0, 7);
    if (keys[keys.length - 1] !== key) keys.push(key);
  }
  return keys;
}

function emptyValues(names: readonly string[], ds: Dataset): Record<string, number | null> {
  return Object.fromEntries(
    names.map((n) => [n, measureOf(ds, n).measure.additive ? 0 : null]),
  ) as Record<string, number | null>;
}

function compareValues(a: number | null, b: number | null, direction: 1 | -1): number {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return (a - b) * direction;
}

function columnType(unit: AssistantUnit): 'money' | 'number' {
  return unit === 'money' ? 'money' : 'number';
}

// ─── The tool ─────────────────────────────────────────────────────────────────

export function defineDataset(ds: Dataset): AssistantToolDef {
  const dimensionOptions = groupByOptions(ds);
  return defineTool({
    name: ds.name,
    permission: ds.permission,
    domain: ds.domain,
    description: ds.description,
    inputSchema: datasetInputSchema(ds),
    async execute(ctx, rawInput) {
      const input = {
        sort: 'top',
        limit: 10,
        mode: ds.defaultMode ?? 'summary',
        compareWithPrevious: false,
        ...(rawInput as Record<string, unknown>),
      } as DatasetInput;

      let range: DayRange | null = null;
      if (!ds.rangeOptional || input.from || input.to) {
        const checked = checkRange(ctx, { from: input.from ?? '', to: input.to ?? '' });
        if (isRangeError(checked)) return errorResult(checked.error);
        range = checked;
      }
      if (input.groupBy && !dimensionOptions.includes(input.groupBy)) {
        return errorResult('GROUP_BY_NOT_SUPPORTED', { options: dimensionOptions });
      }
      const invalid = ds.validate?.(input);
      if (invalid) return { cards: [], followUps: [], summary: invalid };

      const filters = await resolveFilters(ctx, ds, input.filters ?? {});
      if (!('conditions' in filters)) return { cards: [], followUps: [], summary: filters };
      const helpers = makeHelpers(ds, filters as ResolvedFilters, ctx, input);
      const resolved = filters as ResolvedFilters;

      const custom = await ds.custom?.(ctx, range, input, resolved, helpers);
      if (custom) return custom;
      if (input.mode === 'list' && ds.list) {
        return ds.list(ctx, range, input, resolved, helpers);
      }
      return summarise(ds, ctx, range, input, resolved, helpers);
    },
  });
}

async function summarise(
  ds: Dataset,
  ctx: ToolContext,
  range: DayRange | null,
  input: DatasetInput,
  filters: ResolvedFilters,
  helpers: DatasetHelpers,
): Promise<ToolResult> {
  const rid = ctx.actor.restaurantId;
  const tz = ctx.timezone;
  const shown = [...new Set(input.measures?.length ? input.measures : ds.defaultMeasures)];
  const hidden = (ds.hiddenMeasures?.(input) ?? []).filter((m) => !shown.includes(m));
  const all = [...shown, ...hidden];

  // A day series longer than the line card allows (62 points) becomes weekly.
  let groupBy = input.groupBy;
  if (groupBy === 'day' && range && spanDays(range.from, range.to) > 62) groupBy = 'week';

  // Which facts answer which measures, and can they honour the grouping and filters?
  const byFact = new Map<Fact, string[]>();
  for (const name of all) {
    const { fact } = measureOf(ds, name);
    byFact.set(fact, [...(byFact.get(fact) ?? []), name]);
  }
  for (const [fact, names] of byFact) {
    if (groupBy) {
      const ok = isTime(groupBy)
        ? Boolean(fact.time) &&
          (!INSTANT_ONLY.includes(groupBy) || fact.time!(input).kind === 'instant')
        : fact.dimensions.includes(groupBy);
      if (!ok) {
        return errorResult('GROUP_BY_NOT_SUPPORTED', {
          measures: names,
          groupBy,
          options: [
            ...(fact.time
              ? TIME_DIMENSIONS.filter(
                  (d) => fact.time!(input).kind === 'instant' || !INSTANT_ONLY.includes(d),
                )
              : []),
            ...fact.dimensions,
          ],
        });
      }
    }
    const unsupported = Object.keys(filters.conditions).filter((k) => !fact.filters.includes(k));
    if (unsupported.length) {
      return errorResult('FILTER_NOT_SUPPORTED', {
        measures: names,
        filters: unsupported,
        options: fact.filters,
      });
    }
  }

  const totals: Record<string, number | null> = {};
  const previousTotals: Record<string, number | null> = {};
  const groups = new Map<string, Group>();
  const previous = range && input.compareWithPrevious ? previousRange(range) : null;

  await Promise.all(
    [...byFact].map(async ([fact, names]) => {
      const from = fact.from(rid);
      const totalsQuery = (r: DayRange | null) =>
        ctx.repo.query<Row>(Prisma.sql`
          SELECT ${selectMeasures(names, fact)} FROM ${from} WHERE ${helpers.whereFor(fact, r)}`);
      const [current, before, grouped] = await Promise.all([
        totalsQuery(range),
        previous ? totalsQuery(previous) : Promise.resolve([]),
        groupBy
          ? (() => {
              const { key, join } = groupKey(ds, fact, groupBy, input, rid, tz);
              return ctx.repo.query<Row>(Prisma.sql`
                SELECT ${key} AS key, ${selectMeasures(names, fact)}
                FROM ${from} ${join}
                WHERE ${helpers.whereFor(fact, range)}
                GROUP BY 1`);
            })()
          : Promise.resolve([]),
      ]);
      for (const name of names) {
        totals[name] = (current[0]?.[name] as number | null) ?? null;
        if (previous) previousTotals[name] = (before[0]?.[name] as number | null) ?? null;
      }
      for (const row of grouped) {
        const key = row.key === null ? null : String(row.key);
        const id = key ?? '\u0000';
        const group = groups.get(id) ?? { key, label: '', values: emptyValues(all, ds) };
        for (const name of names) group.values[name] = (row[name] as number | null) ?? null;
        groups.set(id, group);
      }
    }),
  );
  for (const name of all) {
    if (totals[name] === null && measureOf(ds, name).measure.additive) totals[name] = 0;
  }

  // Shape the groups: fill series, fixed orders, sort, limit.
  let ordered: Group[] = [];
  let groupCount = 0;
  if (groupBy) {
    if (range && SERIES.includes(groupBy)) {
      ordered = seriesKeys(groupBy, range).map(
        (key) => groups.get(key) ?? { key, label: '', values: emptyValues(all, ds) },
      );
    } else if (groupBy === 'weekday') {
      ordered = ['1', '2', '3', '4', '5', '6', '7'].map(
        (key) => groups.get(key) ?? { key, label: '', values: emptyValues(all, ds) },
      );
    } else if (groupBy === 'hour') {
      ordered = [...groups.values()].sort((a, b) => Number(a.key) - Number(b.key));
    } else {
      const dimension = ds.dimensions[groupBy];
      if (input.sort === 'bottom' && dimension?.allValues) {
        const fact = measureOf(ds, shown[0]!).fact;
        const conditions = fact.filters
          .map((k) => filters.conditions[k])
          .filter((c): c is Prisma.Sql => Boolean(c));
        const rows = await ctx.repo.query<{ key: string }>(
          dimension.allValues(
            rid,
            conditions.length ? Prisma.join(conditions, ' AND ') : Prisma.sql`TRUE`,
          ),
        );
        for (const { key } of rows) {
          if (!groups.has(key)) groups.set(key, { key, label: '', values: emptyValues(all, ds) });
        }
      }
      const list = [...groups.values()];
      if (dimension?.order === 'numeric') {
        list.sort((a, b) => Number(a.key) - Number(b.key));
      } else if (dimension?.order === 'fixed' && dimension.fixedOrder) {
        const order = dimension.fixedOrder;
        list.sort((a, b) => order.indexOf(a.key ?? '') - order.indexOf(b.key ?? ''));
      } else {
        const first = shown[0]!;
        const direction = input.sort === 'bottom' ? -1 : 1;
        list.sort(
          (a, b) =>
            compareValues(b.values[first] ?? null, a.values[first] ?? null, direction) ||
            (a.key ?? '').localeCompare(b.key ?? ''),
        );
      }
      groupCount = list.length;
      ordered = dimension?.order ? list : list.slice(0, input.limit);
    }
    groupCount ||= ordered.length;
    for (const group of ordered) group.label = keyLabel(ds, groupBy, group.key, range);
  }

  const insight = groupBy ? (ds.insight?.(ordered, { ...input, groupBy }) ?? null) : null;
  return buildResult(ds, ctx, range, input, filters, {
    shown,
    groupBy,
    totals,
    previous: previous ? { range: previous, totals: previousTotals } : null,
    groups: ordered,
    groupCount,
    insight,
  });
}

function changePct(now: number | null, before: number | null): number | null {
  if (now === null || before === null || before === 0) return null;
  return round2(((now - before) / Math.abs(before)) * 100);
}

function buildResult(
  ds: Dataset,
  ctx: ToolContext,
  range: DayRange | null,
  input: DatasetInput,
  filters: ResolvedFilters,
  r: {
    shown: string[];
    groupBy: string | undefined;
    totals: Record<string, number | null>;
    previous: { range: DayRange; totals: Record<string, number | null> } | null;
    groups: Group[];
    groupCount: number;
    insight: string | null;
  },
): ToolResult {
  const measures = r.shown.map((name) => ({ name, ...measureOf(ds, name) }));
  const facts = [...new Set(measures.map((m) => m.fact))];
  const appliedText = Object.entries(filters.applied)
    .map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(', ') : String(v)}`)
    .join('; ');
  const interpretation = [
    ...facts.map((f) => f.timeNote(ctx.timezone, input)),
    ...measures.map((m) => m.measure.note).filter(Boolean),
    appliedText ? `Filtered to ${appliedText}.` : '',
  ]
    .filter(Boolean)
    .join(' ');
  const subtitle = [range ? rangeLabel(range.from, range.to) : 'As of now', appliedText]
    .filter(Boolean)
    .join(' · ');
  const slug = `${ds.name}-${r.groupBy ?? 'totals'}`;
  const base = {
    title: ds.title,
    subtitle,
    interpretation,
    link: ds.link(range),
    csvName: range ? csvName(slug, range) : `chotu-${slug}-${ctx.today}`,
  };

  const cards: AssistantCard[] = [
    kpi(
      { ...base, id: `${ds.name}:0` },
      measures.slice(0, 4).map((m) => {
        const before = r.previous?.totals[m.name] ?? null;
        const change = r.previous ? changePct(r.totals[m.name] ?? null, before) : null;
        return {
          label: m.measure.label,
          value: r.totals[m.name] ?? null,
          unit: m.measure.unit,
          hint: r.previous
            ? change === null
              ? `Nothing to compare in ${rangeLabel(r.previous.range.from, r.previous.range.to)}`
              : `${change > 0 ? '+' : ''}${change}% vs ${rangeLabel(r.previous.range.from, r.previous.range.to)}`
            : null,
        };
      }),
    ),
  ];

  if (r.groupBy) {
    const dimLabel = isTime(r.groupBy)
      ? TIME_LABELS[r.groupBy]
      : (ds.dimensions[r.groupBy]?.label ?? r.groupBy);
    const first = measures[0]!;
    const title = `${measures.length === 1 ? first.measure.label : ds.title} by ${dimLabel.toLowerCase()}`;
    const more =
      r.groupCount > r.groups.length ? ` · top ${r.groups.length} of ${r.groupCount}` : '';
    const card = { ...base, id: `${ds.name}:1`, title, subtitle: `${subtitle}${more}` };
    if (SERIES.includes(r.groupBy) && measures.length === 1) {
      cards.push({
        ...card,
        kind: 'line',
        unit: first.measure.unit,
        points: r.groups.map((g) => ({ label: g.label, value: g.values[first.name] ?? 0 })),
      });
    } else if (measures.length === 1 && r.groups.length <= MAX_BARS) {
      cards.push({
        ...card,
        kind: 'bars',
        unit: first.measure.unit,
        insight: r.insight,
        highlightTop: input.sort === 'top' && !ds.dimensions[r.groupBy]?.order ? 1 : 0,
        bars: r.groups.map((g) => ({ label: g.label, value: g.values[first.name] ?? 0 })),
      });
    } else {
      cards.push({
        ...card,
        kind: 'table',
        columns: [
          { key: 'group', label: dimLabel, type: 'text', sortable: true },
          ...measures.map((m) => ({
            key: m.name,
            label: m.measure.unit === 'percent' ? `${m.measure.label} %` : m.measure.label,
            type: columnType(m.measure.unit),
            sortable: true,
          })),
        ],
        rows: r.groups.map((g) => ({
          group: g.label,
          ...Object.fromEntries(measures.map((m) => [m.name, g.values[m.name] ?? null])),
        })),
        footer: {
          group: 'Total',
          ...Object.fromEntries(
            measures.map((m) => [m.name, m.measure.additive ? (r.totals[m.name] ?? null) : null]),
          ),
        },
      });
    }
  }

  const definitions = Object.fromEntries(
    measures.filter((m) => m.measure.note).map((m) => [m.name, m.measure.note]),
  );
  return {
    cards,
    followUps: [...(ds.followUps ?? [])],
    summary: {
      dataset: ds.name,
      ...(range ? { range: { from: range.from, to: range.to } } : { asOf: 'now' }),
      measures: r.shown,
      ...(r.groupBy ? { groupBy: r.groupBy } : {}),
      ...(Object.keys(filters.applied).length ? { filters: filters.applied } : {}),
      totals: Object.fromEntries(r.shown.map((n) => [n, r.totals[n] ?? null])),
      ...(r.previous
        ? {
            previous: {
              range: { from: r.previous.range.from, to: r.previous.range.to },
              totals: Object.fromEntries(r.shown.map((n) => [n, r.previous!.totals[n] ?? null])),
              changePct: Object.fromEntries(
                r.shown.map((n) => [
                  n,
                  changePct(r.totals[n] ?? null, r.previous!.totals[n] ?? null),
                ]),
              ),
            },
          }
        : {}),
      ...(r.groupBy
        ? {
            groups: r.groups.slice(0, SUMMARY_GROUPS).map((g) => ({
              label: g.label,
              ...Object.fromEntries(r.shown.map((n) => [n, g.values[n] ?? null])),
            })),
            groupCount: r.groupCount,
          }
        : {}),
      ...(r.insight ? { insight: r.insight } : {}),
      ...(Object.keys(definitions).length ? { definitions } : {}),
    },
  };
}
