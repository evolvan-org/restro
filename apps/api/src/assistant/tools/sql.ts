import { Prisma } from '@rms/db';

/** Restaurant-local calendar range, inclusive on both ends. */
export type DayRange = { from: string; to: string; tz: string };

/**
 * The local date of `column` is in range. The first two bounds keep an index on the column usable
 * (a day either side covers every zone); the last one checks the exact local date.
 */
export function inRange(column: string, r: DayRange): Prisma.Sql {
  const c = Prisma.raw(column);
  return Prisma.sql`${c} >= ((${r.from}::date - 1)::timestamp AT TIME ZONE 'UTC')
    AND ${c} < ((${r.to}::date + 2)::timestamp AT TIME ZONE 'UTC')
    AND (${c} AT TIME ZONE ${r.tz})::date BETWEEN ${r.from}::date AND ${r.to}::date`;
}

/** A date column (already a local day) is in range. */
export function dayInRange(column: string, r: { from: string; to: string }): Prisma.Sql {
  return Prisma.sql`${Prisma.raw(column)} BETWEEN ${r.from}::date AND ${r.to}::date`;
}

export function paidBillsWhere(rid: string, r: DayRange): Prisma.Sql {
  return Prisma.sql`b.restaurant_id = ${rid}::uuid AND b.status = 'PAID' AND ${inRange('b.paid_at', r)}`;
}

/** The first service period (by sort order) whose window holds the local time; windows may wrap midnight. */
export function servicePeriodJoin(
  rid: string,
  local: Prisma.Sql,
  restaurantColumn: string,
): Prisma.Sql {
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

export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/** Joins every order-based fact shares: table, section and the staff member who opened it. */
export const ORDER_JOINS = Prisma.sql`
  LEFT JOIN restaurant_tables t ON t.id = o.table_id
  LEFT JOIN dining_sections s ON s.id = t.section_id
  LEFT JOIN users ou ON ou.id = o.created_by_user_id`;

/**
 * Candidate names for a name filter: `sql` selects `rid` (restaurant id) and `name` from one
 * table; the result is the restaurant's distinct names.
 */
export const namesFrom =
  (sql: Prisma.Sql) =>
  (rid: string): Prisma.Sql =>
    Prisma.sql`SELECT DISTINCT name FROM (${sql}) n WHERE n.rid = ${rid}::uuid AND name IS NOT NULL`;

/** `column IN (values)` for a matched name filter. */
export const inList =
  (column: Prisma.Sql) =>
  (values: string[]): Prisma.Sql =>
    Prisma.sql`${column} IN (${Prisma.join(values)})`;

/** Name candidates shared by several data sets. */
export const NAMES = {
  dishes: namesFrom(Prisma.sql`SELECT restaurant_id AS rid, name FROM menu_items`),
  categories: namesFrom(Prisma.sql`SELECT restaurant_id AS rid, name FROM menu_categories`),
  staff: namesFrom(Prisma.sql`SELECT restaurant_id AS rid, name FROM users`),
  tables: namesFrom(
    Prisma.sql`SELECT restaurant_id AS rid, table_number AS name FROM restaurant_tables`,
  ),
  sections: namesFrom(Prisma.sql`SELECT restaurant_id AS rid, name FROM dining_sections`),
};
