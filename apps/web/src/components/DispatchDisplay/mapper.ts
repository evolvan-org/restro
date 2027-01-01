import type { DispatchItem, DispatchOrder, KotDestination } from '@rms/api-contract';

import { servingGroupName, usedServingGroups } from '@/lib/serving-groups';

import type { Urgency } from '../StationDisplay/mapper';

/** Minutes a ready order may wait before its slip turns yellow, then pink. */
export const DISPATCH_WARN_MIN = 3;
export const DISPATCH_LATE_MIN = 6;

export function slipUrgency(readySince: string, now: number): Urgency {
  const minutes = (now - Date.parse(readySince)) / 60_000;
  if (minutes >= DISPATCH_LATE_MIN) return 'late';
  if (minutes >= DISPATCH_WARN_MIN) return 'warn';
  return 'ok';
}

/** Rows whose table is in one of the picked sections; picking none shows every section. */
export function filterBySections<T extends Pick<DispatchOrder, 'table'>>(
  rows: readonly T[],
  selectedIds: readonly string[],
): T[] {
  if (selectedIds.length === 0) return [...rows];
  return rows.filter(({ table }) => selectedIds.includes(table.section.id));
}

/** The slip's dishes by station, kitchen first; a station with nothing on the slip is left out. */
export function slipGroups(
  order: Pick<DispatchOrder, 'tickets'>,
): { destination: KotDestination; items: DispatchItem[] }[] {
  return (['KITCHEN', 'BAR'] as const).flatMap((destination) => {
    const items = order.tickets
      .filter((ticket) => ticket.destination === destination)
      .flatMap((ticket) => ticket.items);
    return items.length > 0 ? [{ destination, items }] : [];
  });
}

/** The serving groups on the slip: "1st", or "1st+2nd" when dishes of both are ready. */
export function slipServingGroups(order: Pick<DispatchOrder, 'tickets'>): string {
  return usedServingGroups(order.tickets.flatMap(({ items }) => items))
    .map(servingGroupName)
    .join('+');
}

/** "3 more dishes still cooking", or null when nothing else has been started. */
export function stillCookingText(cookingCount: number): string | null {
  if (cookingCount === 0) return null;
  return `${cookingCount} more ${cookingCount === 1 ? 'dish' : 'dishes'} still cooking`;
}

/** Table number, section line, button and paper edges. */
const FIXED_LINES = 7;
/** A longer dish name wraps onto a second line at the usual slip width. */
const CHARS_PER_LINE = 20;

/** Rough slip height in text lines, enough to balance the columns. */
export function slipHeight(order: Pick<DispatchOrder, 'tickets'>): number {
  const groups = slipGroups(order);
  const lines = (text: string): number => Math.max(1, Math.ceil(text.length / CHARS_PER_LINE));
  return groups.reduce(
    (total, { items }) =>
      total +
      1 +
      items.reduce((sum, item) => {
        const note = item.specialInstructions ? lines(item.specialInstructions) : 0;
        return sum + lines(item.name) + note + (item.coveredBy ?? []).length * 2;
      }, 0),
    FIXED_LINES,
  );
}

/**
 * Which column each order's slip hangs in. A slip on the board never changes column: sending can't
 * be undone, so slips must not jump sideways just as someone taps. New slips go to the shortest.
 */
export function assignColumns(
  previous: ReadonlyMap<string, number>,
  orders: readonly Pick<DispatchOrder, 'orderId' | 'tickets'>[],
  columnCount: number,
): Map<string, number> {
  const heights = Array.from({ length: Math.max(1, columnCount) }, () => 0);
  const assigned = new Map<string, number>();
  const place = (order: Pick<DispatchOrder, 'orderId' | 'tickets'>, column: number): void => {
    assigned.set(order.orderId, column);
    heights[column] = (heights[column] ?? 0) + slipHeight(order);
  };
  const isKnown = (column: number | undefined): column is number =>
    column !== undefined && column < heights.length;

  for (const order of orders) {
    const column = previous.get(order.orderId);
    if (isKnown(column)) place(order, column);
  }
  for (const order of orders) {
    if (!assigned.has(order.orderId)) place(order, heights.indexOf(Math.min(...heights)));
  }
  return assigned;
}
