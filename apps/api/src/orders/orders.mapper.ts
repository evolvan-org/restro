import {
  type CaptainOrderSummary,
  type DispatchBoardResponse,
  type DispatchItem,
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

import { activeQuantity as activeUnits, nextServingGroup, unitsByStage } from './kot-progress';
import type {
  CaptainOrderRecord,
  DispatchBoardRecord,
  DispatchTicketRecord,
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
  const { kots, reservation, qrSessions, restaurant, bills, ...order } = record;
  const bill = bills[0];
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
          reservationId: qrSession.reservationId,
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
      vatRate: (openBill?.vatRate ?? restaurant.liquorVatRate).toFixed(2),
      serviceChargeRate: (openBill
        ? openBill.serviceChargeRemoved
          ? new Prisma.Decimal(0)
          : openBill.serviceChargeRate
        : restaurant.serviceChargeEnabled
          ? restaurant.serviceChargePercent
          : new Prisma.Decimal(0)
      ).toFixed(2),
      discountAmount: (openBill?.discountAmount ?? 0).toFixed(2),
    },
    readyToServe: kots.length > 0 && kots.every((ticket) => ticket.status === 'COMPLETED'),
    kitchenStarted: kots.some((ticket) => ticket.status !== 'PENDING'),
    nextServingGroup: nextServingGroup(
      record.items.flatMap(({ id, kotItems }) =>
        kotItems.map((kotItem) => ({ ...kotItem, orderItemId: id })),
      ),
    ),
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
        taxClassSnapshot,
        selectionSnapshot,
        voids,
        ...item
      }) => ({
        ...item,
        taxClass: taxClassSnapshot ?? menuItem.category.taxClass,
        menuServingGroup: menuItem.category.servingGroup,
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
        calledAt,
        readyAt: _readyAt,
        ...item
      }) => ({
        ...item,
        calledAt: calledAt?.toISOString() ?? null,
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

/** Units ready and not yet sent to the table. */
function readyUnits(item: DispatchTicketRecord['items'][number]): number {
  return item.readyQuantity - item.servedQuantity;
}

/** Started by the captain and not fully ready. A group still waiting isn't cooking (REST-182). */
function isCooking(item: DispatchTicketRecord['items'][number]): boolean {
  return item.calledAt !== null && item.readyQuantity < activeUnits(item);
}

function toDispatchItems(ticket: DispatchTicketRecord): DispatchItem[] {
  const names = new Map(toKot(ticket).items.map((item) => [item.id, item]));
  return ticket.items.flatMap((record) => {
    const item = names.get(record.id);
    const quantity = readyUnits(record);
    if (!item || quantity <= 0) return [];
    return [
      {
        kotItemId: item.id,
        name: item.name,
        quantity,
        totalQuantity: activeUnits(record),
        servingGroup: item.servingGroup,
        specialInstructions: item.specialInstructions,
        coveredBy: item.coveredBy,
      },
    ];
  });
}

/** REST-180: what is ready and not yet sent, as one slip per order, longest wait first. */
export function toDispatchBoard(record: DispatchBoardRecord): DispatchBoardResponse {
  const orders = new Map<string, DispatchTicketRecord[]>();
  const cooking: DispatchBoardResponse['cooking'] = [];
  const oldestFirst = [...record.tickets].sort(
    (a, b) => a.createdAt.getTime() - b.createdAt.getTime(),
  );
  for (const ticket of oldestFirst) {
    orders.set(ticket.orderId, [...(orders.get(ticket.orderId) ?? []), ticket]);
    const calledTimes = ticket.items
      .filter(isCooking)
      .flatMap(({ calledAt }) => (calledAt ? [calledAt.getTime()] : []));
    if (calledTimes.length === 0) continue;
    cooking.push({
      kotId: ticket.id,
      orderId: ticket.orderId,
      table: toDispatchTable(ticket),
      destination: ticket.destination,
      status: ticket.items.some((item) => isCooking(item) && item.status !== 'PENDING')
        ? 'PREPARING'
        : 'PENDING',
      sentAt: new Date(Math.min(...calledTimes)).toISOString(),
    });
  }
  const ready = [...orders].flatMap(([orderId, tickets]) => {
    const waiting = tickets.filter((ticket) => ticket.items.some((item) => readyUnits(item) > 0));
    const first = waiting[0];
    if (!first) return [];
    const captain = first.order.table.captain;
    const readySince = Math.min(
      ...waiting.map((ticket) => (ticket.readyAt ?? ticket.updatedAt).getTime()),
    );
    return [
      {
        orderId,
        table: toDispatchTable(first),
        captainName: captain ? firstName(captain.name) : null,
        cookingCount: tickets.reduce(
          (count, ticket) => count + ticket.items.filter(isCooking).length,
          0,
        ),
        readySince: new Date(readySince).toISOString(),
        // Food above drinks, as on the printed slip.
        tickets: [
          ...waiting.filter((ticket) => ticket.destination === 'KITCHEN'),
          ...waiting.filter((ticket) => ticket.destination === 'BAR'),
        ].map((ticket) => ({
          id: ticket.id,
          kotNumber: ticket.kotNumber,
          destination: ticket.destination,
          items: toDispatchItems(ticket),
        })),
      },
    ];
  });
  return {
    settings: {
      kitchenEnabled: record.settings.dispatchKitchenEnabled,
      barEnabled: record.settings.dispatchBarEnabled,
    },
    sections: record.sections,
    ready: ready.sort((a, b) => a.readySince.localeCompare(b.readySince)),
    cooking: cooking.sort((a, b) => a.sentAt.localeCompare(b.sentAt)),
  };
}

function toDispatchTable(
  ticket: DispatchTicketRecord,
): DispatchBoardResponse['cooking'][number]['table'] {
  const { id, tableNumber, mergedTables, section } = ticket.order.table;
  return toTableRef({ id, tableNumber, mergedTables, section });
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
    // Counted from the latest stage back, so a half-ready combo unit stays at its earlier stage.
    let parts = 0;
    let counted = 0;
    for (const stage of unitsByStage(item).reverse()) {
      parts += stage.quantity;
      const units = Math.floor(parts / perUnit) - counted;
      counted += units;
      if (units > 0) totals.set(stage.status, (totals.get(stage.status) ?? 0) + units);
    }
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
  const bill = record.bills[0];
  const paidTotal = bill?.status === 'PAID' ? bill.totalAmount.toFixed(2) : null;

  return {
    id: record.id,
    table: toTableRef(record.table),
    status: record.status,
    bill: bill ? { billNumber: bill.billNumber, status: bill.status } : null,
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
