import type { RestaurantTable } from '@rms/api-contract';
import type { FloorBoardThresholds } from '@rms/shared';

export type { FloorBoardThresholds };

/** A table flagged for attention, with the reason that triggered it. */
export type AttentionLevel = 'long-seated' | 'cleaning-overdue' | 'arriving-late' | 'arriving-soon';

export function elapsedMinutes(iso: string, nowMs: number): number {
  return Math.max(0, (nowMs - new Date(iso).getTime()) / 60_000);
}

/** Signed minutes until `iso`; negative once it is in the past. */
export function minutesUntil(iso: string, nowMs: number): number {
  return (new Date(iso).getTime() - nowMs) / 60_000;
}

/**
 * Why a table needs attention, or `null` when it is on track. The thresholds are the restaurant's
 * floor board settings (REST-150); the tile, the popover callout and the attention rail all pass
 * the same ones, so they agree.
 * - OCCUPIED past the turn target, NEEDS_CLEANING past the cleaning target,
 * - RESERVED with the booked guest late: the booking time has passed and the table is held for the
 *   restaurant's late-arrival grace (REST-143; the server marks a no-show after that), or
 * - RESERVED with a guest arriving within the arriving-soon window.
 */
export function getTableAttention(
  table: RestaurantTable,
  nowMs: number,
  thresholds: FloorBoardThresholds,
): AttentionLevel | null {
  const code = table.currentStatus.code;

  if (code === 'OCCUPIED') {
    return elapsedMinutes(table.statusChangedAt, nowMs) >= thresholds.turnTargetMinutes
      ? 'long-seated'
      : null;
  }
  if (code === 'NEEDS_CLEANING') {
    return elapsedMinutes(table.statusChangedAt, nowMs) >= thresholds.cleaningTargetMinutes
      ? 'cleaning-overdue'
      : null;
  }
  if (code === 'RESERVED' && table.activeReservation) {
    if (table.activeReservation.status !== 'BOOKED') return null;
    const until = minutesUntil(table.activeReservation.reservationAt, nowMs);
    if (until < 0) return 'arriving-late';
    return until <= thresholds.arrivingSoonMinutes ? 'arriving-soon' : null;
  }
  return null;
}

/** Rank of each attention reason, most urgent first; food ready to serve outranks the rest. */
const URGENCY_RANK: Record<AttentionLevel | 'ready-to-serve', number> = {
  'ready-to-serve': 0,
  'cleaning-overdue': 1,
  'long-seated': 2,
  'arriving-late': 3,
  'arriving-soon': 4,
};

type UrgencyEntry = { table: RestaurantTable; level: AttentionLevel | 'ready-to-serve' };

/** When the wait started (or, for arriving guests, when they are due): earlier is more urgent. */
function urgencySince({ table, level }: UrgencyEntry): number {
  const iso =
    (level === 'arriving-soon' || level === 'arriving-late') && table.activeReservation
      ? table.activeReservation.reservationAt
      : table.statusChangedAt;
  return new Date(iso).getTime();
}

/** Sort comparator: most urgent reason first, then the longest wait (or soonest arrival). */
export function compareUrgency(a: UrgencyEntry, b: UrgencyEntry): number {
  return URGENCY_RANK[a.level] - URGENCY_RANK[b.level] || urgencySince(a) - urgencySince(b);
}

/** Whole minutes a booked guest is late, never negative. */
export function minutesLate(iso: string, nowMs: number): number {
  return Math.max(0, Math.floor(-minutesUntil(iso, nowMs)));
}
