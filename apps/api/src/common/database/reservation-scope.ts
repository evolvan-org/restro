import { Prisma } from '@rms/db';
import {
  DEFAULT_RESERVATION_GRACE_MINUTES,
  getLiveReservationFloor,
  getReservationHoldWindow,
} from '@rms/shared';

type DatabaseClient = Prisma.TransactionClient;

/**
 * REST-144: the one place that turns the reservation lifecycle rules in @rms/shared
 * (reservation-hold.ts) into Prisma filters. A reservation decision point (floor board, overlap
 * checks, table moves, captain assignment, deactivation, seating) uses one of these instead of a
 * bare `status: { in: ['BOOKED', 'SEATED'] }`, which also matches far-future and overdue bookings.
 * History and reporting queries are the only exceptions.
 *
 * The table sweep applies the same windows in SQL (table-lifecycle.ts, desiredTableStatuses).
 */

/** The restaurant's late-arrival grace in minutes, falling back to the default if it is gone. */
export async function findReservationGraceMinutes(
  db: DatabaseClient,
  restaurantId: string,
): Promise<number> {
  const restaurant = await db.restaurant.findUnique({
    where: { id: restaurantId },
    select: { reservationGraceMinutes: true },
  });
  return restaurant?.reservationGraceMinutes ?? DEFAULT_RESERVATION_GRACE_MINUTES;
}

/**
 * Reservations that are still in play at `now`: every SEATED party, and BOOKED reservations whose
 * late-arrival grace hasn't run out (future bookings included). Overdue BOOKED rows are left out
 * even before the sweep has marked them NO_SHOW, so they can't block a table.
 */
export function liveReservationWhere(
  now: Date,
  graceMinutes: number,
): Prisma.ReservationWhereInput {
  return {
    OR: [
      { status: 'SEATED' },
      { status: 'BOOKED', reservationAt: { gte: getLiveReservationFloor(now, graceMinutes) } },
    ],
  };
}

/**
 * Reservations a table represents at `now`: every SEATED party, and BOOKED reservations inside the
 * hold window (lead time before the booking, grace after it). selectTableReservation picks one.
 */
export function holdingReservationWhere(
  now: Date,
  graceMinutes: number,
): Prisma.ReservationWhereInput {
  const { from, to } = getReservationHoldWindow(now, graceMinutes);
  return {
    OR: [{ status: 'SEATED' }, { status: 'BOOKED', reservationAt: { gte: from, lte: to } }],
  };
}

/**
 * The BOOKED reservation holding a table at `now`, if any. Used by the QR guest check; the floor
 * sweep applies the same window in SQL.
 */
export async function findHoldingReservation(
  db: DatabaseClient,
  restaurantId: string,
  tableId: string,
  now = new Date(),
): Promise<{ id: string; createdByUserId: string; reservationAt: Date } | null> {
  const graceMinutes = await findReservationGraceMinutes(db, restaurantId);
  const { from, to } = getReservationHoldWindow(now, graceMinutes);
  return db.reservation.findFirst({
    where: { restaurantId, tableId, status: 'BOOKED', reservationAt: { gte: from, lte: to } },
    orderBy: [{ reservationAt: 'asc' }, { id: 'asc' }],
    select: { id: true, createdByUserId: true, reservationAt: true },
  });
}
