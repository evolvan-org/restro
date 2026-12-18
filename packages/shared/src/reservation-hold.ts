import { RESERVATION_DURATION_MINUTES } from './reservation-overlap';

/**
 * When a BOOKED reservation holds its table (REST-143). The single definition used by the floor
 * sweep, the per-table reconcile and the QR guest check, so they can't drift apart.
 *
 * - From RESERVATION_HOLD_LEAD_MINUTES before the booking time the table shows Reserved.
 * - It stays Reserved for the restaurant's grace period after the booking time, so a guest who is a
 *   few minutes late doesn't lose the table to a walk-in.
 * - Once the grace period has passed the booking is overdue: the sweep marks it NO_SHOW and frees
 *   the table.
 */
export const RESERVATION_HOLD_LEAD_MINUTES = RESERVATION_DURATION_MINUTES;
export const DEFAULT_RESERVATION_GRACE_MINUTES = 15;
export const MIN_RESERVATION_GRACE_MINUTES = 0;
export const MAX_RESERVATION_GRACE_MINUTES = 60;

const MINUTE_MS = 60_000;

/** A stored grace value made safe to compute with: whole minutes clamped to the allowed range. */
export function normalizeGraceMinutes(graceMinutes: number): number {
  if (!Number.isFinite(graceMinutes)) return DEFAULT_RESERVATION_GRACE_MINUTES;
  return Math.min(
    MAX_RESERVATION_GRACE_MINUTES,
    Math.max(MIN_RESERVATION_GRACE_MINUTES, Math.trunc(graceMinutes)),
  );
}

/**
 * Inclusive bounds for the booking times that hold a table at `now`: a booking at `reservationAt`
 * holds it while `from <= reservationAt <= to`.
 */
export function getReservationHoldWindow(
  now: Date,
  graceMinutes: number,
): { from: Date; to: Date } {
  return {
    from: new Date(now.getTime() - normalizeGraceMinutes(graceMinutes) * MINUTE_MS),
    to: new Date(now.getTime() + RESERVATION_HOLD_LEAD_MINUTES * MINUTE_MS),
  };
}

/** True while a BOOKED reservation at `reservationAt` holds its table at `now`. */
export function isReservationHolding(
  reservationAt: Date,
  now: Date,
  graceMinutes: number,
): boolean {
  const { from, to } = getReservationHoldWindow(now, graceMinutes);
  const at = reservationAt.getTime();
  return at >= from.getTime() && at <= to.getTime();
}

/** True once the grace period after `reservationAt` has passed: the guest is a no-show. */
export function isReservationOverdue(
  reservationAt: Date,
  now: Date,
  graceMinutes: number,
): boolean {
  return reservationAt.getTime() < getReservationHoldWindow(now, graceMinutes).from.getTime();
}

/**
 * REST-144: the lower bound for BOOKED rows that are still live at `now`. A BOOKED reservation
 * before this moment is overdue: it no longer holds its table, blocks other bookings or appears on
 * the floor, even before the sweep has persisted it as NO_SHOW.
 */
export function getLiveReservationFloor(now: Date, graceMinutes: number): Date {
  return getReservationHoldWindow(now, graceMinutes).from;
}

/** REST-144: when a BOOKED reservation at `reservationAt` stops holding its table (a no-show). */
export function getReservationHoldEnd(reservationAt: Date, graceMinutes: number): Date {
  return new Date(reservationAt.getTime() + normalizeGraceMinutes(graceMinutes) * MINUTE_MS);
}

/** The fields selectTableReservation needs; callers keep their own row type. */
export type TableReservationCandidate = {
  status: string;
  reservationAt: Date;
  id: string;
};

/**
 * REST-144: the reservation a table represents at `now`, the single rule behind the floor board's
 * `activeReservation`. The status sweep decides the table's status from the same windows, so:
 * - OCCUPIED: the SEATED party (the most recent booking time if data ever holds more than one).
 *   An upcoming booking is never shown as the guest at an occupied table.
 * - RESERVED: the earliest BOOKED reservation currently holding the table (isReservationHolding).
 * - Any other status (Available, Cleaning, a manual status): none. A booking further away than the
 *   hold lead, or past its grace, never shows, so a free table can't display another guest.
 */
export function selectTableReservation<T extends TableReservationCandidate>(
  reservations: readonly T[],
  tableStatusCode: string,
  now: Date,
  graceMinutes: number,
): T | null {
  const byTime = (a: T, b: T): number =>
    a.reservationAt.getTime() - b.reservationAt.getTime() || a.id.localeCompare(b.id);

  if (tableStatusCode === 'OCCUPIED') {
    const seated = reservations.filter((reservation) => reservation.status === 'SEATED');
    return [...seated].sort(byTime)[seated.length - 1] ?? null;
  }
  if (tableStatusCode === 'RESERVED') {
    const holding = reservations
      .filter(
        (reservation) =>
          reservation.status === 'BOOKED' &&
          isReservationHolding(reservation.reservationAt, now, graceMinutes),
      )
      .sort(byTime);
    return holding[0] ?? null;
  }
  return null;
}
