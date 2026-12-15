import { Prisma } from '@rms/db';
import { Permission } from '@rms/permissions';

import { type Dataset, defineDataset, type Fact } from '../dataset';
import { csvName, kpi, links, rangeLabel, type ToolResult } from '../shared';
import { dayInRange, inList, NAMES, namesFrom } from '../sql';

const UNIT = Prisma.sql`CASE w.unit::text WHEN 'G' THEN 'g' WHEN 'KG' THEN 'kg' WHEN 'ML' THEN 'ml'
  WHEN 'L' THEN 'L' WHEN 'UNIT' THEN 'unit' END`;
const ITEM = Prisma.sql`w.item_name || COALESCE(' (' || ${UNIT} || ')', '')`;
const STATUS_LABELS: Record<string, string> = {
  LOGGED: 'Logged',
  IN_BUFFER: 'Within buffer',
  NEEDS_REVIEW: 'Needs review',
  ACKNOWLEDGED: 'Acknowledged',
};
const LIST_ROWS = 200;

const entries: Fact = {
  from: () => Prisma.sql`waste_entries w LEFT JOIN users lb ON lb.id = w.logged_by_id`,
  where: (rid, range) =>
    Prisma.sql`w.restaurant_id = ${rid}::uuid AND w.status <> 'DISPUTED' AND ${dayInRange('w.local_day', range!)}`,
  time: () => ({ column: 'w.local_day', kind: 'day' }),
  restaurantColumn: 'w.restaurant_id',
  dimensions: ['item', 'subject', 'reason', 'station', 'loggedBy', 'status'],
  filters: ['item', 'subject', 'reason', 'station', 'loggedBy'],
  timeNote: () =>
    'Waste by the local day it was logged. Disputed entries are left out (a manager rejected them).',
  measures: {
    cost: {
      label: 'Waste cost',
      unit: 'money',
      additive: true,
      sql: Prisma.sql`COALESCE(SUM(w.cost), 0)`,
      note: 'Waste cost = the cost recorded on each waste entry (ingredient cost at the time).',
    },
    entries: { label: 'Entries', unit: 'count', additive: true, sql: Prisma.sql`COUNT(*)` },
    quantity: {
      label: 'Quantity',
      unit: 'count',
      // Empty when the rows mix units (g with L, or dishes with ingredients).
      additive: false,
      sql: Prisma.sql`CASE WHEN COUNT(DISTINCT COALESCE(w.unit::text, 'DISH')) <= 1
        THEN COALESCE(SUM(w.quantity), 0) END`,
      note: 'Quantity adds up the logged amounts of one item in its own unit.',
    },
  },
};

async function list(
  ctx: Parameters<NonNullable<Dataset['list']>>[0],
  range: Parameters<NonNullable<Dataset['list']>>[1],
  _input: Parameters<NonNullable<Dataset['list']>>[2],
  filters: Parameters<NonNullable<Dataset['list']>>[3],
  helpers: Parameters<NonNullable<Dataset['list']>>[4],
): Promise<ToolResult> {
  const r = range!;
  const rows = await ctx.repo.query<{
    day: string;
    item: string;
    quantity: number;
    unit: string | null;
    reason: string;
    station: string | null;
    loggedBy: string | null;
    cost: number;
    status: string;
  }>(Prisma.sql`
    SELECT TO_CHAR(w.local_day, 'YYYY-MM-DD') AS day, w.item_name AS item,
      ROUND(w.quantity, 3)::float8 AS quantity, ${UNIT} AS unit, w.reason_name AS reason,
      w.station::text AS station, lb.name AS "loggedBy", ROUND(w.cost, 2)::float8 AS cost,
      w.status::text AS status
    FROM ${entries.from(ctx.actor.restaurantId)}
    WHERE ${helpers.whereFor(entries, r)}
    ORDER BY w.created_at DESC
    LIMIT ${LIST_ROWS}`);
  const cost = Math.round(rows.reduce((sum, row) => sum + row.cost, 0) * 100) / 100;
  const applied = Object.entries(filters.applied)
    .map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(', ') : String(v)}`)
    .join('; ');
  const base = {
    title: 'Waste entries',
    subtitle: [rangeLabel(r.from, r.to), applied].filter(Boolean).join(' · '),
    interpretation: `Each waste entry, newest first. ${entries.timeNote(ctx.timezone, _input)}`,
    link: links.waste,
    csvName: csvName('waste-list', r),
  };
  return {
    cards: [
      kpi({ ...base, id: 'waste:0' }, [
        { label: 'Entries', value: rows.length, unit: 'count' },
        { label: 'Waste cost', value: cost, unit: 'money' },
      ]),
      {
        ...base,
        id: 'waste:list',
        subtitle: `${base.subtitle}${rows.length === LIST_ROWS ? ` · newest ${LIST_ROWS}` : ''}`,
        kind: 'table',
        columns: [
          { key: 'day', label: 'Day', type: 'text', sortable: true },
          { key: 'item', label: 'Item', type: 'text', sortable: true },
          { key: 'quantity', label: 'Qty', type: 'number', sortable: true },
          { key: 'unit', label: 'Unit', type: 'text', sortable: false },
          { key: 'reason', label: 'Reason', type: 'text', sortable: true },
          { key: 'loggedBy', label: 'Logged by', type: 'text', sortable: true },
          { key: 'cost', label: 'Cost', type: 'money', sortable: true },
          { key: 'status', label: 'Status', type: 'status', sortable: true },
        ],
        rows: rows.map((row) => ({
          day: row.day,
          item: row.item,
          quantity: row.quantity,
          unit: row.unit ?? '—',
          reason: row.reason,
          loggedBy: row.loggedBy ?? '—',
          cost: row.cost,
          status: STATUS_LABELS[row.status] ?? row.status,
        })),
        footer: null,
      },
    ],
    followUps: [],
    summary: {
      dataset: 'waste',
      mode: 'list',
      range: { from: r.from, to: r.to },
      ...(Object.keys(filters.applied).length ? { filters: filters.applied } : {}),
      entries: rows.length,
      cost,
      newest: rows.slice(0, 10).map((row) => ({
        label: row.item,
        day: row.day,
        quantity: row.quantity,
        unit: row.unit,
        reason: row.reason,
        cost: row.cost,
      })),
    },
  };
}

export const waste = defineDataset({
  name: 'waste',
  title: 'Waste',
  permission: Permission.WASTE_READ,
  domain: 'waste',
  description:
    'Logged waste (disputed entries excluded): cost, entries, quantity. Group by item, dish or ingredient (subject), reason, station, who logged it, status or time. Use mode "list" for individual entries.',
  link: () => links.waste,
  facts: [entries],
  defaultMeasures: ['cost', 'entries'],
  dimensions: {
    item: { label: 'Item', key: ITEM },
    subject: {
      label: 'Dish or ingredient',
      key: Prisma.sql`w.subject::text`,
      labels: { DISH: 'Dish', INGREDIENT: 'Ingredient' },
    },
    reason: { label: 'Reason', key: Prisma.sql`w.reason_name` },
    station: {
      label: 'Station',
      key: Prisma.sql`w.station::text`,
      labels: { KITCHEN: 'Kitchen', BAR: 'Bar' },
      nullLabel: 'Not set',
    },
    loggedBy: { label: 'Logged by', key: Prisma.sql`lb.name`, nullLabel: 'Unknown' },
    status: { label: 'Status', key: Prisma.sql`w.status::text`, labels: STATUS_LABELS },
  },
  filters: {
    item: {
      kind: 'name',
      describe: 'Wasted item (dish or ingredient) name',
      candidates: namesFrom(
        Prisma.sql`SELECT restaurant_id AS rid, item_name AS name FROM waste_entries`,
      ),
      condition: inList(Prisma.sql`w.item_name`),
    },
    subject: {
      kind: 'values',
      describe: 'DISH = cooked dishes, INGREDIENT = raw ingredients',
      values: ['DISH', 'INGREDIENT'],
      condition: (values) => Prisma.sql`w.subject::text IN (${Prisma.join(values)})`,
    },
    reason: {
      kind: 'name',
      describe: 'Waste reason',
      candidates: namesFrom(
        Prisma.sql`SELECT restaurant_id AS rid, reason_name AS name FROM waste_entries`,
      ),
      condition: inList(Prisma.sql`w.reason_name`),
    },
    station: {
      kind: 'values',
      describe: 'KITCHEN or BAR',
      values: ['KITCHEN', 'BAR'],
      condition: (values) => Prisma.sql`w.station::text IN (${Prisma.join(values)})`,
    },
    loggedBy: {
      kind: 'name',
      describe: 'Staff member who logged it',
      candidates: NAMES.staff,
      condition: inList(Prisma.sql`lb.name`),
    },
  },
  // Quantities in different units can't be added up.
  validate: (input) =>
    input.measures?.includes('quantity') && input.groupBy !== 'item' && !input.filters?.item
      ? {
          error: 'QUANTITY_NEEDS_ITEM',
          hint: 'Quantity only adds up per item: group by item or filter one item.',
        }
      : null,
  list,
  followUps: ['and last month?'],
});
