import { Injectable } from '@nestjs/common';
import { Prisma } from '@rms/db';

import { PrismaService } from '../../common/database/prisma.service';

/** Restaurant-local calendar range, inclusive on both ends. */
export type DayRange = { from: string; to: string; tz: string };

export type ReservationFilter = {
  dateField: 'created' | 'visit';
  statuses?: readonly string[];
  minPartySize?: number;
};

/**
 * Every query Chotu's tools run. Read-only, always scoped by the caller's restaurant (never a tool
 * input) and bounded by a 5 s statement timeout. Money comes back as numbers in rupees.
 */
@Injectable()
export class AssistantToolsRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** Any read-only query, under the same 5 s timeout. The data-set tools build their own SQL. */
  query<T>(query: Prisma.Sql): Promise<T[]> {
    return this.run<T>(query);
  }

  private run<T>(query: Prisma.Sql): Promise<T[]> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SET LOCAL statement_timeout = '5s'`;
      return tx.$queryRaw<T[]>(query);
    });
  }

  // ─── Reservations & guests ────────────────────────────────────────────────

  private reservationWhere(rid: string, r: DayRange, filter: ReservationFilter): Prisma.Sql {
    const column = filter.dateField === 'created' ? 'r.created_at' : 'r.reservation_at';
    const statuses = filter.statuses?.length
      ? Prisma.sql`AND r.status::text IN (${Prisma.join(filter.statuses)})`
      : Prisma.empty;
    const party =
      filter.minPartySize !== undefined
        ? Prisma.sql`AND r.party_size >= ${filter.minPartySize}`
        : Prisma.empty;
    return Prisma.sql`r.restaurant_id = ${rid}::uuid AND ${inRange(column, r)} ${statuses} ${party}`;
  }

  async reservationTotals(
    rid: string,
    r: DayRange,
    filter: ReservationFilter,
  ): Promise<{ bookings: number; covers: number; noShows: number; cancelled: number }> {
    const [row] = await this.run<{
      bookings: number;
      covers: number;
      noShows: number;
      cancelled: number;
    }>(Prisma.sql`
      SELECT COUNT(*)::int AS bookings,
        COALESCE(SUM(r.party_size), 0)::int AS covers,
        COUNT(*) FILTER (WHERE r.status = 'NO_SHOW')::int AS "noShows",
        COUNT(*) FILTER (WHERE r.status = 'CANCELLED')::int AS cancelled
      FROM reservations r
      WHERE ${this.reservationWhere(rid, r, filter)}
    `);
    return row ?? { bookings: 0, covers: 0, noShows: 0, cancelled: 0 };
  }

  reservationRows(
    rid: string,
    r: DayRange,
    filter: ReservationFilter,
    limit: number,
  ): Promise<
    {
      guestName: string;
      phone: string;
      partySize: number;
      reservationAt: Date;
      tableNumber: string | null;
      status: string;
    }[]
  > {
    const order =
      filter.dateField === 'created'
        ? Prisma.sql`r.created_at DESC`
        : Prisma.sql`r.reservation_at DESC`;
    return this.run(Prisma.sql`
      SELECT g.guest_name AS "guestName", g.phone_number AS phone, r.party_size AS "partySize",
        r.reservation_at AS "reservationAt", t.table_number AS "tableNumber", r.status::text AS status
      FROM reservations r
      JOIN guests g ON g.id = r.guest_id AND g.restaurant_id = r.restaurant_id
      LEFT JOIN restaurant_tables t ON t.id = r.table_id
      WHERE ${this.reservationWhere(rid, r, filter)}
      ORDER BY ${order}
      LIMIT ${limit}
    `);
  }

  /** Bookings and covers by visit date, grouped as asked. `key` is a day, ISO weekday, period or status. */
  reservationGroups(
    rid: string,
    r: DayRange,
    groupBy: 'day' | 'weekday' | 'servicePeriod' | 'status',
  ): Promise<{ key: string; bookings: number; covers: number }[]> {
    const local = Prisma.sql`(r.reservation_at AT TIME ZONE ${r.tz})`;
    const key =
      groupBy === 'day'
        ? Prisma.sql`TO_CHAR(${local}::date, 'YYYY-MM-DD')`
        : groupBy === 'weekday'
          ? Prisma.sql`EXTRACT(ISODOW FROM ${local})::int::text`
          : groupBy === 'status'
            ? Prisma.sql`r.status::text`
            : Prisma.sql`COALESCE(sp.name, 'Other')`;
    const period =
      groupBy === 'servicePeriod' ? servicePeriodJoin(rid, local, 'r.restaurant_id') : Prisma.empty;
    return this.run(Prisma.sql`
      SELECT ${key} AS key, COUNT(*)::int AS bookings, COALESCE(SUM(r.party_size), 0)::int AS covers
      FROM reservations r
      ${period}
      WHERE ${this.reservationWhere(rid, r, { dateField: 'visit' })}
      GROUP BY 1
      ORDER BY 1
    `);
  }

  /** Up to 20 guests by name fragment or phone suffix, with visits and spend. */
  findGuests(
    rid: string,
    match: { name: string } | { phoneSuffix: string },
  ): Promise<
    {
      guestName: string;
      phone: string;
      visits: number;
      lastVisit: Date | null;
      spend: number;
    }[]
  > {
    const where =
      'name' in match
        ? Prisma.sql`g.guest_name ILIKE ${`%${escapeLike(match.name)}%`}`
        : Prisma.sql`regexp_replace(g.phone_number, '\\D', '', 'g') LIKE ${`%${match.phoneSuffix}`}`;
    return this.run(Prisma.sql`
      WITH matched AS (
        SELECT g.id, g.guest_name, g.phone_number FROM guests g
        WHERE g.restaurant_id = ${rid}::uuid AND ${where}
        ORDER BY g.guest_name
        LIMIT 20
      ),
      visits AS (
        SELECT r.guest_id, COUNT(*)::int AS visits, MAX(r.reservation_at) AS last_visit
        FROM reservations r JOIN matched m ON m.id = r.guest_id
        WHERE r.restaurant_id = ${rid}::uuid AND r.status IN ('COMPLETED', 'SEATED')
        GROUP BY r.guest_id
      ),
      guest_orders AS (
        SELECT r.guest_id, o.id AS order_id
        FROM reservations r
        JOIN matched m ON m.id = r.guest_id
        JOIN orders o ON o.reservation_id = r.id AND o.restaurant_id = r.restaurant_id
        WHERE r.restaurant_id = ${rid}::uuid
        UNION
        SELECT qg.guest_id, qs.order_id
        FROM qr_guests qg
        JOIN matched m ON m.id = qg.guest_id
        JOIN qr_sessions qs ON qs.id = qg.session_id AND qs.restaurant_id = qg.restaurant_id
        WHERE qg.restaurant_id = ${rid}::uuid AND qs.order_id IS NOT NULL
      ),
      spend AS (
        SELECT go.guest_id, SUM(b.subtotal - b.discount_amount) AS spend
        FROM guest_orders go
        JOIN bills b ON b.order_id = go.order_id AND b.status = 'PAID'
        WHERE b.restaurant_id = ${rid}::uuid
        GROUP BY go.guest_id
      )
      SELECT m.guest_name AS "guestName", m.phone_number AS phone,
        COALESCE(v.visits, 0)::int AS visits, v.last_visit AS "lastVisit",
        ROUND(COALESCE(s.spend, 0), 2)::float8 AS spend
      FROM matched m
      LEFT JOIN visits v ON v.guest_id = m.id
      LEFT JOIN spend s ON s.guest_id = m.id
      ORDER BY COALESCE(v.visits, 0) DESC, m.guest_name
    `);
  }

  // ─── Sales & billing ──────────────────────────────────────────────────────

  async salesTotals(
    rid: string,
    r: DayRange,
  ): Promise<{ net: number; gross: number; bills: number }> {
    const [row] = await this.run<{ net: number; gross: number; bills: number }>(Prisma.sql`
      SELECT ROUND(COALESCE(SUM(b.subtotal - b.discount_amount), 0), 2)::float8 AS net,
        ROUND(COALESCE(SUM(b.total_amount), 0), 2)::float8 AS gross,
        COUNT(*)::int AS bills
      FROM bills b
      WHERE ${paidBillsWhere(rid, r)}
    `);
    return row ?? { net: 0, gross: 0, bills: 0 };
  }

  /** Net sales by local day (days without sales are absent). */
  salesByDay(rid: string, r: DayRange): Promise<{ key: string; value: number }[]> {
    return this.run(Prisma.sql`
      SELECT TO_CHAR((b.paid_at AT TIME ZONE ${r.tz})::date, 'YYYY-MM-DD') AS key,
        ROUND(SUM(b.subtotal - b.discount_amount), 2)::float8 AS value
      FROM bills b
      WHERE ${paidBillsWhere(rid, r)}
      GROUP BY 1 ORDER BY 1
    `);
  }

  /** Net sales by ISO weekday (1 = Monday), local hour or service period. */
  salesGroups(
    rid: string,
    r: DayRange,
    groupBy: 'weekday' | 'hour' | 'servicePeriod',
  ): Promise<{ key: string; value: number }[]> {
    const local = Prisma.sql`(b.paid_at AT TIME ZONE ${r.tz})`;
    const key =
      groupBy === 'weekday'
        ? Prisma.sql`EXTRACT(ISODOW FROM ${local})::int::text`
        : groupBy === 'hour'
          ? Prisma.sql`EXTRACT(HOUR FROM ${local})::int::text`
          : Prisma.sql`COALESCE(sp.name, 'Other')`;
    const period =
      groupBy === 'servicePeriod' ? servicePeriodJoin(rid, local, 'b.restaurant_id') : Prisma.empty;
    return this.run(Prisma.sql`
      SELECT ${key} AS key, ROUND(SUM(b.subtotal - b.discount_amount), 2)::float8 AS value
      FROM bills b
      ${period}
      WHERE ${paidBillsWhere(rid, r)}
      GROUP BY 1
    `);
  }

  /** Net sales and covers per final table (or section), with each one's share of the totals. */
  revenueByTable(
    rid: string,
    r: DayRange,
    groupBy: 'table' | 'section',
  ): Promise<
    {
      label: string;
      section: string;
      net: number;
      covers: number;
      netShare: number;
      coverShare: number;
    }[]
  > {
    const label = groupBy === 'table' ? Prisma.sql`t.table_number` : Prisma.sql`s.name`;
    const group =
      groupBy === 'table' ? Prisma.sql`t.id, t.table_number, s.name` : Prisma.sql`s.id, s.name`;
    return this.run(Prisma.sql`
      WITH grouped AS (
        SELECT ${label} AS label, s.name AS section,
          SUM(b.subtotal - b.discount_amount) AS net,
          SUM(COALESCE(o.guest_count, res.party_size, 0)) AS covers
        FROM bills b
        JOIN orders o ON o.id = b.order_id AND o.restaurant_id = b.restaurant_id
        JOIN restaurant_tables t ON t.id = o.table_id
        JOIN dining_sections s ON s.id = t.section_id
        LEFT JOIN reservations res ON res.id = o.reservation_id
        WHERE ${paidBillsWhere(rid, r)}
        GROUP BY ${group}
      )
      SELECT label, section, ROUND(net, 2)::float8 AS net, covers::int AS covers,
        COALESCE(net / NULLIF(SUM(net) OVER (), 0) * 100, 0)::float8 AS "netShare",
        COALESCE(covers::numeric / NULLIF(SUM(covers) OVER (), 0) * 100, 0)::float8 AS "coverShare"
      FROM grouped
      ORDER BY net DESC, label
      LIMIT 30
    `);
  }

  /** COMPLETED payments by local payment date, per method. */
  paymentsByMethod(
    rid: string,
    r: DayRange,
  ): Promise<{ method: string; amount: number; tips: number; count: number }[]> {
    return this.run(Prisma.sql`
      SELECT p.payment_method::text AS method,
        ROUND(SUM(p.amount), 2)::float8 AS amount,
        ROUND(SUM(p.tip_amount), 2)::float8 AS tips,
        COUNT(*)::int AS count
      FROM payments p
      JOIN bills b ON b.id = p.bill_id
      WHERE b.restaurant_id = ${rid}::uuid AND p.status = 'COMPLETED'
        AND ${inRange('COALESCE(p.paid_at, p.created_at)', r)}
      GROUP BY 1
      ORDER BY amount DESC
    `);
  }

  async discounts(rid: string, r: DayRange): Promise<{ discount: number; discounted: number }> {
    const [row] = await this.run<{ discount: number; discounted: number }>(Prisma.sql`
      SELECT ROUND(COALESCE(SUM(b.discount_amount), 0), 2)::float8 AS discount,
        COUNT(*) FILTER (WHERE b.discount_amount > 0)::int AS discounted
      FROM bills b
      WHERE ${paidBillsWhere(rid, r)}
    `);
    return row ?? { discount: 0, discounted: 0 };
  }

  /** Bills cancelled in range (by the cancellation's local date), per reason. */
  cancellations(
    rid: string,
    r: DayRange,
  ): Promise<{ reason: string; count: number; value: number }[]> {
    return this.run(Prisma.sql`
      WITH cancelled AS (
        SELECT DISTINCT ON (b.id) b.id, b.subtotal,
          COALESCE(NULLIF(e.reason, ''), NULLIF(b.cancellation_reason, ''), 'No reason given') AS reason
        FROM bill_events e
        JOIN bills b ON b.id = e.bill_id AND b.restaurant_id = e.restaurant_id
        WHERE e.restaurant_id = ${rid}::uuid AND e.kind = 'CANCELLED' AND b.status = 'CANCELLED'
          AND ${inRange('e.created_at', r)}
        ORDER BY b.id, e.created_at DESC
      )
      SELECT reason, COUNT(*)::int AS count, ROUND(SUM(subtotal), 2)::float8 AS value
      FROM cancelled
      GROUP BY reason
      ORDER BY count DESC, reason
    `);
  }

  // ─── Menu performance ─────────────────────────────────────────────────────

  /**
   * Sold quantity and net item revenue per dish on PAID orders in range. Bottom lists start from
   * active dishes, so dishes that sold nothing appear too.
   */
  itemSales(
    rid: string,
    r: DayRange,
    options: { category?: string; includeUnsold: boolean },
  ): Promise<{ name: string; category: string; quantity: number; revenue: number }[]> {
    const category = options.category
      ? Prisma.sql`AND mc.name ILIKE ${`%${escapeLike(options.category)}%`}`
      : Prisma.empty;
    const unsold = options.includeUnsold ? Prisma.sql`mi.is_active` : Prisma.sql`s.quantity > 0`;
    return this.run(Prisma.sql`
      WITH sold AS (
        SELECT oi.menu_item_id,
          SUM(oi.quantity - oi.voided_quantity) AS quantity,
          SUM((oi.quantity - oi.voided_quantity) * oi.unit_price) AS revenue
        FROM bills b
        JOIN order_items oi ON oi.order_id = b.order_id
        WHERE ${paidBillsWhere(rid, r)}
          AND oi.status = 'ACTIVE' AND oi.quantity > oi.voided_quantity
        GROUP BY oi.menu_item_id
      )
      SELECT mi.name, mc.name AS category,
        COALESCE(s.quantity, 0)::int AS quantity,
        ROUND(COALESCE(s.revenue, 0), 2)::float8 AS revenue
      FROM menu_items mi
      JOIN menu_categories mc ON mc.id = mi.category_id
      LEFT JOIN sold s ON s.menu_item_id = mi.id
      WHERE mi.restaurant_id = ${rid}::uuid AND (${unsold}) ${category}
    `);
  }

  /**
   * "Again same visit": among PAID orders with at least two KOTs that contain the dish, the share
   * where the dish was on two or more of those KOTs.
   */
  againSameVisit(
    rid: string,
    r: DayRange,
    limit: number,
  ): Promise<{ name: string; again: number; orders: number; pct: number }[]> {
    return this.run(Prisma.sql`
      WITH paid AS (
        SELECT b.order_id FROM bills b WHERE ${paidBillsWhere(rid, r)}
      ),
      lines AS (
        SELECT DISTINCT k.order_id, k.id AS kot_id, oi.menu_item_id
        FROM kots k
        JOIN paid p ON p.order_id = k.order_id
        JOIN kot_items ki ON ki.kot_id = k.id
        JOIN order_items oi ON oi.id = ki.order_item_id
        WHERE k.restaurant_id = ${rid}::uuid
          AND ki.component_menu_item_id IS NULL
          AND ki.quantity > ki.voided_quantity
      ),
      multi AS (
        SELECT order_id FROM lines GROUP BY order_id HAVING COUNT(DISTINCT kot_id) >= 2
      ),
      per_order AS (
        SELECT l.order_id, l.menu_item_id, COUNT(DISTINCT l.kot_id) AS kots
        FROM lines l JOIN multi m ON m.order_id = l.order_id
        GROUP BY l.order_id, l.menu_item_id
      )
      SELECT mi.name,
        COUNT(*) FILTER (WHERE po.kots >= 2)::int AS again,
        COUNT(*)::int AS orders,
        ROUND(COUNT(*) FILTER (WHERE po.kots >= 2)::numeric / COUNT(*) * 100, 1)::float8 AS pct
      FROM per_order po
      JOIN menu_items mi ON mi.id = po.menu_item_id
      GROUP BY mi.id, mi.name
      HAVING COUNT(*) FILTER (WHERE po.kots >= 2) > 0
      ORDER BY pct DESC, again DESC, mi.name
      LIMIT ${limit}
    `);
  }

  /**
   * "Repeat by same guest": guests who had the dish on two or more PAID orders. A guest is known
   * through the order's reservation or a QR guest on the order's session (once per order).
   */
  repeatGuests(
    rid: string,
    r: DayRange,
    limit: number,
  ): Promise<{ name: string; guests: number }[]> {
    return this.run(Prisma.sql`
      WITH paid AS (
        SELECT b.order_id FROM bills b WHERE ${paidBillsWhere(rid, r)}
      ),
      order_guests AS (
        SELECT o.id AS order_id, res.guest_id
        FROM orders o
        JOIN paid p ON p.order_id = o.id
        JOIN reservations res ON res.id = o.reservation_id
        WHERE o.restaurant_id = ${rid}::uuid
        UNION
        SELECT qs.order_id, qg.guest_id
        FROM qr_sessions qs
        JOIN paid p ON p.order_id = qs.order_id
        JOIN qr_guests qg ON qg.session_id = qs.id
        WHERE qs.restaurant_id = ${rid}::uuid
      ),
      order_dishes AS (
        SELECT DISTINCT oi.order_id, oi.menu_item_id
        FROM order_items oi
        JOIN paid p ON p.order_id = oi.order_id
        WHERE oi.status = 'ACTIVE' AND oi.quantity > oi.voided_quantity
      ),
      repeats AS (
        SELECT od.menu_item_id, og.guest_id
        FROM order_dishes od
        JOIN order_guests og ON og.order_id = od.order_id
        GROUP BY od.menu_item_id, og.guest_id
        HAVING COUNT(DISTINCT od.order_id) >= 2
      )
      SELECT mi.name, COUNT(*)::int AS guests
      FROM repeats rp
      JOIN menu_items mi ON mi.id = rp.menu_item_id
      GROUP BY mi.id, mi.name
      ORDER BY guests DESC, mi.name
      LIMIT ${limit}
    `);
  }

  // ─── Stock, waste & loss ──────────────────────────────────────────────────

  stockLevels(
    rid: string,
    options: { lowOnly: boolean; search?: string },
  ): Promise<
    { name: string; stock: number; unit: string | null; reorderLevel: number; low: boolean }[]
  > {
    const search = options.search
      ? Prisma.sql`AND si.name ILIKE ${`%${escapeLike(options.search)}%`}`
      : Prisma.empty;
    const low = Prisma.sql`(si.current_stock <= si.reorder_level AND si.reorder_level > 0)`;
    const lowOnly = options.lowOnly ? Prisma.sql`AND ${low}` : Prisma.empty;
    return this.run(Prisma.sql`
      SELECT si.name, ROUND(si.current_stock, 3)::float8 AS stock, si.base_unit::text AS unit,
        ROUND(si.reorder_level, 3)::float8 AS "reorderLevel", ${low} AS low
      FROM stock_items si
      WHERE si.restaurant_id = ${rid}::uuid AND si.is_active ${lowOnly} ${search}
      ORDER BY ${low} DESC, si.name
      LIMIT 200
    `);
  }

  private wasteWhere(rid: string, r: { from: string; to: string }): Prisma.Sql {
    return Prisma.sql`w.restaurant_id = ${rid}::uuid AND w.status <> 'DISPUTED'
      AND w.local_day BETWEEN ${r.from}::date AND ${r.to}::date`;
  }

  async wasteTotals(
    rid: string,
    r: { from: string; to: string },
  ): Promise<{ cost: number; entries: number }> {
    const [row] = await this.run<{ cost: number; entries: number }>(Prisma.sql`
      SELECT ROUND(COALESCE(SUM(w.cost), 0), 2)::float8 AS cost, COUNT(*)::int AS entries
      FROM waste_entries w WHERE ${this.wasteWhere(rid, r)}
    `);
    return row ?? { cost: 0, entries: 0 };
  }

  wasteByDay(rid: string, r: DayRange): Promise<{ key: string; value: number }[]> {
    return this.run(Prisma.sql`
      SELECT TO_CHAR(w.local_day, 'YYYY-MM-DD') AS key, ROUND(SUM(w.cost), 2)::float8 AS value
      FROM waste_entries w WHERE ${this.wasteWhere(rid, r)}
      GROUP BY 1 ORDER BY 1
    `);
  }

  wasteByItem(
    rid: string,
    r: DayRange,
  ): Promise<{ item: string; quantity: number; unit: string | null; cost: number }[]> {
    return this.run(Prisma.sql`
      SELECT w.item_name AS item, ROUND(SUM(w.quantity), 3)::float8 AS quantity,
        w.unit::text AS unit, ROUND(SUM(w.cost), 2)::float8 AS cost
      FROM waste_entries w WHERE ${this.wasteWhere(rid, r)}
      GROUP BY w.item_name, w.unit
      ORDER BY cost DESC, item
    `);
  }

  voidsByReason(
    rid: string,
    r: DayRange,
  ): Promise<{ reason: string; voids: number; items: number; value: number }[]> {
    return this.run(Prisma.sql`
      SELECT v.reason_name AS reason, COUNT(*)::int AS voids, SUM(v.quantity)::int AS items,
        ROUND(SUM(v.quantity * oi.unit_price), 2)::float8 AS value
      FROM kot_item_voids v
      JOIN order_items oi ON oi.id = v.order_item_id
      WHERE v.restaurant_id = ${rid}::uuid AND ${inRange('v.voided_at', r)}
      GROUP BY v.reason_name
      ORDER BY value DESC, reason
    `);
  }

  lossFlags(
    rid: string,
    r: DayRange,
    statuses?: readonly string[],
  ): Promise<{ day: string; kind: string; title: string; status: string }[]> {
    const status = statuses?.length
      ? Prisma.sql`AND f.status::text IN (${Prisma.join(statuses)})`
      : Prisma.empty;
    return this.run(Prisma.sql`
      SELECT TO_CHAR(f.local_day, 'YYYY-MM-DD') AS day, f.kind::text AS kind, f.title,
        f.status::text AS status
      FROM loss_flags f
      WHERE f.restaurant_id = ${rid}::uuid
        AND f.local_day BETWEEN ${r.from}::date AND ${r.to}::date ${status}
      ORDER BY f.occurred_at DESC
      LIMIT 100
    `);
  }
}

/**
 * The local date of `column` is in range. The first two bounds keep an index on the column usable
 * (a day either side covers every zone); the last one checks the exact local date.
 */
function inRange(column: string, r: DayRange): Prisma.Sql {
  const c = Prisma.raw(column);
  return Prisma.sql`${c} >= ((${r.from}::date - 1)::timestamp AT TIME ZONE 'UTC')
    AND ${c} < ((${r.to}::date + 2)::timestamp AT TIME ZONE 'UTC')
    AND (${c} AT TIME ZONE ${r.tz})::date BETWEEN ${r.from}::date AND ${r.to}::date`;
}

function paidBillsWhere(rid: string, r: DayRange): Prisma.Sql {
  return Prisma.sql`b.restaurant_id = ${rid}::uuid AND b.status = 'PAID' AND ${inRange('b.paid_at', r)}`;
}

/** The first service period (by sort order) whose window holds the local time; windows may wrap midnight. */
function servicePeriodJoin(rid: string, local: Prisma.Sql, restaurantColumn: string): Prisma.Sql {
  const minute = Prisma.sql`(EXTRACT(HOUR FROM ${local}) * 60 + EXTRACT(MINUTE FROM ${local}))::int`;
  return Prisma.sql`
    LEFT JOIN LATERAL (
      SELECT p.name FROM service_periods p
      WHERE p.restaurant_id = ${Prisma.raw(restaurantColumn)} AND p.restaurant_id = ${rid}::uuid
        AND CASE WHEN p.start_minute <= p.end_minute
          THEN ${minute} >= p.start_minute AND ${minute} < p.end_minute
          ELSE ${minute} >= p.start_minute OR ${minute} < p.end_minute END
      ORDER BY p.sort_order
      LIMIT 1
    ) sp ON true`;
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (c) => `\\${c}`);
}
