import { Prisma } from '@rms/db';
import { RESERVATION_DURATION_MINUTES } from '@rms/shared';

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

export async function reconcileRestaurantTableStatuses(
  db: DatabaseClient,
  restaurantId: string,
): Promise<void> {
  // Fail explicitly, as the single-table setter does, rather than silently skipping
  // transitions when a required lifecycle status is unavailable.
  const statuses = await db.tableStatus.findMany({
    where: {
      restaurantId,
      isActive: true,
      code: { in: ['AVAILABLE', 'RESERVED', 'OCCUPIED', 'NEEDS_CLEANING'] },
    },
    select: { code: true },
  });
  for (const code of ['AVAILABLE', 'RESERVED', 'OCCUPIED', 'NEEDS_CLEANING']) {
    if (!statuses.some((status) => status.code === code)) {
      throw new Error(`Active table status ${code} is not configured`);
    }
  }
  // A matching audit timestamp identifies the current status as a manual override.
  await db.$executeRaw`
    WITH desired AS (
      SELECT rt.id, rt.current_status_id, rt.status_changed_at, booking.created_by_user_id,
        CASE
          WHEN current_status.code = 'NEEDS_CLEANING' THEN 'NEEDS_CLEANING'
          WHEN EXISTS (
            SELECT 1 FROM orders o
            WHERE o.table_id = rt.id AND o.restaurant_id = ${restaurantId}::uuid
              AND o.status IN ('OPEN', 'SUBMITTED')
          ) OR EXISTS (
            SELECT 1 FROM reservations r
            WHERE r.table_id = rt.id AND r.restaurant_id = ${restaurantId}::uuid
              AND r.status = 'SEATED'
          ) THEN 'OCCUPIED'
          WHEN booking.created_by_user_id IS NOT NULL THEN 'RESERVED'
          WHEN current_status.code IN ('RESERVED', 'OCCUPIED') THEN 'AVAILABLE'
          ELSE current_status.code
        END AS status_code
      FROM restaurant_tables rt
      JOIN table_statuses current_status ON current_status.id = rt.current_status_id
      LEFT JOIN LATERAL (
        SELECT r.created_by_user_id FROM reservations r
        WHERE r.table_id = rt.id AND r.restaurant_id = rt.restaurant_id
          AND r.status = 'BOOKED'
          AND r.reservation_at BETWEEN NOW() AND NOW() + (${RESERVATION_DURATION_MINUTES} * INTERVAL '1 minute')
        ORDER BY r.reservation_at, r.id
        LIMIT 1
      ) booking ON true
      WHERE rt.restaurant_id = ${restaurantId}::uuid AND rt.is_active = true
        AND NOT EXISTS (
          SELECT 1 FROM table_status_audit_logs audit
          WHERE audit.restaurant_id = rt.restaurant_id
            AND audit.table_id = rt.id
            AND audit.is_manual = true
            AND audit.to_status_id = rt.current_status_id
            AND audit.created_at = rt.status_changed_at
        )
    ), changed AS (
      UPDATE restaurant_tables rt
      SET current_status_id = target.id, status_changed_at = NOW(), updated_at = NOW()
      FROM desired
      JOIN table_statuses target
        ON target.restaurant_id = ${restaurantId}::uuid
        AND target.code = desired.status_code
        AND target.is_active = true
      WHERE rt.id = desired.id
        AND rt.current_status_id = desired.current_status_id
        AND rt.status_changed_at = desired.status_changed_at
        AND rt.current_status_id <> target.id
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

export async function reconcileTableStatus(
  db: DatabaseClient,
  restaurantId: string,
  tableId: string,
): Promise<void> {
  const table = await db.restaurantTable.findFirst({
    where: { id: tableId, restaurantId },
    select: { currentStatus: { select: { code: true } } },
  });
  if (!table || table.currentStatus.code === 'NEEDS_CLEANING') return;

  const now = new Date();
  const reservationWindowEnd = new Date(now.getTime() + RESERVATION_DURATION_MINUTES * 60_000);
  const [activeOrder, seatedReservation, protectedReservation] = await Promise.all([
    db.order.findFirst({
      where: { restaurantId, tableId, status: { in: ['OPEN', 'SUBMITTED'] } },
      select: { id: true },
    }),
    db.reservation.findFirst({
      where: { restaurantId, tableId, status: 'SEATED' },
      select: { id: true },
    }),
    db.reservation.findFirst({
      where: {
        restaurantId,
        tableId,
        status: 'BOOKED',
        reservationAt: { gte: now, lte: reservationWindowEnd },
      },
      orderBy: [{ reservationAt: 'asc' }, { id: 'asc' }],
      select: { createdByUserId: true },
    }),
  ]);

  const status =
    activeOrder || seatedReservation ? 'OCCUPIED' : protectedReservation ? 'RESERVED' : 'AVAILABLE';
  await setTableLifecycleStatus(
    db,
    restaurantId,
    tableId,
    status,
    status === 'RESERVED' ? protectedReservation?.createdByUserId : undefined,
  );
}
