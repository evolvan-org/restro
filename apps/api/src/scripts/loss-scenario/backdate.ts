import type { PrismaClient } from '@rms/db';

import { shiftOf } from '../../loss/engine/detection';
import type { Ledger } from './ledger';

/**
 * Time travel for API-made history. The API stamps everything "now"; while a simulated service
 * runs, each step records a mark (real instant → simulated instant). Afterwards every timestamp
 * written inside the run is mapped piecewise-linearly onto the simulated timeline, so the KOT
 * that took 400 ms to go PENDING → READY shows as 18 minutes on a Friday evening.
 */
type Mark = { real: number; sim: number };

/** Tables the scenario writes, with the column that says when a row was made. */
const TABLES: readonly { table: string; anchor: string; tenant: boolean }[] = [
  { table: 'guests', anchor: 'created_at', tenant: true },
  { table: 'reservations', anchor: 'created_at', tenant: true },
  { table: 'orders', anchor: 'created_at', tenant: true },
  { table: 'order_items', anchor: 'created_at', tenant: false },
  { table: 'kots', anchor: 'created_at', tenant: true },
  { table: 'kot_items', anchor: 'created_at', tenant: false },
  { table: 'preparation_events', anchor: 'created_at', tenant: true },
  { table: 'kot_item_voids', anchor: 'voided_at', tenant: true },
  { table: 'bills', anchor: 'created_at', tenant: true },
  { table: 'bill_events', anchor: 'created_at', tenant: true },
  { table: 'payments', anchor: 'created_at', tenant: false },
  { table: 'stock_movements', anchor: 'created_at', tenant: true },
  { table: 'stock_batches', anchor: 'received_at', tenant: true },
  { table: 'inventory_purchase_orders', anchor: 'created_at', tenant: true },
  { table: 'inventory_receipts', anchor: 'created_at', tenant: true },
  { table: 'waste_entries', anchor: 'created_at', tenant: true },
  { table: 'notifications', anchor: 'created_at', tenant: true },
  { table: 'loss_flags', anchor: 'created_at', tenant: true },
  { table: 'stock_counts', anchor: 'created_at', tenant: true },
  { table: 'stock_count_lines', anchor: 'created_at', tenant: false },
  { table: 'loss_analyses', anchor: 'created_at', tenant: true },
  { table: 'loss_variances', anchor: 'created_at', tenant: true },
];

export class Timeline {
  private readonly marks: Mark[] = [];
  /** Where the rows each backdate creates are recorded, so a later run can clear them. */
  ledger: Ledger | null = null;

  /** Starts a stretch of real time that maps onto `sim` onwards. */
  begin(sim: Date): void {
    this.marks.push({ real: Date.now(), sim: sim.getTime() });
  }

  /** Everything written since the previous mark happened by `sim`. */
  mark(sim: Date): void {
    const real = Date.now();
    const last = this.marks[this.marks.length - 1];
    if (last && real <= last.real) return;
    this.marks.push({ real, sim: sim.getTime() });
  }

  get empty(): boolean {
    return this.marks.length < 2;
  }

  /** Segments between consecutive marks that both carry time (a `begin` restarts the map). */
  segments(): { r0: number; r1: number; s0: number; s1: number }[] {
    const segments = [];
    for (let i = 1; i < this.marks.length; i += 1) {
      const a = this.marks[i - 1]!;
      const b = this.marks[i]!;
      if (b.real > a.real) segments.push({ r0: a.real, r1: b.real, s0: a.sim, s1: b.sim });
    }
    return segments;
  }

  reset(): void {
    this.marks.length = 0;
  }
}

const iso = (ms: number): string => new Date(ms).toISOString();

function mapExpression(column: string, segments: ReturnType<Timeline['segments']>): string {
  const branches = segments.map(({ r0, r1, s0, s1 }) => {
    const factor = (s1 - s0) / (r1 - r0);
    return `WHEN "${column}" > '${iso(r0)}'::timestamptz AND "${column}" <= '${iso(r1)}'::timestamptz
      THEN '${iso(s0)}'::timestamptz + ("${column}" - '${iso(r0)}'::timestamptz) * ${factor.toFixed(6)}`;
  });
  return `CASE ${branches.join('\n')} ELSE "${column}" END`;
}

let columnCache: Map<string, string[]> | null = null;

async function timestampColumns(db: PrismaClient): Promise<Map<string, string[]>> {
  if (columnCache) return columnCache;
  const rows = await db.$queryRaw<{ table_name: string; column_name: string }[]>`
    SELECT table_name, column_name FROM information_schema.columns
    WHERE table_schema = 'public' AND data_type = 'timestamp with time zone'`;
  columnCache = new Map();
  for (const row of rows) {
    columnCache.set(row.table_name, [...(columnCache.get(row.table_name) ?? []), row.column_name]);
  }
  return columnCache;
}

export type Restaurant = {
  id: string;
  timezone: string;
  servicePeriods: { name: string; startMinute: number; endMinute: number }[];
};

/** Rewrites every timestamp written during the timeline's real stretch onto its simulated one. */
export async function applyTimeline(
  db: PrismaClient,
  restaurant: Restaurant,
  timeline: Timeline,
): Promise<void> {
  const segments = timeline.segments();
  timeline.reset();
  if (!segments.length) return;
  const start = iso(Math.min(...segments.map((s) => s.r0)));
  const end = iso(Math.max(...segments.map((s) => s.r1)));
  const columns = await timestampColumns(db);

  let wasteIds: string[] = [];
  let flagIds: string[] = [];
  for (const { table, anchor, tenant } of TABLES) {
    const cols = columns.get(table) ?? [];
    if (!cols.length) continue;
    const sets = cols.map((col) => `"${col}" = ${mapExpression(col, segments)}`).join(',\n');
    const inRange = cols
      .map((col) => `("${col}" > '${start}'::timestamptz AND "${col}" <= '${end}'::timestamptz)`)
      .join(' OR ');
    const tenantFilter = tenant ? `"restaurant_id" = '${restaurant.id}'::uuid AND` : '';
    // Rows made in this stretch (not ones merely touched), recorded before their times move.
    const created = await db.$queryRawUnsafe<{ id: string }[]>(
      `SELECT "id"::text AS id FROM "${table}"
       WHERE ${tenantFilter} "${anchor}" > '${start}'::timestamptz AND "${anchor}" <= '${end}'::timestamptz`,
    );
    timeline.ledger?.record(
      table,
      created.map((row) => row.id),
    );
    const rows = await db.$queryRawUnsafe<{ id: string }[]>(
      `UPDATE "${table}" SET ${sets}
       WHERE ${tenantFilter} ("${anchor}" > '${start}'::timestamptz AND "${anchor}" <= '${end}'::timestamptz OR ${inRange})
       RETURNING "id"::text AS id`,
    );
    if (table === 'waste_entries') wasteIds = rows.map((row) => row.id);
    if (table === 'loss_flags') flagIds = rows.map((row) => row.id);
  }

  if (wasteIds.length) {
    await db.$executeRaw`
      UPDATE waste_entries SET local_day = (created_at AT TIME ZONE ${restaurant.timezone})::date
      WHERE id = ANY(${wasteIds}::uuid[])`;
  }
  if (flagIds.length) await redateFlags(db, restaurant, flagIds);
}

/**
 * Live flags name the real day and service period they were raised in; give them the simulated
 * ones (local day, period, dedupe key, summary, and the notification that announced them).
 */
async function redateFlags(db: PrismaClient, restaurant: Restaurant, ids: string[]): Promise<void> {
  const flags = await db.lossFlag.findMany({
    where: { id: { in: ids } },
    select: {
      id: true,
      occurredAt: true,
      localDay: true,
      servicePeriodName: true,
      summary: true,
      dedupeKey: true,
    },
  });
  for (const flag of flags) {
    const shift = shiftOf(flag.occurredAt, restaurant.timezone, restaurant.servicePeriods);
    const oldDay = flag.localDay.toISOString().slice(0, 10);
    const oldPeriod = flag.servicePeriodName ?? '';
    const rewrite = (text: string): string =>
      text
        .replace(`${oldPeriod} (${oldDay})`, `${shift.period} (${shift.day})`)
        .replace(`:${oldDay}:${oldPeriod}`, `:${shift.day}:${shift.period}`);
    const summary = rewrite(flag.summary);
    let dedupeKey = rewrite(flag.dedupeKey);
    const clash = await db.lossFlag.findFirst({
      where: { restaurantId: restaurant.id, dedupeKey, id: { not: flag.id } },
      select: { id: true },
    });
    if (clash) dedupeKey = `${dedupeKey}:${flag.id.slice(0, 8)}`;
    await db.lossFlag.update({
      where: { id: flag.id },
      data: {
        localDay: new Date(`${shift.day}T00:00:00.000Z`),
        servicePeriodName: shift.period,
        summary,
        dedupeKey,
      },
    });
    await db.notification.updateMany({
      where: { restaurantId: restaurant.id, entityId: flag.id },
      data: { body: summary },
    });
  }
}
