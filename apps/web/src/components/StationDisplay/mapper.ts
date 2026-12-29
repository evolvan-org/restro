import type { KotItem, KotQueueItem } from '@rms/api-contract';

import { activeUnits } from '@/lib/kot-items';
import { usedServingGroups } from '@/lib/serving-groups';

import type { StationConfig } from './config';

export type Urgency = 'ok' | 'warn' | 'late';

/**
 * When the station's current work began: the oldest start time among dishes that aren't ready.
 * Null when everything is ready or the rest waits for the captain (REST-182).
 */
export function workingSince(ticket: Pick<KotQueueItem, 'items'>): string | null {
  return ticket.items.reduce<string | null>((oldest, item) => {
    if (!item.calledAt || item.readyQuantity >= activeUnits(item)) return oldest;
    return !oldest || Date.parse(item.calledAt) < Date.parse(oldest) ? item.calledAt : oldest;
  }, null);
}

/** Dishes that are ready, or wait for the captain, never make a ticket late. */
export function urgencyOf(
  ticket: Pick<KotQueueItem, 'items' | 'preparation'>,
  station: Pick<StationConfig, 'warnMin' | 'lateMin'>,
  now: number,
): Urgency {
  const since = workingSince(ticket);
  if (!since) return 'ok';
  const elapsed = now - Date.parse(since);
  if (ticket.preparation?.targetSeconds != null) {
    return elapsed >= ticket.preparation.targetSeconds * 1000 ? 'late' : 'ok';
  }
  const minutes = elapsed / 60_000;
  if (minutes >= station.lateMin) return 'late';
  if (minutes >= station.warnMin) return 'warn';
  return 'ok';
}

export type TicketGroup = {
  group: number;
  items: KotItem[];
  /** Started by the captain, not yet by the station. */
  fresh: KotItem[];
  /** Started by the station and not fully ready. */
  cooking: KotItem[];
  /** Not started by the captain. */
  waiting: boolean;
  /** Every dish left on the ticket has been served. */
  served: boolean;
};

/** A ticket's dishes by serving group, in serving order. */
export function ticketGroups(items: readonly KotItem[]): TicketGroup[] {
  return usedServingGroups(items).map((group) => {
    const dishes = items.filter(({ servingGroup }) => servingGroup === group);
    const active = dishes.filter((item) => activeUnits(item) > 0);
    return {
      group,
      items: dishes,
      fresh: active.filter((item) => item.calledAt && item.status === 'PENDING'),
      cooking: active.filter(
        (item) => item.status !== 'PENDING' && item.readyQuantity < activeUnits(item),
      ),
      waiting: active.some((item) => !item.calledAt),
      served: active.length > 0 && active.every((item) => item.servedQuantity >= activeUnits(item)),
    };
  });
}

export function sortOldestFirst(tickets: KotQueueItem[]): KotQueueItem[] {
  return [...tickets].sort(
    (left, right) =>
      Number(Boolean(right.preparation?.isPriority)) -
        Number(Boolean(left.preparation?.isPriority)) ||
      Date.parse(left.createdAt) - Date.parse(right.createdAt) ||
      left.id.localeCompare(right.id),
  );
}

export function formatElapsed(since: string, now: number): string {
  const seconds = Math.max(0, Math.floor((now - Date.parse(since)) / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

export function formatClock(value: number | string, withSeconds = false): string {
  return new Date(value).toLocaleTimeString([], {
    hour: 'numeric',
    minute: '2-digit',
    ...(withSeconds ? { second: '2-digit' } : {}),
  });
}
