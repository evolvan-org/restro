import {
  type CaptainOrderSummary,
  type Kot,
  KOT_PRINT_ATTEMPT_TIMEOUT_MS,
  KOT_PRINT_QUEUE_TIMEOUT_MS,
  type KotQueueItem,
  type Order,
  type OrderListItem,
  orderSelectionSnapshotSchema,
  type PreparationState,
} from '@rms/api-contract';
import { Prisma } from '@rms/db';

import type {
  CaptainOrderRecord,
  KotQueueRecord,
  KotRecord,
  OrderListRecord,
  OrderRecord,
} from './orders.repository';

/** A table reference with the numbers of tables merged into it while the group is live. */
export function toTableRef<T extends { mergedTables: { tableNumber: string }[] }>(
  table: T,
): Omit<T, 'mergedTables'> & { mergedTableNumbers: string[] } {
  const { mergedTables, ...rest } = table;
  return { ...rest, mergedTableNumbers: mergedTables.map((merged) => merged.tableNumber) };
}

/** "Chicken Tikka (Half)" for a portion; the plain name otherwise. */
export function lineName(name: string, variantName: string | null | undefined): string {
  return variantName ? `${name} (${variantName})` : name;
}

export function toOrder(record: OrderRecord): Order {
  const { kots, reservation, qrSessions, restaurant, bill, ...order } = record;
  const openBill = bill && bill.status !== 'CANCELLED' ? bill : null;
  const qrSession = qrSessions?.[0] ?? null;
  return {
    ...order,
    table: toTableRef(order.table),
    reservation: reservation
      ? {
          id: reservation.id,
          partySize: reservation.partySize,
          status: reservation.status,
          reservationAt: reservation.reservationAt.toISOString(),
          guest: reservation.guest,
        }
      : null,
    qrSession: qrSession
      ? {
          id: qrSession.id,
          startedAt: qrSession.createdAt.toISOString(),
          guestCount: qrSession.guests.length,
          guests: qrSession.guests.map((guest) => ({
            id: guest.id,
            displayName: guest.displayName,
            phoneNumber: guest.guest.phoneNumber,
          })),
        }
      : null,
    billing: {
      gstRate: (openBill?.gstRate ?? restaurant.defaultGstRate).toFixed(2),
      discountAmount: (openBill?.discountAmount ?? 0).toFixed(2),
    },
    readyToServe: kots.length > 0 && kots.every((ticket) => ticket.status === 'COMPLETED'),
    total: orderTotal(record.items),
    openedAt: record.openedAt.toISOString(),
    completedAt: record.completedAt?.toISOString() ?? null,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
    items: record.items.map(
      ({
        menuItem,
        kotItems,
        nameSnapshot,
        itemTypeSnapshot,
        selectionSnapshot,
        voids,
        ...item
      }) => ({
        ...item,
        kitchenWaste: voids.map((entry) => ({ voidId: entry.id, quantity: entry.quantity })),
        sentQuantity: sentQuantity(kotItems, item.sentQuantity),
        kitchen: kitchenStages(kotItems, selectionSnapshot),
        stockUsageIssues: [
          ...new Set(
            kotItems.flatMap(({ stockUsageIssue }) => (stockUsageIssue ? [stockUsageIssue] : [])),
          ),
        ],
        name: nameSnapshot ?? lineName(menuItem.name, item.variantName),
        itemType: itemTypeSnapshot ?? menuItem.itemType,
        selections:
          selectionSnapshot == null ? null : orderSelectionSnapshotSchema.parse(selectionSnapshot),
        unitPrice: item.unitPrice.toFixed(2),
        lineTotal: orderItemTotal(item).toFixed(2),
        createdAt: item.createdAt.toISOString(),
        updatedAt: item.updatedAt.toISOString(),
      }),
    ),
  };
}

/** "Guest changed mind", or "Other · spilt on the way" when text was typed. */
export function voidReasonText(reason: { reasonName: string; note: string | null }): string {
  return reason.note ? `${reason.reasonName} · ${reason.note}` : reason.reasonName;
}

export function toKot(record: KotRecord): Kot {
  return {
    id: record.id,
    orderId: record.orderId,
    kotNumber: record.kotNumber,
    destination: record.destination,
    status: record.status,
    preparation: toPreparation(record),
    printStatus: ticketPrintStatus(record),
    createdAt: record.createdAt.toISOString(),
    items: record.items.map(
      ({
        orderItem,
        componentMenuItemId,
        nameSnapshot,
        instructionsSnapshot,
        voids,
        coveredBy,
        ...item
      }) => ({
        ...item,
        voidReason: voids[0] ? voidReasonText(voids[0]) : null,
        coveredBy: coveredBy.map((entry) => ({
          tableNumber: entry.order.table.tableNumber,
          quantity: entry.quantity,
        })),
        menuItemId: componentMenuItemId ?? orderItem.menuItemId,
        name: nameSnapshot ?? lineName(orderItem.menuItem.name, orderItem.variantName),
        specialInstructions: instructionsSnapshot ?? orderItem.specialInstructions,
      }),
    ),
  };
}

function ticketPrintStatus(record: KotRecord): Kot['printStatus'] {
  const status = record.printStatus ?? null;
  const now = Date.now();
  if (status === 'QUEUED' && record.createdAt.getTime() <= now - KOT_PRINT_QUEUE_TIMEOUT_MS)
    return 'UNCONFIRMED';
  if (
    status === 'PRINTING' &&
    (record.printAttemptAt?.getTime() ?? 0) <= now - KOT_PRINT_ATTEMPT_TIMEOUT_MS
  )
    return 'UNCONFIRMED';
  return status;
}

export function toPreparation(record: {
  controlVersion: number;
  acceptedAt: Date | null;
  heldAt: Date | null;
  holdReason: string | null;
  isPriority: boolean;
  targetSeconds: number | null;
}): PreparationState {
  return {
    version: record.controlVersion,
    acceptedAt: record.acceptedAt?.toISOString() ?? null,
    heldAt: record.heldAt?.toISOString() ?? null,
    holdReason: record.holdReason,
    isPriority: record.isPriority,
    targetSeconds: record.targetSeconds,
  };
}

export function toKotQueueItem(record: KotQueueRecord): KotQueueItem {
  const { order, source, guestNotifiedAt, approvedByUser } = record;
  return {
    ...toKot(record),
    table: toTableRef(order.table),
    qr:
      source === 'QR'
        ? {
            approvedBy: firstName(approvedByUser?.name ?? ''),
            guestNotifiedAt: guestNotifiedAt?.toISOString() ?? null,
          }
        : null,
  };
}

/** Staff are shown to guests and on tickets by first name only ("Arjun"). */
export function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] ?? name;
}

const STAGES = ['PENDING', 'PREPARING', 'READY', 'COMPLETED'] as const;

/**
 * Active sent units of a line per kitchen stage. A combo is counted through its first component
 * (all components are voided in step), divided by that component's per-unit quantity.
 */
export function kitchenStages(
  kotItems: OrderRecord['items'][number]['kotItems'],
  selectionSnapshot: Prisma.JsonValue,
): Order['items'][number]['kitchen'] {
  const selection =
    selectionSnapshot == null ? null : orderSelectionSnapshotSchema.safeParse(selectionSnapshot);
  const components = selection?.success ? selection.data.components : [];
  const key = components[0]?.menuItemId ?? null;
  const perUnit = components[0]?.quantity ?? 1;
  const totals = new Map<string, number>();
  for (const item of kotItems) {
    if (key && item.componentMenuItemId !== key) continue;
    const units = Math.floor((item.quantity - item.voidedQuantity) / perUnit);
    if (units > 0) totals.set(item.status, (totals.get(item.status) ?? 0) + units);
  }
  return STAGES.flatMap((status) => {
    const quantity = totals.get(status);
    return quantity ? [{ status, quantity }] : [];
  });
}

export function sentQuantity(kotItems: { quantity: number }[], recorded?: number | null): number {
  return recorded ?? kotItems.reduce((total, kotItem) => total + kotItem.quantity, 0);
}

/** Use persisted snapshots and decimal arithmetic; cancelled lines remain visible as history. */
export function orderTotal(items: OrderRecord['items']): string {
  return items
    .reduce(
      (total, item) => (item.status === 'ACTIVE' ? total.plus(orderItemTotal(item)) : total),
      new Prisma.Decimal(0),
    )
    .toFixed(2);
}

/**
 * Units still being charged for: ordered minus voided after sending (REST-115), plus voided units
 * the guest still pays for (REST-151).
 */
export function activeQuantity(item: {
  quantity: number;
  voidedQuantity?: number;
  chargedVoidQuantity?: number;
}): number {
  return item.quantity - (item.voidedQuantity ?? 0) + (item.chargedVoidQuantity ?? 0);
}

export function orderItemTotal(
  item: Pick<OrderRecord['items'][number], 'quantity' | 'unitPrice'> & {
    voidedQuantity?: number;
    chargedVoidQuantity?: number;
  },
): Prisma.Decimal {
  return item.unitPrice.mul(activeQuantity(item));
}

function formatGuestNames(names: readonly string[]): string {
  if (names.length === 0) return '';
  if (names.length <= 2) return names.join(', ');
  return `${names[0]}, ${names[1]} +${names.length - 2}`;
}

function summarizeOrderGuest(
  record: Pick<CaptainOrderRecord, 'reservation' | 'qrSessions'>,
): CaptainOrderSummary['guest'] {
  const qrGuests = record.qrSessions?.[0]?.guests ?? [];
  if (record.reservation) {
    return {
      name: record.reservation.guest.guestName,
      phoneNumber: record.reservation.guest.phoneNumber,
      partySize: record.reservation.partySize,
      isQr: qrGuests.length > 0,
    };
  }
  if (qrGuests.length > 0) {
    return {
      name: formatGuestNames(qrGuests.map((guest) => guest.displayName)),
      phoneNumber: qrGuests[0]!.guest.phoneNumber,
      partySize: qrGuests.length,
      isQr: true,
    };
  }
  return null;
}

/** A compact order card for the captain dashboard; a paid bill's total wins over the line sum. */
export function toCaptainOrderSummary(record: CaptainOrderRecord): CaptainOrderSummary {
  const active = record.items.filter((item) => item.status === 'ACTIVE');
  const kotCounts = { pending: 0, preparing: 0, ready: 0, completed: 0 };
  for (const kot of record.kots) {
    if (kot.status === 'PENDING') kotCounts.pending += 1;
    else if (kot.status === 'PREPARING') kotCounts.preparing += 1;
    else if (kot.status === 'READY') kotCounts.ready += 1;
    else kotCounts.completed += 1;
  }
  const lineTotal = active
    .reduce((total, item) => total.plus(orderItemTotal(item)), new Prisma.Decimal(0))
    .toFixed(2);
  const paidTotal = record.bill?.status === 'PAID' ? record.bill.totalAmount.toFixed(2) : null;

  return {
    id: record.id,
    table: toTableRef(record.table),
    status: record.status,
    guest: summarizeOrderGuest(record),
    bill: record.bill ? { billNumber: record.bill.billNumber, status: record.bill.status } : null,
    itemCount: active.reduce((count, item) => count + activeQuantity(item), 0),
    itemNames: [
      ...new Set(
        active.map((item) => item.nameSnapshot ?? lineName(item.menuItem.name, item.variantName)),
      ),
    ],
    kotCounts,
    openedAt: record.openedAt.toISOString(),
    completedAt: record.completedAt?.toISOString() ?? null,
    total: paidTotal ?? lineTotal,
  };
}

/** Orders page row: the captain summary plus the table's current captain. */
export function toOrderListItem(record: OrderListRecord): OrderListItem {
  const { captain, ...table } = record.table;
  return { ...toCaptainOrderSummary({ ...record, table }), captain };
}
