import { Prisma } from '@rms/db';
import { Permission } from '@rms/permissions';

import { type Dataset, defineDataset, type Fact } from '../dataset';
import { links, type ToolResult } from '../shared';
import { escapeLike, inList, namesFrom } from '../sql';

const LOW = Prisma.sql`(si.current_stock <= si.reorder_level AND si.reorder_level > 0)`;
const UNIT_LABELS: Record<string, string> = { G: 'g', ML: 'ml', UNIT: 'unit' };
const LIST_ROWS = 200;

const items: Fact = {
  from: () => Prisma.sql`stock_items si`,
  where: (rid) => Prisma.sql`si.restaurant_id = ${rid}::uuid AND si.is_active`,
  time: null,
  restaurantColumn: 'si.restaurant_id',
  dimensions: ['storageArea', 'status'],
  filters: ['search', 'lowOnly', 'storageArea'],
  timeNote: () => 'Current stock of active ingredients, as of now.',
  measures: {
    items: { label: 'Items', unit: 'count', additive: true, sql: Prisma.sql`COUNT(*)` },
    lowItems: {
      label: 'Low on stock',
      unit: 'count',
      additive: true,
      sql: Prisma.sql`COUNT(*) FILTER (WHERE ${LOW})`,
      note: 'Low = at or below the reorder level, for items that have one set.',
    },
    stockValue: {
      label: 'Stock value',
      unit: 'money',
      additive: true,
      sql: Prisma.sql`COALESCE(SUM(si.current_stock * si.average_unit_cost) FILTER (WHERE si.current_stock > 0), 0)`,
      note: 'Stock value = current stock × the average cost from receipts; items never received with a price count as 0.',
    },
  },
};

type Args = Parameters<NonNullable<Dataset['list']>>;

async function list(...[ctx, , input, filters, helpers]: Args): Promise<ToolResult> {
  const rows = await ctx.repo.query<{
    name: string;
    stock: number;
    unit: string | null;
    reorderLevel: number;
    area: string | null;
    low: boolean;
  }>(Prisma.sql`
    SELECT si.name, ROUND(si.current_stock, 3)::float8 AS stock, si.base_unit::text AS unit,
      ROUND(si.reorder_level, 3)::float8 AS "reorderLevel", si.storage_area AS area, ${LOW} AS low
    FROM ${items.from(ctx.actor.restaurantId)}
    WHERE ${helpers.whereFor(items, null)}
    ORDER BY ${LOW} DESC, si.name
    LIMIT ${LIST_ROWS}`);
  const low = rows.filter((row) => row.low);
  const applied = Object.entries(filters.applied)
    .map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(', ') : String(v)}`)
    .join('; ');
  return {
    cards: [
      {
        id: 'stock:list',
        kind: 'table',
        title: filters.applied.lowOnly ? 'Low stock' : 'Stock levels',
        subtitle: ['As of now', applied, `${rows.length} item${rows.length === 1 ? '' : 's'}`]
          .filter(Boolean)
          .join(' · '),
        interpretation: `${items.timeNote(ctx.timezone, input)} ${items.measures.lowItems!.note}`,
        link: links.inventory,
        csvName: `chotu-stock-${ctx.today}`,
        columns: [
          { key: 'item', label: 'Item', type: 'text', sortable: true },
          { key: 'stock', label: 'In stock', type: 'number', sortable: true },
          { key: 'unit', label: 'Unit', type: 'text', sortable: false },
          { key: 'reorder', label: 'Reorder level', type: 'number', sortable: true },
          { key: 'area', label: 'Storage', type: 'text', sortable: true },
          { key: 'status', label: 'Status', type: 'status', sortable: true },
        ],
        rows: rows.map((row) => ({
          item: row.name,
          stock: row.stock,
          unit: row.unit ? (UNIT_LABELS[row.unit] ?? row.unit) : '—',
          reorder: row.reorderLevel,
          area: row.area ?? '—',
          status: row.low ? 'Low' : 'OK',
        })),
        footer: null,
      },
    ],
    followUps: [],
    summary: {
      dataset: 'stock',
      mode: 'list',
      asOf: 'now',
      ...(Object.keys(filters.applied).length ? { filters: filters.applied } : {}),
      items: rows.length,
      lowItems: low.length,
      low: low.slice(0, 10).map((row) => ({
        label: row.name,
        value: row.stock,
        unit: row.unit ? (UNIT_LABELS[row.unit] ?? row.unit) : null,
        reorderLevel: row.reorderLevel,
      })),
    },
  };
}

export const stock = defineDataset({
  name: 'stock',
  title: 'Stock',
  permission: Permission.STOCK_READ,
  domain: 'stock levels',
  description:
    'Current stock of active ingredients, as of now (no history). Default mode "list" shows items with stock, unit, reorder level and status. Summary measures: items, low on stock, stock value; group by storage area or status.',
  link: () => links.inventory,
  facts: [items],
  defaultMeasures: ['items', 'lowItems'],
  rangeOptional: true,
  defaultMode: 'list',
  dimensions: {
    storageArea: { label: 'Storage area', key: Prisma.sql`si.storage_area`, nullLabel: 'Not set' },
    status: {
      label: 'Status',
      key: Prisma.sql`CASE WHEN ${LOW} THEN 'Low' ELSE 'OK' END`,
    },
  },
  filters: {
    search: {
      kind: 'text',
      describe: 'Ingredient name (partial ok)',
      condition: (value) => Prisma.sql`si.name ILIKE ${`%${escapeLike(value)}%`}`,
    },
    lowOnly: {
      kind: 'flag',
      describe: 'Only items at or below their reorder level',
      condition: LOW,
    },
    storageArea: {
      kind: 'name',
      describe: 'Storage area',
      candidates: namesFrom(
        Prisma.sql`SELECT restaurant_id AS rid, storage_area AS name FROM stock_items`,
      ),
      condition: inList(Prisma.sql`si.storage_area`),
    },
  },
  list,
});
