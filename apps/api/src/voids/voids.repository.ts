import { Injectable } from '@nestjs/common';
import { type KotStatus, Prisma, type VoidReasonScope, type VoidResolutionStatus } from '@rms/db';

import type { BillAmounts } from '../bills/billing-calc';
import { lockRestaurantInventory } from '../common/database/inventory-lock';
import { lockOrderLifecycle, lockRestaurantPayments } from '../common/database/order-lifecycle';
import { PrismaService } from '../common/database/prisma.service';
import { reconcileTableStatus } from '../common/database/table-lifecycle';
import {
  activeQuantity,
  earliestReadyAt,
  rollUpStatus,
  settledLine,
  voidUnits,
} from '../orders/kot-progress';
import { InventoryWriteContext } from '../stock/inventory.repository';
import { returnSaleToStock, type SaleShare, saleShares } from '../stock/sale-reversal';

const voidOrderSelect = {
  id: true,
  status: true,
  deletedAt: true,
  tableId: true,
  reservationId: true,
  reservation: { select: { id: true, status: true } },
  table: { select: { tableNumber: true, captainUserId: true } },
  bills: {
    where: { parentBillId: null },
    take: 1,
    select: {
      id: true,
      status: true,
      gstRate: true,
      vatRate: true,
      serviceChargeRate: true,
      serviceChargeRemoved: true,
      discountAmount: true,
      discountApprovedById: true,
      payments: { where: { status: 'COMPLETED' }, select: { id: true }, take: 1 },
    },
  },
  kots: { select: { id: true, status: true, voidedAt: true } },
  items: {
    where: { status: 'ACTIVE' as const },
    select: {
      id: true,
      menuItemId: true,
      nameSnapshot: true,
      variantName: true,
      menuItem: { select: { name: true, category: { select: { taxClass: true } } } },
      quantity: true,
      voidedQuantity: true,
      chargedVoidQuantity: true,
      compedQuantity: true,
      taxClassSnapshot: true,
      sentQuantity: true,
      unitPrice: true,
      selectionSnapshot: true,
      kotItems: {
        select: {
          id: true,
          kotId: true,
          status: true,
          quantity: true,
          voidedQuantity: true,
          readyQuantity: true,
          servedQuantity: true,
          componentMenuItemId: true,
          createdAt: true,
        },
      },
    },
    orderBy: [{ createdAt: 'asc' as const }, { id: 'asc' as const }],
  },
  qrSessions: {
    where: { status: 'OPEN' as const },
    select: { id: true, shares: { select: { id: true, status: true } } },
  },
} satisfies Prisma.OrderSelect;

const ticketLineSelect = {
  status: true,
  quantity: true,
  voidedQuantity: true,
  readyQuantity: true,
  servedQuantity: true,
  readyAt: true,
} satisfies Prisma.KotItemSelect;

export const itemVoidSelect = {
  id: true,
  orderId: true,
  orderItemId: true,
  kotId: true,
  kotItemId: true,
  quantity: true,
  kotStatusAtVoid: true,
  reasonName: true,
  note: true,
  voidedAt: true,
  resolutionStatus: true,
  resolvedAt: true,
  resolutionNote: true,
  wasteEntryId: true,
  chargedToGuest: true,
  stationWaste: true,
  voidedBy: { select: { id: true, name: true, role: { select: { name: true } } } },
  resolvedBy: { select: { id: true, name: true } },
  kot: { select: { kotNumber: true, destination: true } },
  order: { select: { table: { select: { tableNumber: true } } } },
  kotItem: { select: { nameSnapshot: true, componentMenuItemId: true, quantity: true } },
  orderItem: {
    select: {
      menuItemId: true,
      variantId: true,
      variantName: true,
      nameSnapshot: true,
      menuItem: { select: { name: true } },
    },
  },
  servedTo: {
    select: {
      id: true,
      kot: {
        select: {
          kotNumber: true,
          order: { select: { table: { select: { tableNumber: true } } } },
        },
      },
    },
  },
} satisfies Prisma.KotItemVoidSelect;

/** Where a voided dish can go instead of being cooked again (REST-151): same dish, same portion. */
export type ServeTargetRecord = {
  kotItemId: string;
  tableNumber: string;
  kotNumber: string;
  itemName: string;
  status: 'PENDING' | 'PREPARING' | 'READY' | 'COMPLETED';
  free: number;
};

export type VoidOrderRecord = Prisma.OrderGetPayload<{ select: typeof voidOrderSelect }>;
export type ItemVoidRecord = Prisma.KotItemVoidGetPayload<{ select: typeof itemVoidSelect }>;

export type NewItemVoid = {
  orderItemId: string;
  kotId: string | null;
  kotItemId: string | null;
  quantity: number;
  kotStatusAtVoid: Prisma.KotItemVoidUncheckedCreateInput['kotStatusAtVoid'];
  resolutionStatus: VoidResolutionStatus;
  /** "Guest still pays" (REST-151): only on rows for started units. */
  chargedToGuest: boolean;
  /** Wasted from a kitchen or bar display, waiting for the captain (REST-151). */
  stationWaste?: 'AWAITING_CAPTAIN';
};

export type LockedVoidContext = {
  order: VoidOrderRecord | null;
  /** When the user's active void restriction ends (Loss Detective), or null. */
  restrictedUntil: (userId: string) => Promise<Date | null>;
  reason: (
    id: string,
    scope: VoidReasonScope,
  ) => Promise<{
    id: string;
    name: string;
    requiresNote: boolean;
    chargeIfPrepared: boolean;
  } | null>;
  maxDiscountPercent: () => Promise<Prisma.Decimal>;
  wasteReason: (id: string) => Promise<{ id: string; name: string } | null>;
  /** A dish the kitchen wasted on this order, still waiting for the captain (REST-151). */
  awaitingStationWaste: (
    voidId: string,
  ) => Promise<{ id: string; quantity: number; orderItemId: string } | null>;
  settleStationWaste: (voidId: string, state: 'REMADE' | 'TAKEN_OFF_BILL') => Promise<boolean>;
  /**
   * Lowers an unsent line's quantity, adds sent voided units (and those the guest still pays for)
   * and cancels a line with none left.
   */
  updateLine: (
    id: string,
    change: {
      quantity?: number;
      voidedQuantity?: number;
      chargedVoidQuantity?: number;
      /** Absolute comped units, clamped to the billed units left (REST-133). */
      compedQuantity?: number;
      cancel: boolean;
    },
  ) => Promise<void>;
  /** Voids units of a ticket line that had reached `stage`, which lowers its ready and served counts. */
  addKotItemVoided: (id: string, quantity: number, stage: KotStatus) => Promise<void>;
  /**
   * Brings tickets in line with their voided dishes: a pending ticket with nothing left is stamped
   * `voided_at`; a started one is rolled up again, so voiding its last open dish completes it.
   */
  settleTickets: (kotIds: readonly string[]) => Promise<void>;
  createVoids: (
    rows: readonly NewItemVoid[],
    shared: {
      /** Null for dishes sent to waste: the waste reason's name is kept in `reasonName`. */
      reasonId: string | null;
      reasonName: string;
      note: string | null;
      voidedByUserId: string;
      orderCaptainUserId: string | null;
      voidedAt: Date;
    },
  ) => Promise<string[]>;
  /** Changes the bill and appends the matching history event (REST-94). */
  updateBill: (
    data: Partial<BillAmounts> &
      Pick<Prisma.BillUncheckedUpdateInput, 'status' | 'cancellationReason'>,
    event: {
      kind: 'ITEM_VOIDED' | 'CANCELLED';
      actorId: string;
      reason: string | null;
      data: Record<string, string | boolean>;
    },
  ) => Promise<void>;
  /** Unpaid QR split shares go stale when the bill changes; drops them and the split choice. */
  clearUnpaidShares: (sessionIds: readonly string[]) => Promise<void>;
  closeQrSessions: (sessionIds: readonly string[], closedAt: Date) => Promise<void>;
  /** Open QR visits on the order's table that aren't linked to the order (guests who joined). */
  tableQrSessionIds: () => Promise<string[]>;
  softDeleteOrder: (data: {
    voidedByUserId: string;
    voidReason: string;
    at: Date;
  }) => Promise<void>;
  cancelReservation: (id: string, reason: string) => Promise<void>;
  reconcileTable: () => Promise<void>;
};

export type ResolutionContext = {
  record: {
    id: string;
    resolutionStatus: VoidResolutionStatus;
    quantity: number;
    kotItemId: string | null;
    kotStatusAtVoid: VoidOrderRecord['kots'][number]['status'] | null;
    chargedToGuest: boolean;
    orderId: string;
    kotItem: {
      quantity: number;
      kot: { kotNumber: string; destination: 'KITCHEN' | 'BAR' };
    } | null;
  } | null;
  /** The other table's ticket line a dish can be served to, locked; null when it doesn't fit. */
  serveTarget: (kotItemId: string) => Promise<ServeTargetRecord | null>;
  shares: () => Promise<SaleShare[]>;
  returnToStock: (shares: readonly SaleShare[], actorId: string, reason: string) => Promise<void>;
  /** First to confirm wins: false when someone resolved it meanwhile. */
  resolve: (data: {
    status: Extract<
      VoidResolutionStatus,
      'SERVED_ELSEWHERE' | 'RETURNED_TO_STOCK' | 'GIVEN_TO_GUEST'
    >;
    resolvedByUserId: string;
    resolutionNote: string | null;
    servedToKotItemId?: string;
  }) => Promise<boolean>;
};

@Injectable()
export class VoidsRepository {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Same lock order as settlement (payments, then reservation → table → order → bill), so a void
   * can't race a payment, a ticket advancing (`withLockedKot` takes the order lock) or a bill edit.
   */
  restrictedUntil(restaurantId: string, userId: string): Promise<Date | null> {
    return activeRestrictionUntil(this.prisma, restaurantId, userId);
  }

  withLockedOrder<T>(
    restaurantId: string,
    orderId: string,
    run: (context: LockedVoidContext) => Promise<T>,
  ): Promise<T> {
    return this.prisma.$transaction(
      async (tx) => {
        await lockRestaurantPayments(tx, restaurantId);
        const locked = await lockOrderLifecycle(tx, restaurantId, orderId);
        if (locked) {
          await tx.$queryRaw`SELECT id FROM bills WHERE order_id = ${orderId}::uuid AND restaurant_id = ${restaurantId}::uuid FOR UPDATE`;
        }
        const order = locked
          ? await tx.order.findFirst({
              where: { id: orderId, restaurantId },
              select: voidOrderSelect,
            })
          : null;
        return run({
          order,
          restrictedUntil: (userId) => activeRestrictionUntil(tx, restaurantId, userId),
          reason: (id, scope) =>
            tx.voidReason.findFirst({
              where: { id, restaurantId, scope, isActive: true },
              select: { id: true, name: true, requiresNote: true, chargeIfPrepared: true },
            }),
          wasteReason: (id) =>
            tx.wasteReason.findFirst({
              where: { id, restaurantId, isActive: true },
              select: { id: true, name: true },
            }),
          awaitingStationWaste: (voidId) =>
            tx.kotItemVoid.findFirst({
              where: { id: voidId, orderId, restaurantId, stationWaste: 'AWAITING_CAPTAIN' },
              select: { id: true, quantity: true, orderItemId: true },
            }),
          settleStationWaste: async (voidId, state) => {
            const result = await tx.kotItemVoid.updateMany({
              where: { id: voidId, orderId, restaurantId, stationWaste: 'AWAITING_CAPTAIN' },
              data: { stationWaste: state, chargedToGuest: false },
            });
            return result.count === 1;
          },
          maxDiscountPercent: async () =>
            (
              await tx.restaurant.findUniqueOrThrow({
                where: { id: restaurantId },
                select: { maxDiscountPercent: true },
              })
            ).maxDiscountPercent,
          updateLine: async (id, change) => {
            await tx.orderItem.update({
              where: { id, orderId, order: { restaurantId } },
              data: {
                ...(change.quantity !== undefined && { quantity: change.quantity }),
                ...(change.voidedQuantity && {
                  voidedQuantity: { increment: change.voidedQuantity },
                }),
                ...(change.chargedVoidQuantity && {
                  chargedVoidQuantity: { increment: change.chargedVoidQuantity },
                }),
                ...(change.compedQuantity !== undefined && {
                  compedQuantity: change.compedQuantity,
                }),
                ...(change.cancel && { status: 'CANCELLED' }),
              },
            });
          },
          addKotItemVoided: async (id, quantity, stage) => {
            const where = { id, kot: { restaurantId, orderId } };
            const item = await tx.kotItem.findFirstOrThrow({ where, select: ticketLineSelect });
            const next = voidUnits(item, quantity, stage);
            await tx.kotItem.update({
              where,
              data: {
                voidedQuantity: next.voidedQuantity,
                readyQuantity: next.readyQuantity,
                servedQuantity: next.servedQuantity,
                // A line with nothing left keeps the stage it had reached.
                ...(activeQuantity(next) > 0
                  ? settledLine(
                      { ...next, readyAt: item.readyAt },
                      item.status !== 'PENDING',
                      new Date(),
                    )
                  : { readyAt: null }),
              },
            });
          },
          settleTickets: async (kotIds) => {
            for (const kotId of new Set(kotIds)) {
              const ticket = await tx.kot.findFirst({
                where: { id: kotId, restaurantId, orderId, voidedAt: null },
                select: { status: true, completedAt: true, items: { select: ticketLineSelect } },
              });
              if (!ticket?.items.length) continue;
              const now = new Date();
              const empty = ticket.items.every((item) => activeQuantity(item) <= 0);
              const status = rollUpStatus(ticket.items);
              await tx.kot.update({
                where: { id: kotId, restaurantId },
                data:
                  empty && ticket.status === 'PENDING'
                    ? { voidedAt: now, controlVersion: { increment: 1 } }
                    : {
                        status,
                        readyAt: earliestReadyAt(ticket.items),
                        completedAt: status === 'COMPLETED' ? (ticket.completedAt ?? now) : null,
                        controlVersion: { increment: 1 },
                      },
              });
            }
          },
          createVoids: async (rows, shared) => {
            const ids: string[] = [];
            for (const row of rows) {
              const created = await tx.kotItemVoid.create({
                data: { ...row, ...shared, restaurantId, orderId },
                select: { id: true },
              });
              ids.push(created.id);
            }
            return ids;
          },
          updateBill: async (data, event) => {
            // A void changes the order's root bill; split guest bills are not edited here.
            const root = await tx.bill.findFirstOrThrow({
              where: { orderId, restaurantId, parentBillId: null },
              select: { id: true },
            });
            const bill = await tx.bill.update({
              where: { id: root.id },
              data,
              select: { id: true },
            });
            await tx.billEvent.create({ data: { ...event, restaurantId, billId: bill.id } });
          },
          clearUnpaidShares: async (sessionIds) => {
            if (!sessionIds.length) return;
            await tx.qrBillShare.deleteMany({
              where: { restaurantId, sessionId: { in: [...sessionIds] }, status: { not: 'PAID' } },
            });
            await tx.qrSession.updateMany({
              where: { restaurantId, id: { in: [...sessionIds] } },
              data: { splitMode: null },
            });
          },
          closeQrSessions: async (sessionIds, closedAt) => {
            if (!sessionIds.length) return;
            await tx.qrSession.updateMany({
              where: { restaurantId, id: { in: [...sessionIds] }, status: 'OPEN' },
              data: { status: 'CLOSED', closedAt },
            });
          },
          tableQrSessionIds: async () => {
            if (!locked) return [];
            const sessions = await tx.qrSession.findMany({
              where: { restaurantId, tableId: locked.tableId, status: 'OPEN' },
              select: { id: true },
            });
            return sessions.map((session) => session.id);
          },
          softDeleteOrder: async ({ voidedByUserId, voidReason, at }) => {
            await tx.order.update({
              where: { id: orderId, restaurantId },
              data: { status: 'CANCELLED', deletedAt: at, voidedByUserId, voidReason },
            });
          },
          cancelReservation: async (id, reason) => {
            await tx.reservation.updateMany({
              where: { id, restaurantId, status: 'SEATED' },
              data: { status: 'CANCELLED', cancellationReason: reason, tableId: null },
            });
          },
          reconcileTable: async () => {
            if (locked) await reconcileTableStatus(tx, restaurantId, locked.tableId);
          },
        });
      },
      { timeout: 15_000 },
    );
  }

  /** Under the inventory lock, so a resolution can't interleave with sales or waste writes. */
  withResolution<T>(
    restaurantId: string,
    voidId: string,
    run: (context: ResolutionContext) => Promise<T>,
  ): Promise<T> {
    return this.prisma.$transaction(
      async (tx) => {
        await lockRestaurantInventory(tx, restaurantId);
        await tx.$queryRaw`SELECT id FROM kot_item_voids WHERE id = ${voidId}::uuid AND restaurant_id = ${restaurantId}::uuid FOR UPDATE`;
        const record = await tx.kotItemVoid.findFirst({
          where: { id: voidId, restaurantId },
          select: {
            id: true,
            resolutionStatus: true,
            quantity: true,
            kotItemId: true,
            kotStatusAtVoid: true,
            chargedToGuest: true,
            orderId: true,
            kotItem: {
              select: {
                quantity: true,
                kot: { select: { kotNumber: true, destination: true } },
              },
            },
          },
        });
        return run({
          record,
          serveTarget: async (kotItemId) => {
            await tx.$queryRaw`SELECT id FROM kot_items WHERE id = ${kotItemId}::uuid FOR UPDATE`;
            const targets = await serveTargets(tx, restaurantId, voidId, kotItemId);
            return targets[0] ?? null;
          },
          shares: () =>
            record?.kotItemId && record.kotItem
              ? saleShares(
                  tx,
                  restaurantId,
                  record.kotItemId,
                  record.quantity,
                  record.kotItem.quantity,
                )
              : Promise.resolve([]),
          returnToStock: (shares, actorId, reason) =>
            returnSaleToStock(
              new InventoryWriteContext(tx, restaurantId),
              actorId,
              shares,
              record!.kotItemId!,
              reason,
            ),
          resolve: async (data) => {
            const { count } = await tx.kotItemVoid.updateMany({
              where: { id: voidId, restaurantId, resolutionStatus: 'PENDING_RESOLUTION' },
              data: {
                resolutionStatus: data.status,
                resolvedByUserId: data.resolvedByUserId,
                resolutionNote: data.resolutionNote,
                resolvedAt: new Date(),
                ...(data.servedToKotItemId && { servedToKotItemId: data.servedToKotItemId }),
              },
            });
            return count > 0;
          },
        });
      },
      { timeout: 15_000 },
    );
  }

  serveTargets(restaurantId: string, voidId: string): Promise<ServeTargetRecord[]> {
    return serveTargets(this.prisma, restaurantId, voidId);
  }

  pendingVoids(restaurantId: string, destination?: 'KITCHEN' | 'BAR'): Promise<ItemVoidRecord[]> {
    return this.prisma.kotItemVoid.findMany({
      where: {
        restaurantId,
        resolutionStatus: 'PENDING_RESOLUTION',
        ...(destination && { kot: { destination } }),
      },
      select: itemVoidSelect,
      orderBy: [{ voidedAt: 'asc' }, { id: 'asc' }],
      take: 50,
    });
  }

  /** Who should hear about a void the kitchen had started: clocked-in staff and who started it. */
  async promptCandidates(
    restaurantId: string,
    kotIds: readonly string[],
  ): Promise<{ clockedIn: string[]; starters: string[] }> {
    const [sessions, events] = await Promise.all([
      this.prisma.attendanceSession.findMany({
        where: { restaurantId, clockOutAt: null },
        select: { userId: true },
      }),
      this.prisma.preparationEvent.findMany({
        where: {
          restaurantId,
          kotId: { in: [...kotIds] },
          // ITEM_START since REST-182; STATUS on tickets started before it.
          OR: [{ action: 'ITEM_START' }, { action: 'STATUS', status: 'PREPARING' }],
        },
        select: { recordedByUserId: true },
      }),
    ]);
    return {
      clockedIn: [...new Set(sessions.map((session) => session.userId))],
      starters: [...new Set(events.map((event) => event.recordedByUserId))],
    };
  }

  /** Ingredients a void's share of the sale holds, summed per ingredient (read only). */
  async stockShare(
    restaurantId: string,
    kotItemId: string,
    voided: number,
    lineQuantity: number,
  ): Promise<
    { stockItemId: string; name: string; baseUnit: 'G' | 'ML' | 'UNIT' | null; quantity: string }[]
  > {
    const shares = await saleShares(this.prisma, restaurantId, kotItemId, voided, lineQuantity);
    const totals = new Map<string, Prisma.Decimal>();
    for (const share of shares) {
      totals.set(
        share.stockItemId,
        (totals.get(share.stockItemId) ?? new Prisma.Decimal(0)).plus(share.quantity),
      );
    }
    if (!totals.size) return [];
    const items = await this.prisma.stockItem.findMany({
      where: { restaurantId, id: { in: [...totals.keys()] } },
      select: { id: true, name: true, baseUnit: true },
      orderBy: { name: 'asc' },
    });
    return items.map((item) => ({
      stockItemId: item.id,
      name: item.name,
      baseUnit: item.baseUnit,
      quantity: totals.get(item.id)!.toFixed(),
    }));
  }

  findVoids(restaurantId: string, ids: readonly string[]): Promise<ItemVoidRecord[]> {
    return this.prisma.kotItemVoid.findMany({
      where: { restaurantId, id: { in: [...ids] } },
      select: itemVoidSelect,
      orderBy: [{ voidedAt: 'asc' }, { id: 'asc' }],
    });
  }

  findVoid(restaurantId: string, id: string): Promise<ItemVoidRecord | null> {
    return this.prisma.kotItemVoid.findFirst({
      where: { restaurantId, id },
      select: itemVoidSelect,
    });
  }

  reasons(restaurantId: string, query: { scope?: VoidReasonScope; activeOnly: boolean }) {
    return this.prisma.voidReason.findMany({
      where: {
        restaurantId,
        ...(query.scope && { scope: query.scope }),
        ...(query.activeOnly && { isActive: true }),
      },
      select: voidReasonSelect,
      orderBy: [{ scope: 'asc' }, { sortOrder: 'asc' }, { name: 'asc' }],
    });
  }

  async createReason(
    restaurantId: string,
    data: {
      scope: VoidReasonScope;
      name: string;
      requiresNote: boolean;
      usuallyInnocent: boolean;
      chargeIfPrepared: boolean;
    },
  ) {
    const last = await this.prisma.voidReason.aggregate({
      where: { restaurantId, scope: data.scope },
      _max: { sortOrder: true },
    });
    return this.prisma.voidReason.create({
      data: { ...data, restaurantId, sortOrder: (last._max.sortOrder ?? -1) + 1 },
      select: voidReasonSelect,
    });
  }

  async updateReason(
    restaurantId: string,
    id: string,
    data: {
      name?: string;
      requiresNote?: boolean;
      usuallyInnocent?: boolean;
      chargeIfPrepared?: boolean;
      isActive?: boolean;
    },
  ) {
    const { count } = await this.prisma.voidReason.updateMany({
      where: { id, restaurantId },
      data,
    });
    if (!count) return null;
    return this.prisma.voidReason.findFirstOrThrow({
      where: { id, restaurantId },
      select: voidReasonSelect,
    });
  }
}

const voidReasonSelect = {
  id: true,
  scope: true,
  name: true,
  requiresNote: true,
  usuallyInnocent: true,
  chargeIfPrepared: true,
  isSystem: true,
  isActive: true,
  sortOrder: true,
} satisfies Prisma.VoidReasonSelect;

/** The latest end of the user's active (not lifted, not expired) void restrictions. */
async function activeRestrictionUntil(
  db: Pick<Prisma.TransactionClient, 'voidRestriction'>,
  restaurantId: string,
  userId: string,
): Promise<Date | null> {
  const row = await db.voidRestriction.findFirst({
    where: { restaurantId, userId, liftedAt: null, until: { gt: new Date() } },
    orderBy: { until: 'desc' },
    select: { until: true },
  });
  return row?.until ?? null;
}

/**
 * Other open tables' ticket lines for the same dish and portion as a void, with units no other
 * voided dish covers yet (REST-151). Optionally just one line.
 */
async function serveTargets(
  db: Prisma.TransactionClient,
  restaurantId: string,
  voidId: string,
  kotItemId?: string,
): Promise<ServeTargetRecord[]> {
  const entry = await db.kotItemVoid.findFirst({
    where: { id: voidId, restaurantId },
    select: {
      orderId: true,
      kotItem: { select: { componentMenuItemId: true, kot: { select: { destination: true } } } },
      orderItem: { select: { menuItemId: true, variantId: true } },
    },
  });
  if (!entry?.kotItem) return [];
  const component = entry.kotItem.componentMenuItemId;
  const isPart = component !== null && component !== entry.orderItem.menuItemId;
  const lines = await db.kotItem.findMany({
    where: {
      ...(kotItemId && { id: kotItemId }),
      status: { not: 'COMPLETED' },
      orderItem: {
        status: 'ACTIVE',
        ...(isPart
          ? {}
          : { menuItemId: entry.orderItem.menuItemId, variantId: entry.orderItem.variantId }),
      },
      ...(isPart && { componentMenuItemId: component }),
      kot: {
        restaurantId,
        destination: entry.kotItem.kot.destination,
        voidedAt: null,
        orderId: { not: entry.orderId },
        order: { status: { in: ['OPEN', 'SUBMITTED'] }, deletedAt: null },
      },
    },
    select: {
      id: true,
      quantity: true,
      voidedQuantity: true,
      status: true,
      nameSnapshot: true,
      orderItem: { select: { nameSnapshot: true } },
      kot: {
        select: {
          kotNumber: true,
          order: { select: { table: { select: { tableNumber: true } } } },
        },
      },
      coveredBy: { where: { resolutionStatus: 'SERVED_ELSEWHERE' }, select: { quantity: true } },
    },
    orderBy: { createdAt: 'asc' },
    take: 30,
  });
  return lines.flatMap((line) => {
    const covered = line.coveredBy.reduce((total, row) => total + row.quantity, 0);
    const free = line.quantity - line.voidedQuantity - covered;
    if (free <= 0) return [];
    return [
      {
        kotItemId: line.id,
        tableNumber: line.kot.order.table.tableNumber,
        kotNumber: line.kot.kotNumber,
        itemName: line.nameSnapshot ?? line.orderItem.nameSnapshot ?? '',
        status: line.status,
        free,
      },
    ];
  });
}
