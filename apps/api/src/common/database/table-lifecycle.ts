import { Prisma } from '@rms/db';
import {
  MAX_RESERVATION_GRACE_MINUTES,
  MIN_RESERVATION_GRACE_MINUTES,
  RESERVATION_HOLD_LEAD_MINUTES,
} from '@rms/shared';

type DatabaseClient = Prisma.TransactionClient;

export async function updateTableStatusIfCurrent(
  db: DatabaseClient,
  restaurantId: string,
  tableId: string,
  expectedStatusId: string,
  targetStatusId: string,
  changedAt = new Date(),
): Promise<boolean> {
  const { count } = await db.restaurantTable.updateMany({
    where: { id: tableId, restaurantId, currentStatusId: expectedStatusId },
    data: { currentStatusId: targetStatusId, statusChangedAt: changedAt },
  });
  return count > 0;
}

export async function setTableLifecycleStatus(
  db: DatabaseClient,
  restaurantId: string,
  tableId: string,
  statusCode: 'AVAILABLE' | 'RESERVED' | 'OCCUPIED' | 'NEEDS_CLEANING',
  actorUserId?: string,
): Promise<void> {
  const status = await db.tableStatus.findFirst({
    where: { restaurantId, code: statusCode, isActive: true },
    select: { id: true },
  });
  if (!status) throw new Error(`Active table status ${statusCode} is not configured`);

  const table = await db.restaurantTable.findFirst({
    where: { id: tableId, restaurantId },
    select: { currentStatusId: true },
  });
  if (!table || table.currentStatusId === status.id) return;

  const changedAt = new Date();
  await db.restaurantTable.update({
    where: { id: tableId, restaurantId },
    data: { currentStatusId: status.id, statusChangedAt: changedAt },
  });
  if (actorUserId) {
    await db.tableStatusAuditLog.create({
      data: {
        restaurantId,
        tableId,
        fromStatusId: table.currentStatusId,
        toStatusId: status.id,
        actorUserId,
        isManual: false,
        createdAt: changedAt,
      },
    });
  }
}

// Merged tables (REST-117): a linked table is occupied by its primary's order or seated party, and
// a booking holds every table it lists in reservation_tables, not only its primary (see
// desiredTableStatuses).
const managedStatuses = ['AVAILABLE', 'RESERVED', 'OCCUPIED'];
const requiredStatuses = [...managedStatuses, 'NEEDS_CLEANING'];

/**
 * The grace SQL for a restaurant row aliased `restaurant`: the stored minutes clamped to the allowed
 * range (the CHECK constraint enforces it too), so a bad value can never hold tables forever.
 * Same clamp as normalizeGraceMinutes in @rms/shared.
 */
const graceIntervalSql = Prisma.sql`(LEAST(GREATEST(restaurant.reservation_grace_minutes, ${MIN_RESERVATION_GRACE_MINUTES}), ${MAX_RESERVATION_GRACE_MINUTES}) * INTERVAL '1 minute')`;

/**
 * REST-143: a BOOKED reservation whose guest hasn't arrived by the end of the restaurant's grace
 * period becomes NO_SHOW, which releases its table. Bookings with an active order linked to them
 * are left alone (the party is being served). Runs before any table status is worked out, and
 * locks reservations before tables, the same order every other floor write uses.
 *
 * This only persists what every read already assumes: decision points ignore overdue BOOKED rows
 * (see reservation-scope.ts), so correctness never waits for this sweep.
 */
export async function expireOverdueBookings(
  db: DatabaseClient,
  restaurantId: string,
  asOf: Date,
): Promise<number> {
  return db.$executeRaw`
    UPDATE reservations r
    SET status = 'NO_SHOW', updated_at = NOW()
    FROM restaurants restaurant
    WHERE restaurant.id = r.restaurant_id
      AND r.restaurant_id = ${restaurantId}::uuid
      AND r.status = 'BOOKED'
      AND r.reservation_at < ${asOf}::timestamptz - ${graceIntervalSql}
      AND NOT EXISTS (
        SELECT 1 FROM orders o
        WHERE o.restaurant_id = r.restaurant_id
          AND o.reservation_id = r.id
          AND o.status IN ('OPEN', 'SUBMITTED')
      )
  `;
}

async function assertLifecycleStatuses(db: DatabaseClient, restaurantId: string): Promise<void> {
  // Fail explicitly, as the single-table setter does, rather than silently skipping
  // transitions when a required lifecycle status is unavailable.
  const statuses = await db.tableStatus.findMany({
    where: { restaurantId, isActive: true, code: { in: requiredStatuses } },
    select: { code: true },
  });
  for (const code of requiredStatuses) {
    if (!statuses.some((status) => status.code === code)) {
      throw new Error(`Active table status ${code} is not configured`);
    }
  }
}

async function reconciliationTime(db: DatabaseClient): Promise<Date> {
  const [clock] = await db.$queryRaw<{ asOf: Date }[]>`
    SELECT date_trunc('milliseconds', statement_timestamp()) AS "asOf"
  `;
  return clock.asOf;
}

function desiredTableStatuses(restaurantId: string, asOf: Date, tableIds?: readonly string[]) {
  const scope = tableIds
    ? Prisma.sql`AND rt.id IN (${Prisma.join(tableIds.map((id) => Prisma.sql`${id}::uuid`))})`
    : Prisma.empty;
  return Prisma.sql`
    SELECT rt.id, rt.current_status_id, current_status.code AS current_code,
      booking.created_by_user_id,
      CASE
        WHEN EXISTS (
          SELECT 1 FROM orders o
          WHERE o.table_id IN (rt.id, rt.merged_into_table_id)
            AND o.restaurant_id = rt.restaurant_id
            AND o.status IN ('OPEN', 'SUBMITTED')
        ) OR EXISTS (
          SELECT 1 FROM reservations r
          WHERE r.restaurant_id = rt.restaurant_id
            AND r.status = 'SEATED'
            AND (
              r.table_id IN (rt.id, rt.merged_into_table_id)
              OR EXISTS (
                SELECT 1 FROM reservation_tables link
                WHERE link.reservation_id = r.id AND link.table_id = rt.id
              )
            )
        ) THEN 'OCCUPIED'
        WHEN booking.created_by_user_id IS NOT NULL THEN 'RESERVED'
        ELSE 'AVAILABLE'
      END AS status_code
    FROM restaurant_tables rt
    JOIN table_statuses current_status
      ON current_status.id = rt.current_status_id AND current_status.restaurant_id = rt.restaurant_id
    JOIN restaurants restaurant ON restaurant.id = rt.restaurant_id
    LEFT JOIN LATERAL (
      SELECT r.created_by_user_id FROM reservations r
      WHERE r.restaurant_id = rt.restaurant_id
        AND (
          r.table_id = rt.id
          OR EXISTS (
            SELECT 1 FROM reservation_tables link
            WHERE link.reservation_id = r.id AND link.table_id = rt.id
          )
        )
        AND r.status = 'BOOKED'
        -- Same window as getReservationHoldWindow: lead time before, grace period after.
        AND r.reservation_at BETWEEN ${asOf}::timestamptz - ${graceIntervalSql}
          AND ${asOf}::timestamptz + (${RESERVATION_HOLD_LEAD_MINUTES} * INTERVAL '1 minute')
      ORDER BY r.reservation_at, r.id
      LIMIT 1
    ) booking ON true
    WHERE rt.restaurant_id = ${restaurantId}::uuid AND rt.is_active = true
      AND current_status.code IN (${Prisma.join(managedStatuses)})
      ${scope}
  `;
}

async function writeReconciledStatuses(
  db: DatabaseClient,
  restaurantId: string,
  tableIds: readonly string[],
  asOf: Date,
): Promise<void> {
  await db.$executeRaw`
    WITH desired AS (${desiredTableStatuses(restaurantId, asOf, tableIds)}), changed AS (
      UPDATE restaurant_tables rt
      SET current_status_id = target.id,
        status_changed_at = statement_timestamp(), updated_at = statement_timestamp()
      FROM desired
      JOIN table_statuses target
        ON target.restaurant_id = ${restaurantId}::uuid
        AND target.code = desired.status_code
        AND target.is_active = true
      WHERE rt.id = desired.id AND desired.current_code <> desired.status_code
      RETURNING rt.id, desired.current_status_id AS from_status_id, target.id AS to_status_id,
        desired.status_code, desired.created_by_user_id, rt.status_changed_at
    )
    INSERT INTO table_status_audit_logs (
      id, restaurant_id, table_id, from_status_id, to_status_id, actor_user_id, is_manual, created_at
    )
    SELECT gen_random_uuid(), ${restaurantId}::uuid, id, from_status_id, to_status_id,
      created_by_user_id, false, status_changed_at
    FROM changed WHERE status_code = 'RESERVED'
  `;
}

export async function reconcileRestaurantTableStatuses(
  db: DatabaseClient,
  restaurantId: string,
): Promise<Date> {
  await assertLifecycleStatuses(db, restaurantId);
  const asOf = await reconciliationTime(db);
  await expireOverdueBookings(db, restaurantId, asOf);
  // Only contend for rows that may need a write. Recompute after locking in a new statement
  // so a writer that committed during candidate selection cannot leave us with stale inputs.
  const locked = await db.$queryRaw<{ id: string }[]>`
    SELECT rt.id
    FROM restaurant_tables rt
    JOIN (${desiredTableStatuses(restaurantId, asOf)}) desired ON desired.id = rt.id
    WHERE desired.current_code <> desired.status_code
    ORDER BY rt.id
    FOR UPDATE OF rt SKIP LOCKED
  `;
  if (locked.length > 0) {
    const lockedAsOf = await reconciliationTime(db);
    await writeReconciledStatuses(
      db,
      restaurantId,
      locked.map(({ id }) => id),
      lockedAsOf,
    );
    return lockedAsOf;
  }
  return asOf;
}

/** Write-path callers already hold the affected table locks in the enclosing transaction. */
export async function reconcileTableStatuses(
  db: DatabaseClient,
  restaurantId: string,
  tableIds: readonly string[],
): Promise<void> {
  if (tableIds.length === 0) return;
  await assertLifecycleStatuses(db, restaurantId);
  await writeReconciledStatuses(db, restaurantId, tableIds, await reconciliationTime(db));
}

export function reconcileTableStatus(
  db: DatabaseClient,
  restaurantId: string,
  tableId: string,
): Promise<void> {
  return reconcileTableStatuses(db, restaurantId, [tableId]);
}

/** Row-lock tables in a stable id order so concurrent multi-table edits cannot deadlock. */
export async function lockTables(
  db: DatabaseClient,
  restaurantId: string,
  tableIds: Iterable<string>,
): Promise<void> {
  for (const tableId of [...new Set(tableIds)].sort()) {
    await db.$queryRaw`SELECT id FROM restaurant_tables WHERE id = ${tableId}::uuid AND restaurant_id = ${restaurantId}::uuid FOR UPDATE`;
  }
}

/** Link tables to a primary (REST-117); the primary keeps the order, bill and QR session. */
export async function linkMergedTables(
  db: DatabaseClient,
  restaurantId: string,
  primaryTableId: string,
  tableIds: string[],
): Promise<void> {
  if (tableIds.length === 0) return;
  await db.restaurantTable.updateMany({
    where: { restaurantId, id: { in: tableIds } },
    data: { mergedIntoTableId: primaryTableId },
  });
}

/** Dissolve a primary's active group, returning the tables that were linked to it. */
export async function releaseMergedTables(
  db: DatabaseClient,
  restaurantId: string,
  primaryTableId: string,
): Promise<string[]> {
  const linked = await db.restaurantTable.findMany({
    where: { restaurantId, mergedIntoTableId: primaryTableId },
    select: { id: true },
  });
  if (linked.length === 0) return [];
  await db.restaurantTable.updateMany({
    where: { restaurantId, mergedIntoTableId: primaryTableId },
    data: { mergedIntoTableId: null },
  });
  return linked.map((table) => table.id);
}
