import type { Prisma } from '@rms/db';

/** An inclusive restaurant-local date range and its half-open UTC bounds. */
export type ResolvedLocalRange = {
  from: string;
  to: string;
  startAt: Date;
  endAt: Date;
  timezone: string;
  currency: string;
};

/**
 * Resolves an inclusive local date range to half-open UTC bounds in the restaurant timezone.
 * Missing dates fall back to the first bill's local date and to today.
 */
export async function resolveLocalRange(
  tx: Prisma.TransactionClient,
  restaurantId: string,
  from: string | undefined,
  to: string | undefined,
): Promise<ResolvedLocalRange> {
  const [range] = await tx.$queryRaw<ResolvedLocalRange[]>`
    WITH ctx AS (
      SELECT r.timezone, r.currency,
        (CURRENT_TIMESTAMP AT TIME ZONE r.timezone)::date AS today,
        (
          SELECT (MIN(b.generated_at) AT TIME ZONE r.timezone)::date
          FROM bills b
          WHERE b.restaurant_id = r.id
        ) AS first_bill_day
      FROM restaurants r
      WHERE r.id = ${restaurantId}::uuid
    ),
    bounds AS (
      SELECT timezone, currency,
        COALESCE(${from ?? null}::date, LEAST(first_bill_day, today), today) AS first_day,
        COALESCE(${to ?? null}::date, today) AS last_day
      FROM ctx
    )
    SELECT TO_CHAR(first_day, 'YYYY-MM-DD') AS "from",
      TO_CHAR(last_day, 'YYYY-MM-DD') AS "to",
      first_day::timestamp AT TIME ZONE timezone AS "startAt",
      (last_day + 1)::timestamp AT TIME ZONE timezone AS "endAt",
      timezone,
      currency
    FROM bounds
  `;
  if (!range) throw new Error(`Restaurant ${restaurantId} not found`);
  return range;
}
