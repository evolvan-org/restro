import type { KotStatus } from '@rms/db';

/** The quantities of one ticket line (REST-182): served <= ready <= quantity - voided. */
export type ProgressItem = {
  quantity: number;
  voidedQuantity: number;
  readyQuantity: number;
  servedQuantity: number;
};

type StatusItem = ProgressItem & { status: KotStatus };

/** Units still to be made and served. */
export function activeQuantity(item: Pick<ProgressItem, 'quantity' | 'voidedQuantity'>): number {
  return item.quantity - item.voidedQuantity;
}

export function itemStatus(item: ProgressItem, started: boolean): KotStatus {
  const active = activeQuantity(item);
  if (item.servedQuantity >= active) return 'COMPLETED';
  if (item.readyQuantity >= active) return 'READY';
  return started ? 'PREPARING' : 'PENDING';
}

/** A line's status and "waiting since" time after its quantities changed (REST-182). */
export function settledLine(
  item: ProgressItem & { readyAt: Date | null },
  started: boolean,
  now: Date,
): { status: KotStatus; readyAt: Date | null } {
  return {
    status: itemStatus(item, started),
    readyAt: item.readyQuantity > item.servedQuantity ? (item.readyAt ?? now) : null,
  };
}

/** When the longest-waiting ready dish of a ticket became ready; null when nothing waits. */
export function earliestReadyAt(items: readonly { readyAt: Date | null }[]): Date | null {
  const times = items.flatMap(({ readyAt }) => (readyAt ? [readyAt.getTime()] : []));
  return times.length ? new Date(Math.min(...times)) : null;
}

/**
 * A ticket's status from its lines. Fully voided lines don't count towards ready or done, and a ticket
 * with nothing left is done. A started ticket never goes back to PENDING, even when the started dish
 * was voided: PENDING is what lets a whole order be voided (REST-115).
 */
export function rollUpStatus(items: readonly StatusItem[]): KotStatus {
  const statuses = items.filter((item) => activeQuantity(item) > 0).map((item) => item.status);
  if (statuses.every((status) => status === 'COMPLETED')) return 'COMPLETED';
  if (statuses.every((status) => status === 'READY' || status === 'COMPLETED')) return 'READY';
  return items.some((item) => item.status !== 'PENDING') ? 'PREPARING' : 'PENDING';
}

export function clampAfterVoid(
  item: ProgressItem,
): Pick<ProgressItem, 'readyQuantity' | 'servedQuantity'> {
  const readyQuantity = Math.max(0, Math.min(item.readyQuantity, activeQuantity(item)));
  return { readyQuantity, servedQuantity: Math.min(item.servedQuantity, readyQuantity) };
}

/**
 * The line after voiding units that had reached `stage`. A voided ready dish is no longer waiting at
 * the pass, so it leaves the ready count too; otherwise the slip would list a dish that isn't there.
 */
export function voidUnits(item: ProgressItem, quantity: number, stage: KotStatus): ProgressItem {
  const wasReady = stage === 'READY' || stage === 'COMPLETED';
  const next = {
    quantity: item.quantity,
    voidedQuantity: item.voidedQuantity + quantity,
    readyQuantity: item.readyQuantity - (wasReady ? quantity : 0),
    servedQuantity: item.servedQuantity - (stage === 'COMPLETED' ? quantity : 0),
  };
  return { ...next, ...clampAfterVoid(next) };
}

/** Active units of a line at each stage, earliest first; empty stages are left out. */
export function unitsByStage(item: StatusItem): { status: KotStatus; quantity: number }[] {
  const { readyQuantity, servedQuantity } = item;
  return [
    {
      status: item.status === 'PENDING' ? ('PENDING' as const) : ('PREPARING' as const),
      quantity: activeQuantity(item) - readyQuantity,
    },
    { status: 'READY' as const, quantity: readyQuantity - servedQuantity },
    { status: 'COMPLETED' as const, quantity: servedQuantity },
  ].filter(({ quantity }) => quantity > 0);
}

/** Groups on a ticket whose every active dish is ready or served. */
export function readyGroups(
  items: readonly (ProgressItem & { servingGroup: number })[],
): Set<number> {
  const active = items.filter((item) => activeQuantity(item) > 0);
  const unready = new Set(
    active
      .filter((item) => item.readyQuantity < activeQuantity(item))
      .map((item) => item.servingGroup),
  );
  return new Set(
    active.map((item) => item.servingGroup).filter((servingGroup) => !unready.has(servingGroup)),
  );
}

/** The lowest group waiting for the captain; `reminder` once everything started is served. */
export function nextServingGroup(
  items: readonly (Pick<ProgressItem, 'quantity' | 'voidedQuantity' | 'servedQuantity'> & {
    orderItemId: string;
    servingGroup: number;
    calledAt: Date | null;
  })[],
): { group: number; itemCount: number; reminder: boolean } | null {
  const unserved = items.filter((item) => item.servedQuantity < activeQuantity(item));
  const waiting = unserved.filter((item) => item.calledAt === null);
  if (waiting.length === 0) return null;
  const group = Math.min(...waiting.map((item) => item.servingGroup));
  const lines = waiting.filter((item) => item.servingGroup === group);
  return {
    group,
    itemCount: new Set(lines.map((item) => item.orderItemId)).size,
    reminder: waiting.length === unserved.length,
  };
}

const ORDINALS: Record<number, string> = { 1: '1st', 2: '2nd', 3: '3rd' };

export function groupOrdinal(group: number): string {
  return ORDINALS[group] ?? String(group);
}
