import type { QrGuestRound } from '@rms/api-contract';

export type RoundSnapshot = Pick<QrGuestRound, 'id' | 'status' | 'onMyWayAt'>;

export const ON_MY_WAY_TEXT = 'Your server is on the way to your table';
export const READY_TEXT = 'Your food is on its way';

/** The message for what changed since the last refresh; null on first load. Ready wins. */
export function roundNotice(
  previous: ReadonlyMap<string, RoundSnapshot> | null,
  rounds: readonly RoundSnapshot[],
): string | null {
  if (!previous) return null;
  if (rounds.some((r) => r.status === 'ready' && previous.get(r.id)?.status !== 'ready')) {
    return READY_TEXT;
  }
  if (rounds.some((r) => r.onMyWayAt && previous.get(r.id)?.onMyWayAt !== r.onMyWayAt)) {
    return ON_MY_WAY_TEXT;
  }
  return null;
}
