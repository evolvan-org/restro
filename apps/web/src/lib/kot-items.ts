import type { KotItem, KotQueueItem, KotStatus, UpdateKotItemsRequest } from '@rms/api-contract';

/** Units of a ticket line that weren't voided. */
export function activeUnits(item: Pick<KotItem, 'quantity' | 'voidedQuantity'>): number {
  return item.quantity - (item.voidedQuantity ?? 0);
}

/** Units still at the station: not voided and not sent to the table (REST-182). */
export function unsentUnits(
  item: Pick<KotItem, 'quantity' | 'voidedQuantity' | 'servedQuantity'>,
): number {
  return activeUnits(item) - item.servedQuantity;
}

function itemStatus(item: KotItem): KotStatus {
  if (item.status === 'PENDING') return 'PENDING';
  const active = activeUnits(item);
  if (item.servedQuantity >= active) return 'COMPLETED';
  return item.readyQuantity >= active ? 'READY' : 'PREPARING';
}

function ticketStatus(items: readonly KotItem[]): KotStatus {
  const statuses = items.filter((item) => activeUnits(item) > 0).map(({ status }) => status);
  if (statuses.every((status) => status === 'COMPLETED')) return 'COMPLETED';
  if (statuses.every((status) => status === 'COMPLETED' || status === 'READY')) return 'READY';
  // A voided dish that was started still counts: a started ticket never goes back to PENDING.
  return items.every(({ status }) => status === 'PENDING') ? 'PENDING' : 'PREPARING';
}

/** What a ticket looks like once the API accepts `input`, so a tap shows at once (REST-182). */
export function withItemChanges(ticket: KotQueueItem, input: UpdateKotItemsRequest): KotQueueItem {
  const items = ticket.items.map((item): KotItem => {
    let next = item;
    if (input.action === 'START') {
      if (input.itemIds.includes(item.id)) next = { ...item, status: 'PREPARING' };
    } else if (input.action === 'READY') {
      const change = input.items.find(({ id }) => id === item.id);
      if (change) next = { ...item, readyQuantity: change.readyQuantity };
    } else {
      const change = input.items.find(({ id }) => id === item.id);
      if (change) next = { ...item, servedQuantity: item.servedQuantity + change.quantity };
    }
    return next === item ? item : { ...next, status: itemStatus(next) };
  });
  return { ...ticket, items, status: ticketStatus(items) };
}
