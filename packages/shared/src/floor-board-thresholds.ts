import { RESERVATION_HOLD_LEAD_MINUTES } from './reservation-hold';

/**
 * REST-150: per-restaurant timings behind the floor board's attention flags. They only drive visual
 * flags (tile highlight, popover callout, attention rail); no status changes on a timer.
 */

/** An OCCUPIED table is flagged "long-seated" once seated this long. */
export const DEFAULT_TURN_TARGET_MINUTES = 90;
export const MIN_TURN_TARGET_MINUTES = 15;
export const MAX_TURN_TARGET_MINUTES = 480;

/** A NEEDS_CLEANING table is flagged "cleaning overdue" once waiting this long. */
export const DEFAULT_CLEANING_TARGET_MINUTES = 10;
export const MIN_CLEANING_TARGET_MINUTES = 1;
export const MAX_CLEANING_TARGET_MINUTES = 120;

/**
 * A RESERVED table is flagged when the booked guest is due within this window. A table only shows
 * Reserved from RESERVATION_HOLD_LEAD_MINUTES before the booking, so a longer window would never
 * apply.
 */
export const DEFAULT_ARRIVING_SOON_MINUTES = 15;
export const MIN_ARRIVING_SOON_MINUTES = 1;
export const MAX_ARRIVING_SOON_MINUTES = RESERVATION_HOLD_LEAD_MINUTES;

export type FloorBoardThresholds = {
  turnTargetMinutes: number;
  cleaningTargetMinutes: number;
  arrivingSoonMinutes: number;
};

export const DEFAULT_FLOOR_BOARD_THRESHOLDS: Readonly<FloorBoardThresholds> = Object.freeze({
  turnTargetMinutes: DEFAULT_TURN_TARGET_MINUTES,
  cleaningTargetMinutes: DEFAULT_CLEANING_TARGET_MINUTES,
  arrivingSoonMinutes: DEFAULT_ARRIVING_SOON_MINUTES,
});
