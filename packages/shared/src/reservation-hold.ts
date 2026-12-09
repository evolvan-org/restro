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
