import { Prisma } from '@rms/db';
import { Permission } from '@rms/permissions';

import {
  LOSS_BUCKETS,
  VOID_LOSS_BUCKET_LABELS,
  VOID_LOSS_BUCKETS,
  voidLossBucketSql,
} from '../../../loss/engine/void-buckets';
import { type Dataset, defineDataset, type Fact } from '../dataset';
import { csvName, kpi, links, localDateTime, rangeLabel, type ToolResult } from '../shared';
import { dayInRange, inRange } from '../sql';

const BUCKET = voidLossBucketSql('v');
/** Rows in list mode; the model sees the newest 10. */
const LIST_ROWS = 200;
const IS_LOSS = Prisma.sql`(${BUCKET}) IN (${Prisma.join([...LOSS_BUCKETS])})`;
const VALUE = Prisma.sql`v.quantity * oi.unit_price`;
/** A combo's void is named by its component dish; a dish keeps its variant name. */
const DISH = Prisma.sql`CASE WHEN cm.id IS NOT NULL THEN cm.name
  ELSE COALESCE(oi.name_snapshot, mi.name) || COALESCE(' (' || oi.variant_name || ')', '') END`;

const KIND_LABELS: Record<string, string> = {
  VOID_AFTER_COOKING: 'Void after cooking',
  REPEATED_VOIDS: 'Repeated voids',
  BILL_CANCELLED_AFTER_COOKING: 'Bill cancelled after cooking',
  LARGE_DISCOUNT: 'Large discount',
};
const FLAG_STATUS_LABELS: Record<string, string> = {
  NEW: 'New',
  SEEN: 'Seen',
  DISMISSED: 'Dismissed',
};

const voids: Fact = {
  from: () => Prisma.sql`kot_item_voids v
    JOIN order_items oi ON oi.id = v.order_item_id
    JOIN orders o ON o.id = v.order_id AND o.restaurant_id = v.restaurant_id
    LEFT JOIN kot_items ki ON ki.id = v.kot_item_id
    LEFT JOIN menu_items cm ON cm.id = ki.component_menu_item_id
    LEFT JOIN menu_items mi ON mi.id = oi.menu_item_id
    LEFT JOIN menu_categories mc ON mc.id = COALESCE(cm.category_id, mi.category_id)
    LEFT JOIN restaurant_tables t ON t.id = o.table_id
    LEFT JOIN dining_sections s ON s.id = t.section_id
    LEFT JOIN users vb ON vb.id = v.voided_by_user_id
    LEFT JOIN users cap ON cap.id = v.order_captain_user_id`,
  where: (rid, range) =>
    Prisma.sql`v.restaurant_id = ${rid}::uuid AND ${inRange('v.voided_at', range!)}`,
  time: () => ({ column: 'v.voided_at', kind: 'instant' }),
  restaurantColumn: 'v.restaurant_id',
  dimensions: [
    'dish',
    'category',
    'voidedBy',
    'captain',
    'reason',
    'lossBucket',
    'cooked',
    'table',
    'section',
  ],
  filters: ['dish', 'category', 'staff', 'reason', 'lossBucket', 'cookedOnly', 'table', 'section'],
  timeNote: (tz) => `Voids by the local time they were voided (${tz}).`,
  measures: {
    voids: { label: 'Voids', unit: 'count', additive: true, sql: Prisma.sql`COUNT(*)` },
    quantity: {
      label: 'Items voided',
      unit: 'count',
      additive: true,
      sql: Prisma.sql`COALESCE(SUM(v.quantity), 0)`,
    },
    lossValue: {
      label: 'Loss value',
      unit: 'money',
      additive: true,
      sql: Prisma.sql`COALESCE(SUM(${VALUE}) FILTER (WHERE ${IS_LOSS}), 0)`,
      note: 'Loss value counts only voids that lost food: cooked, then wasted or left unexplained. Voids never cooked, paid for by the guest, put back in stock or served to another table are not a loss (Loss Detective’s rules). Value = quantity × the price on the order, before GST.',
    },
    voidValue: {
      label: 'Value of all voids',
      unit: 'money',
      additive: true,
      sql: Prisma.sql`COALESCE(SUM(${VALUE}), 0)`,
      note: 'Value of all voids = quantity × the price on the order for every void, including ones that cost nothing (never cooked, guest paid, recovered).',
    },
    cookedVoids: {
      label: 'Cooked voids',
      unit: 'count',
      additive: true,
      sql: Prisma.sql`COUNT(*) FILTER (WHERE (${BUCKET}) <> 'NOT_COOKED')`,
      note: 'Cooked = the kitchen had started or finished the dish when it was voided.',
    },
  },
};

const flags: Fact = {
  from: () => Prisma.sql`loss_flags f`,
  where: (rid, range) =>
    Prisma.sql`f.restaurant_id = ${rid}::uuid AND ${dayInRange('f.local_day', range!)}`,
  time: () => ({ column: 'f.local_day', kind: 'day' }),
  restaurantColumn: 'f.restaurant_id',
  dimensions: ['flagKind', 'flagStatus'],
  filters: ['flagKind', 'flagStatus'],
  timeNote: () => 'Loss flags by the local day Loss Detective raised them.',
  measures: {
    flags: {
      label: 'Loss flags',
      unit: 'count',
      additive: true,
      sql: Prisma.sql`COUNT(*)`,
      note: 'Loss flags are live alerts from Loss Detective (voids after cooking, repeated voids, bills cancelled after cooking, large discounts).',
    },
  },
};

const names = (sql: Prisma.Sql) => (rid: string) =>
  Prisma.sql`SELECT DISTINCT name FROM (${sql}) n WHERE n.rid = ${rid}::uuid AND name IS NOT NULL`;
const inNames = (column: Prisma.Sql) => (values: string[]) =>
  Prisma.sql`${column} IN (${Prisma.join(values)})`;

async function list(
  ctx: Parameters<NonNullable<Dataset['list']>>[0],
  range: Parameters<NonNullable<Dataset['list']>>[1],
  input: Parameters<NonNullable<Dataset['list']>>[2],
  filters: Parameters<NonNullable<Dataset['list']>>[3],
  helpers: Parameters<NonNullable<Dataset['list']>>[4],
): Promise<ToolResult> {
  const r = range!;
  const limit = LIST_ROWS;
  const subtitle = rangeLabel(r.from, r.to);
  if (input.measures?.includes('flags')) {
    const rows = await ctx.repo.query<{ day: string; kind: string; title: string; status: string }>(
      Prisma.sql`
        SELECT TO_CHAR(f.local_day, 'YYYY-MM-DD') AS day, f.kind::text AS kind, f.title,
          f.status::text AS status
        FROM ${flags.from(ctx.actor.restaurantId)}
        WHERE ${helpers.whereFor(flags, r)}
        ORDER BY f.occurred_at DESC
        LIMIT ${limit}`,
    );
    return {
      cards: [
        {
          id: 'voidsAndLoss:list',
          kind: 'table',
          title: 'Loss flags',
          subtitle: `${subtitle} · ${rows.length} flag${rows.length === 1 ? '' : 's'}`,
          interpretation: 'Live flags raised by Loss Detective, newest first.',
          link: links.loss,
          csvName: csvName('loss-flags', r),
          columns: [
            { key: 'day', label: 'Day', type: 'text', sortable: true },
            { key: 'kind', label: 'Kind', type: 'text', sortable: true },
            { key: 'title', label: 'Title', type: 'text', sortable: false },
            { key: 'status', label: 'Status', type: 'status', sortable: true },
          ],
          rows: rows.map((row) => ({
            day: row.day,
            kind: KIND_LABELS[row.kind] ?? row.kind,
            title: row.title,
            status: FLAG_STATUS_LABELS[row.status] ?? row.status,
          })),
          footer: null,
        },
      ],
      followUps: [],
      summary: {
        dataset: 'voidsAndLoss',
        mode: 'list',
        range: { from: r.from, to: r.to },
        flags: rows.length,
        newest: rows.slice(0, 10).map((row) => ({
          label: row.title,
          day: row.day,
          kind: KIND_LABELS[row.kind] ?? row.kind,
          status: row.status,
        })),
      },
    };
  }
  const rows = await ctx.repo.query<{
    voidedAt: Date;
    dish: string;
    quantity: number;
    reason: string;
    bucket: string;
    voidedBy: string | null;
    captain: string | null;
    value: number;
  }>(Prisma.sql`
    SELECT v.voided_at AS "voidedAt", ${DISH} AS dish, v.quantity, v.reason_name AS reason,
      ${BUCKET} AS bucket, vb.name AS "voidedBy", cap.name AS captain,
      ROUND(${VALUE}, 2)::float8 AS value
    FROM ${voids.from(ctx.actor.restaurantId)}
    WHERE ${helpers.whereFor(voids, r)}
    ORDER BY v.voided_at DESC
    LIMIT ${limit}`);
  const loss = rows
    .filter((row) => (LOSS_BUCKETS as readonly string[]).includes(row.bucket))
    .reduce((sum, row) => sum + row.value, 0);
  const applied = Object.entries(filters.applied)
    .map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(', ') : String(v)}`)
    .join('; ');
  const base = {
    title: 'Voids',
    subtitle: [subtitle, applied].filter(Boolean).join(' · '),
    interpretation: `Each void, newest first, by local time in ${ctx.timezone}. ${voids.measures.lossValue!.note}`,
    link: links.loss,
    csvName: csvName('voids-list', r),
  };
  return {
    cards: [
      kpi({ ...base, id: 'voidsAndLoss:0' }, [
        { label: 'Voids', value: rows.length, unit: 'count' },
        { label: 'Loss value', value: Math.round(loss * 100) / 100, unit: 'money' },
      ]),
      {
        ...base,
        id: 'voidsAndLoss:list',
        subtitle: `${base.subtitle}${rows.length === limit ? ` · newest ${limit}` : ''}`,
        kind: 'table',
        columns: [
          { key: 'when', label: 'When', type: 'datetime', sortable: true },
          { key: 'dish', label: 'Dish', type: 'text', sortable: true },
          { key: 'qty', label: 'Qty', type: 'number', sortable: true },
          { key: 'reason', label: 'Reason', type: 'text', sortable: true },
          { key: 'bucket', label: 'Outcome', type: 'text', sortable: true },
          { key: 'voidedBy', label: 'Voided by', type: 'text', sortable: true },
          { key: 'value', label: 'Value', type: 'money', sortable: true },
        ],
        rows: rows.map((row) => ({
          when: localDateTime(row.voidedAt, ctx.timezone),
          dish: row.dish,
          qty: row.quantity,
          reason: row.reason,
          bucket:
            VOID_LOSS_BUCKET_LABELS[row.bucket as keyof typeof VOID_LOSS_BUCKET_LABELS] ??
            row.bucket,
          voidedBy: row.voidedBy ?? '—',
          value: row.value,
        })),
        footer: null,
      },
    ],
    followUps: [],
    summary: {
      dataset: 'voidsAndLoss',
      mode: 'list',
      range: { from: r.from, to: r.to },
      ...(Object.keys(filters.applied).length ? { filters: filters.applied } : {}),
      voids: rows.length,
      lossValue: Math.round(loss * 100) / 100,
      newest: rows.slice(0, 10).map((row) => ({
        label: row.dish,
        when: localDateTime(row.voidedAt, ctx.timezone),
        quantity: row.quantity,
        reason: row.reason,
        outcome: row.bucket,
        voidedBy: row.voidedBy,
      })),
    },
  };
}

export const voidsAndLoss = defineDataset({
  name: 'voidsAndLoss',
  title: 'Voids',
  permission: Permission.LOSS_READ,
  domain: 'voids and loss',
  description:
    'Voided dishes and Loss Detective flags. Measures: voids, items voided, loss value (real loss, Loss Detective’s rules), value of all voids, cooked voids, loss flags. Group by dish, category, who voided, captain, reason, loss outcome, cooked or not, table, section or time. Use mode "list" for individual voids (or flags).',
  link: () => links.loss,
  facts: [voids, flags],
  defaultMeasures: ['voids', 'quantity', 'lossValue'],
  dimensions: {
    dish: { label: 'Dish', key: DISH },
    category: { label: 'Category', key: Prisma.sql`mc.name`, nullLabel: 'Uncategorised' },
    voidedBy: { label: 'Voided by', key: Prisma.sql`vb.name`, nullLabel: 'Unknown' },
    captain: { label: 'Captain', key: Prisma.sql`cap.name`, nullLabel: 'No captain' },
    reason: { label: 'Reason', key: Prisma.sql`v.reason_name` },
    lossBucket: {
      label: 'Outcome',
      key: BUCKET,
      labels: VOID_LOSS_BUCKET_LABELS,
      order: 'fixed',
      fixedOrder: VOID_LOSS_BUCKETS,
    },
    cooked: {
      label: 'Cooked',
      key: Prisma.sql`CASE WHEN (${BUCKET}) = 'NOT_COOKED' THEN 'Not cooked' ELSE 'Cooked' END`,
    },
    table: { label: 'Table', key: Prisma.sql`t.table_number`, nullLabel: 'No table' },
    section: { label: 'Section', key: Prisma.sql`s.name`, nullLabel: 'No section' },
    flagKind: { label: 'Flag kind', key: Prisma.sql`f.kind::text`, labels: KIND_LABELS },
    flagStatus: {
      label: 'Flag status',
      key: Prisma.sql`f.status::text`,
      labels: FLAG_STATUS_LABELS,
    },
  },
  filters: {
    dish: {
      kind: 'name',
      describe: 'Dish name',
      candidates: names(Prisma.sql`SELECT restaurant_id AS rid, name FROM menu_items`),
      // Base dish names: the grouping adds variant names, the filter matches the dish itself.
      condition: inNames(Prisma.sql`COALESCE(cm.name, mi.name, oi.name_snapshot)`),
    },
    category: {
      kind: 'name',
      describe: 'Menu category name',
      candidates: names(Prisma.sql`SELECT restaurant_id AS rid, name FROM menu_categories`),
      condition: inNames(Prisma.sql`mc.name`),
    },
    staff: {
      kind: 'name',
      describe: 'Staff member who voided, or the table’s captain',
      candidates: names(Prisma.sql`SELECT restaurant_id AS rid, name FROM users`),
      condition: (values) =>
        Prisma.sql`(vb.name IN (${Prisma.join(values)}) OR cap.name IN (${Prisma.join(values)}))`,
    },
    reason: {
      kind: 'name',
      describe: 'Void reason',
      candidates: names(
        Prisma.sql`SELECT restaurant_id AS rid, reason_name AS name FROM kot_item_voids`,
      ),
      condition: inNames(Prisma.sql`v.reason_name`),
    },
    lossBucket: {
      kind: 'values',
      describe:
        'Outcome: NOT_COOKED, GUEST_PAID, BACK_IN_STOCK, WASTED, UNEXPLAINED (WASTED + UNEXPLAINED = loss)',
      values: VOID_LOSS_BUCKETS,
      condition: (values) => Prisma.sql`(${BUCKET}) IN (${Prisma.join(values)})`,
    },
    cookedOnly: {
      kind: 'flag',
      describe: 'Only voids made after the kitchen started cooking',
      condition: Prisma.sql`(${BUCKET}) <> 'NOT_COOKED'`,
    },
    table: {
      kind: 'name',
      describe: 'Table number',
      candidates: names(
        Prisma.sql`SELECT restaurant_id AS rid, table_number AS name FROM restaurant_tables`,
      ),
      condition: inNames(Prisma.sql`t.table_number`),
    },
    section: {
      kind: 'name',
      describe: 'Dining section',
      candidates: names(Prisma.sql`SELECT restaurant_id AS rid, name FROM dining_sections`),
      condition: inNames(Prisma.sql`s.name`),
    },
    flagKind: {
      kind: 'values',
      describe: 'Loss flag kinds',
      values: [
        'VOID_AFTER_COOKING',
        'REPEATED_VOIDS',
        'BILL_CANCELLED_AFTER_COOKING',
        'LARGE_DISCOUNT',
      ],
      condition: (values) => Prisma.sql`f.kind::text IN (${Prisma.join(values)})`,
    },
    flagStatus: {
      kind: 'values',
      describe: 'Loss flag statuses',
      values: ['NEW', 'SEEN', 'DISMISSED'],
      condition: (values) => Prisma.sql`f.status::text IN (${Prisma.join(values)})`,
    },
  },
  list,
});
