import { Injectable } from '@nestjs/common';
import {
  ACTIVE_KOT_STATUSES,
  type CaptainOrderView,
  type KotDestination,
  type KotQueueQuery,
  type KotStatus,
  type OrderListQuery,
  type OrderSelectionSnapshot,
  type PreparationHistoryQuery,
  type ServingType,
  type TaxClass,
} from '@rms/api-contract';
import { Prisma } from '@rms/db';

import { resolveBusinessDate, toDateOnly } from '../common/database/business-day';
import {
  INVENTORY_LOCK_WAITER_TIMEOUT_MS,
  lockRestaurantInventory,
} from '../common/database/inventory-lock';
import { createKotTickets } from '../common/database/kot-tickets';
import { menuSetupSelect } from '../common/database/menu-setup';
import {
  claimOpenVisit,
  findOpenVisit,
  type OpenVisit,
  type VisitAttachment,
} from '../common/database/open-visit';
import { PrismaService } from '../common/database/prisma.service';
import { findReservationGraceMinutes } from '../common/database/reservation-scope';
import {
  linkMergedTables,
  lockTables,
  setTableLifecycleStatus,
} from '../common/database/table-lifecycle';
import {
  activeQuantity,
  earliestReadyAt,
  groupOrdinal,
  nextServingGroup,
  rollUpStatus,
  settledLine,
} from './kot-progress';

const orderSelect = {
  id: true,
  tableId: true,
  table: {
    select: {
      id: true,
      tableNumber: true,
      mergedTables: { select: { tableNumber: true }, orderBy: { tableNumber: 'asc' as const } },
    },
  },
  reservationId: true,
  reservation: {
    select: {
      id: true,
      partySize: true,
      status: true,
      reservationAt: true,
      guest: { select: { id: true, guestName: true, phoneNumber: true } },
    },
  },
  qrSessions: {
    select: {
      id: true,
      reservationId: true,
      createdAt: true,
      guests: {
        select: {
          id: true,
          displayName: true,
          guest: { select: { phoneNumber: true } },
        },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      },
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    take: 1,
  },
  createdByUserId: true,
  guestCount: true,
  status: true,
  notes: true,
  servingGroup: true,
  openedAt: true,
  completedAt: true,
  createdAt: true,
  updatedAt: true,
  kots: { where: { voidedAt: null }, select: { status: true } },
  restaurant: {
    select: {
      defaultGstRate: true,
      liquorVatRate: true,
      serviceChargeEnabled: true,
      serviceChargePercent: true,
    },
  },
  /** The order's root bill; split guest bills hang off it (REST-132). */
  bills: {
    where: { parentBillId: null },
    take: 1,
    select: {
      status: true,
      gstRate: true,
      vatRate: true,
      serviceChargeRate: true,
      serviceChargeRemoved: true,
      discountAmount: true,
    },
  },
  items: {
    select: {
      id: true,
      menuItemId: true,
      variantId: true,
      variantName: true,
      kotItems: {
        select: {
          quantity: true,
          voidedQuantity: true,
          readyQuantity: true,
          servedQuantity: true,
          servingGroup: true,
          calledAt: true,
          stockUsageIssue: true,
          status: true,
          componentMenuItemId: true,
        },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      },
      menuItem: {
        select: {
          name: true,
          itemType: true,
          category: { select: { taxClass: true, servingGroup: true } },
        },
      },
      quantity: true,
      voidedQuantity: true,
      chargedVoidQuantity: true,
      compedQuantity: true,
      taxClassSnapshot: true,
      // Dishes the kitchen wasted, waiting for the captain's Remake / Take off bill (REST-151).
      voids: {
        where: { stationWaste: 'AWAITING_CAPTAIN' as const },
        select: { id: true, quantity: true },
        orderBy: { voidedAt: 'asc' as const },
      },
      unitPrice: true,
      nameSnapshot: true,
      itemTypeSnapshot: true,
      selectionSnapshot: true,
      sentQuantity: true,
      servingGroup: true,
      specialInstructions: true,
      status: true,
      createdAt: true,
      updatedAt: true,
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  },
} satisfies Prisma.OrderSelect;

const kotSelect = {
  id: true,
  orderId: true,
  kotNumber: true,
  destination: true,
  status: true,
  voidedAt: true,
  printStatus: true,
  printAttemptAt: true,
  controlVersion: true,
  acceptedAt: true,
  heldAt: true,
  holdReason: true,
  isPriority: true,
  targetSeconds: true,
  createdAt: true,
  items: {
    select: {
      id: true,
      orderItemId: true,
      quantity: true,
      componentMenuItemId: true,
      nameSnapshot: true,
      instructionsSnapshot: true,
      stockUsageIssue: true,
      status: true,
      voidedQuantity: true,
      servingGroup: true,
      calledAt: true,
      readyQuantity: true,
      servedQuantity: true,
      readyAt: true,
      voids: {
        where: { kotItemId: { not: null } },
        select: { reasonName: true, note: true },
        orderBy: [{ voidedAt: 'desc' }, { id: 'desc' }],
        take: 1,
      },
      // REST-151: voided dishes from other tables served in its place.
      coveredBy: {
        where: { resolutionStatus: 'SERVED_ELSEWHERE' as const },
        select: { quantity: true, order: { select: { table: { select: { tableNumber: true } } } } },
      },
      orderItem: {
        select: {
          menuItemId: true,
          specialInstructions: true,
          variantName: true,
          menuItem: { select: { name: true } },
        },
      },
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  },
} satisfies Prisma.KotSelect;

export const kotQueueSelect = {
  ...kotSelect,
  source: true,
  guestNotifiedAt: true,
  approvedByUser: { select: { name: true } },
  qrRoundId: true,
  qrRound: { select: { sessionId: true, tableId: true } },
  order: {
    select: {
      table: {
        select: {
          id: true,
          tableNumber: true,
          mergedTables: { select: { tableNumber: true }, orderBy: { tableNumber: 'asc' as const } },
          section: { select: { id: true, name: true } },
        },
      },
    },
  },
} satisfies Prisma.KotSelect;

/** REST-180: a ticket on the Dispatch screen. */
const dispatchTicketSelect = {
  ...kotQueueSelect,
  readyAt: true,
  updatedAt: true,
  order: {
    select: {
      table: {
        select: {
          ...kotQueueSelect.order.select.table.select,
          captain: { select: { name: true } },
        },
      },
    },
  },
} satisfies Prisma.KotSelect;

const dispatchSettingsSelect = {
  dispatchKitchenEnabled: true,
  dispatchBarEnabled: true,
} satisfies Prisma.RestaurantSelect;

const captainOrderSelect = {
  id: true,
  status: true,
  openedAt: true,
  completedAt: true,
  table: {
    select: {
      id: true,
      tableNumber: true,
      mergedTables: { select: { tableNumber: true }, orderBy: { tableNumber: 'asc' as const } },
    },
  },
  bills: {
    where: { parentBillId: null },
    take: 1,
    select: { billNumber: true, status: true, totalAmount: true },
  },
  kots: { where: { voidedAt: null }, select: { status: true } },
  items: {
    select: {
      quantity: true,
      voidedQuantity: true,
      chargedVoidQuantity: true,
      unitPrice: true,
      status: true,
      nameSnapshot: true,
      variantName: true,
      menuItem: { select: { name: true } },
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  },
} satisfies Prisma.OrderSelect;

const orderListSelect = {
  ...captainOrderSelect,
  table: {
    select: {
      id: true,
      tableNumber: true,
      mergedTables: { select: { tableNumber: true }, orderBy: { tableNumber: 'asc' as const } },
      captain: { select: { id: true, name: true } },
    },
  },
} satisfies Prisma.OrderSelect;

export type OrderRecord = Prisma.OrderGetPayload<{ select: typeof orderSelect }>;
export type CaptainOrderRecord = Prisma.OrderGetPayload<{ select: typeof captainOrderSelect }>;
export type OrderListRecord = Prisma.OrderGetPayload<{ select: typeof orderListSelect }>;
/** List filters after the service resolved the caller's scope (`captainUserId`). */
export type OrderListFilters = Omit<OrderListQuery, 'captainId'> & { captainUserId?: string };
export type OrderListResult = {
  items: OrderListRecord[];
  total: number;
  currency: string;
  timezone: string;
};
export type CaptainOrdersResult = {
  items: CaptainOrderRecord[];
  openCount: number;
  closedCount: number;
  currency: string;
};
export type KotRecord = Prisma.KotGetPayload<{ select: typeof kotSelect }>;
export type KotQueueRecord = Prisma.KotGetPayload<{ select: typeof kotQueueSelect }>;
export type DispatchTicketRecord = Prisma.KotGetPayload<{ select: typeof dispatchTicketSelect }>;
export type DispatchSettingsRecord = Prisma.RestaurantGetPayload<{
  select: typeof dispatchSettingsSelect;
}>;
export type DispatchBoardRecord = {
  settings: DispatchSettingsRecord;
  sections: { id: string; name: string }[];
  tickets: DispatchTicketRecord[];
};

const orderingMenuSelect = {
  id: true,
  name: true,
  price: true,
  itemType: true,
  isAvailable: true,
  category: { select: { taxClass: true, servingGroup: true } },
  ...menuSetupSelect,
  recipeItems: {
    where: { isActive: true },
    select: {
      quantity: true,
      unit: true,
      variantId: true,
      stockItem: {
        select: {
          id: true,
          name: true,
          baseUnit: true,
          averageUnitCost: true,
          openedAt: true,
        },
      },
    },
    orderBy: { stockItemId: 'asc' },
  },
  customizations: true,
  variants: {
    where: { isActive: true },
    select: { id: true, name: true, price: true, portionFactor: true },
  },
} satisfies Prisma.MenuItemSelect;

export type OrderingMenuRecord = Prisma.MenuItemGetPayload<{ select: typeof orderingMenuSelect }>;
export type NewOrderLine = {
  menuItemId: string;
  variantId: string | null;
  variantName: string | null;
  quantity: number;
  specialInstructions: string | null;
  unitPrice: Prisma.Decimal;
  nameSnapshot: string;
  itemTypeSnapshot: ServingType;
  /** Category tax class at ordering time (REST-133). */
  taxClassSnapshot: TaxClass;
  /** The category's usual serving group (REST-182). */
  servingGroup: number;
  selectionSnapshot: OrderSelectionSnapshot;
  recipeSnapshot: Prisma.InputJsonValue;
  configurationKey: string;
};

export type NewKotLine = {
  orderItemId: string;
  quantity: number;
  componentMenuItemId?: string;
  nameSnapshot?: string;
  instructionsSnapshot?: string | null;
  servingGroup: number;
};

type NewOrder = {
  createdByUserId: string;
  reservationId: string | null;
  guestCount: number | null;
  status: 'OPEN';
  openedAt: Date;
};

export type OrderOpeningContext = {
  table: {
    id: string;
    isActive: boolean;
    mergedIntoTableId: string | null;
    currentStatus: { code: string };
  } | null;
  /** The reservation's merged tables (REST-117), linked to the primary when the party is seated. */
  secondaryTables: {
    id: string;
    tableNumber: string;
    mergedIntoTableId: string | null;
    currentStatus: { code: string };
  }[];
  reservation: {
    id: string;
    tableId: string | null;
    status: string;
    partySize: number;
    reservationAt: Date;
  } | null;
  /** The restaurant's late-arrival grace, to tell a live booking from an overdue one (REST-144). */
  reservationGraceMinutes: number;
  existingOrder: OrderRecord | null;
  /** The table's open order, its QR visit and whether a party is SEATED there (table locked). */
  findOpenVisit: (tableId: string) => Promise<OpenVisit>;
  /**
   * Links the table's unclaimed QR visit (and its order, if any) to this reservation. Returns that
   * order, or null when the visit has no order yet. Throws `OpenVisitChangedError` if it changed.
   */
  claimVisit: (attach: VisitAttachment) => Promise<OrderRecord | null>;
  create: (details: NewOrder) => Promise<OrderRecord>;
  seatAndOccupy: () => Promise<void>;
};

export type LockedOrderContext = {
  order: Pick<OrderRecord, 'id' | 'status'> | null;
  findMenuItem: (id: string) => Promise<OrderingMenuRecord | null>;
  findItem: (id: string) => Promise<{
    id: string;
    status: OrderRecord['items'][number]['status'];
    quantity: number;
    voidedQuantity: number;
    sentQuantity: number | null;
    selectionSnapshot: Prisma.JsonValue;
    kotItems: { quantity: number }[];
  } | null>;
  findMergeableItem: (match: {
    menuItemId: string;
    variantId: string | null;
    specialInstructions: string | null;
    unitPrice: Prisma.Decimal;
    configurationKey: string;
  }) => Promise<{ id: string; quantity: number } | null>;
  add: (data: NewOrderLine) => Promise<string>;
  update: (
    id: string,
    data: { quantity: number } | { specialInstructions: string | null },
  ) => Promise<void>;
  cancel: (id: string) => Promise<void>;
  findActiveItems: () => Promise<
    {
      id: string;
      quantity: number;
      sentQuantity: number | null;
      menuItemId: string;
      nameSnapshot: string | null;
      variantName: string | null;
      itemTypeSnapshot: ServingType | null;
      selectionSnapshot: Prisma.JsonValue;
      specialInstructions: string | null;
      servingGroup: number;
      kotItems: { quantity: number }[];
      menuItem: { name: string; itemType: 'FOOD' | 'BAR' };
    }[]
  >;
  createKots: (
    createdByUserId: string,
    groups: {
      destination: 'KITCHEN' | 'BAR';
      items: NewKotLine[];
    }[],
  ) => Promise<KotRecord[]>;
  markSent: (items: { id: string; quantity: number }[]) => Promise<void>;
  submit: () => Promise<void>;
  /** The order's started group and its lines with their ticket lines (REST-182). */
  servingState: () => Promise<ServingState>;
  /** Moves a line, and its ticket lines that haven't been started, to another group. */
  moveLine: (
    id: string,
    servingGroup: number,
    kotItems: readonly { id: string; calledAt: Date | null }[],
  ) => Promise<void>;
  /** Starts the waiting dishes of a group; returns the tickets they are on, for printing. */
  startGroup: (servingGroup: number, startedByUserId: string) => Promise<KotQueueRecord[]>;
  refresh: () => Promise<OrderRecord>;
};

export type PreparationChange = Partial<
  Pick<
    Prisma.KotUncheckedUpdateInput,
    'acceptedAt' | 'heldAt' | 'holdReason' | 'isPriority' | 'targetSeconds'
  >
>;

const servingStateSelect = {
  servingGroup: true,
  items: {
    where: { status: 'ACTIVE' as const },
    select: {
      id: true,
      quantity: true,
      sentQuantity: true,
      servingGroup: true,
      kotItems: {
        select: {
          id: true,
          orderItemId: true,
          status: true,
          quantity: true,
          voidedQuantity: true,
          servedQuantity: true,
          servingGroup: true,
          calledAt: true,
        },
      },
    },
  },
} satisfies Prisma.OrderSelect;
export type ServingState = Prisma.OrderGetPayload<{ select: typeof servingStateSelect }>;

export type NextServingGroup = ReturnType<typeof nextServingGroup>;

/** New numbers for some lines of a ticket; what is left out stays as it is. */
export type KotItemChange = {
  id: string;
  start?: boolean;
  readyQuantity?: number;
  servedQuantity?: number;
};

export type AppliedItems = {
  record: KotQueueRecord;
  /** This change made the guest's whole round ready, so the guest is told now. */
  roundReady: boolean;
};

export type LockedKotContext = {
  kot: KotQueueRecord | null;
  /** The locking transaction, for writers that must commit with the status (sales deduction). */
  tx: Prisma.TransactionClient;
  /** Writes line quantities, then the line and ticket statuses that follow from them, with history. */
  applyItems: (
    changes: readonly KotItemChange[],
    event: { action: string; reason: string },
  ) => Promise<AppliedItems>;
  /** The order's next waiting group, read after any change made here (REST-182). */
  nextServingGroup: () => Promise<NextServingGroup>;
  setPreparation: (
    action: string,
    change: PreparationChange,
    reason?: string,
  ) => Promise<KotQueueRecord>;
  /** Which stations' ready tickets go through the Dispatch screen (REST-180). */
  dispatchSettings: () => Promise<DispatchSettingsRecord>;
};

export type LockedOrderKotsContext = {
  /** The tickets of this order that hold the requested dishes. */
  tickets: KotQueueRecord[];
  dispatchSettings: LockedKotContext['dispatchSettings'];
  applyItems: (
    ticket: KotQueueRecord,
    changes: readonly KotItemChange[],
    event: { action: string; reason: string },
  ) => Promise<AppliedItems>;
  nextServingGroup: LockedKotContext['nextServingGroup'];
};

@Injectable()
export class OrdersRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** Item edits and future KOT/lifecycle writers must lock the order before checking state. */
  withLockedOrder<T>(
    restaurantId: string,
    orderId: string,
    mutate: (context: LockedOrderContext) => Promise<T>,
    captureMenuSnapshot = false,
  ): Promise<T> {
    return this.prisma.$transaction(
      async (tx) => {
        if (captureMenuSnapshot) await lockRestaurantInventory(tx, restaurantId);
        // Read only the state needed by the guard while acquiring the lock. Loading the
        // full order here duplicates the final refresh and adds relation queries under lock.
        const orders = await tx.$queryRaw<Pick<OrderRecord, 'id' | 'status'>[]>`
        SELECT id, status FROM orders
        WHERE id = ${orderId}::uuid AND restaurant_id = ${restaurantId}::uuid
        FOR UPDATE
      `;
        const order = orders[0] ?? null;
        return mutate({
          order,
          findMenuItem: (id) =>
            tx.menuItem.findFirst({
              where: { id, restaurantId, isActive: true, category: { restaurantId } },
              select: orderingMenuSelect,
            }),
          findItem: async (id) => {
            await tx.$queryRaw`SELECT id FROM order_items WHERE id = ${id}::uuid AND order_id = ${orderId}::uuid FOR UPDATE`;
            return tx.orderItem.findFirst({
              where: { id, orderId, order: { restaurantId } },
              select: {
                id: true,
                status: true,
                quantity: true,
                voidedQuantity: true,
                sentQuantity: true,
                selectionSnapshot: true,
                kotItems: { select: { quantity: true } },
              },
            });
          },
          findMergeableItem: ({
            menuItemId,
            variantId,
            specialInstructions,
            unitPrice,
            configurationKey,
          }) =>
            tx.orderItem.findFirst({
              where: {
                orderId,
                order: { restaurantId },
                menuItemId,
                variantId,
                specialInstructions,
                unitPrice,
                configurationKey,
                status: 'ACTIVE',
              },
              select: { id: true, quantity: true },
              orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
            }),
          add: async (data) => {
            const item = await tx.orderItem.create({
              data: { ...data, orderId, status: 'ACTIVE', sentQuantity: 0 },
              select: { id: true },
            });
            return item.id;
          },
          update: async (id, data) => {
            await tx.orderItem.update({
              where: { id, orderId, order: { restaurantId } },
              data,
            });
          },
          cancel: async (id) => {
            await tx.orderItem.update({
              where: { id, orderId, order: { restaurantId } },
              data: { status: 'CANCELLED' },
            });
          },
          findActiveItems: () =>
            tx.orderItem.findMany({
              where: {
                orderId,
                order: { restaurantId },
                status: 'ACTIVE',
              },
              select: {
                id: true,
                quantity: true,
                sentQuantity: true,
                menuItemId: true,
                nameSnapshot: true,
                variantName: true,
                itemTypeSnapshot: true,
                selectionSnapshot: true,
                specialInstructions: true,
                servingGroup: true,
                kotItems: { select: { quantity: true } },
                menuItem: { select: { name: true, itemType: true } },
              },
              orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
            }),
          createKots: (createdByUserId, groups) =>
            createKotTickets(tx, {
              restaurantId,
              orderId,
              createdByUserId,
              groups,
              select: kotSelect,
            }),
          submit: async () => {
            await tx.order.update({
              where: { id: orderId, restaurantId },
              data: { status: 'SUBMITTED' },
            });
          },
          markSent: async (items) => {
            for (const item of items) {
              await tx.orderItem.update({
                where: { id: item.id, orderId, order: { restaurantId } },
                data: { sentQuantity: item.quantity },
              });
            }
          },
          servingState: () =>
            tx.order.findFirstOrThrow({
              where: { id: orderId, restaurantId },
              select: servingStateSelect,
            }),
          moveLine: async (id, servingGroup, kotItems) => {
            await tx.orderItem.update({
              where: { id, orderId, order: { restaurantId } },
              data: { servingGroup },
            });
            for (const item of kotItems) {
              await tx.kotItem.update({
                where: { id: item.id, kot: { orderId, restaurantId } },
                data: { servingGroup, calledAt: item.calledAt },
              });
            }
          },
          startGroup: (servingGroup, startedByUserId) =>
            this.startServingGroup(tx, restaurantId, orderId, servingGroup, startedByUserId),
          refresh: () =>
            tx.order.findFirstOrThrow({
              where: { id: orderId, restaurantId },
              select: orderSelect,
            }),
        });
      },
      {
        // Includes lock waits and the final relation reads; keep a bounded budget for
        // slower database connections instead of Prisma's default five seconds.
        timeout: captureMenuSnapshot ? INVENTORY_LOCK_WAITER_TIMEOUT_MS : 15_000,
      },
    );
  }

  findCurrent(restaurantId: string, tableId: string): Promise<OrderRecord | null> {
    return this.prisma.order.findFirst({
      where: { restaurantId, tableId, status: { in: ['OPEN', 'SUBMITTED'] } },
      select: orderSelect,
      orderBy: [{ openedAt: 'asc' }, { id: 'asc' }],
    });
  }

  /**
   * Orders on the tables `captainUserId` is currently the assigned captain of. Open = OPEN/SUBMITTED;
   * closed = COMPLETED within the restaurant-local day. Both counts come from the same snapshot.
   */
  async findCaptainOrders(
    restaurantId: string,
    captainUserId: string,
    view: CaptainOrderView,
  ): Promise<CaptainOrdersResult | null> {
    return this.prisma.$transaction(
      async (tx) => {
        const [context] = await tx.$queryRaw<{ currency: string; dayStart: Date; dayEnd: Date }[]>`
          SELECT
            r.currency,
            date_trunc('day', CURRENT_TIMESTAMP AT TIME ZONE r.timezone)
              AT TIME ZONE r.timezone AS "dayStart",
            (date_trunc('day', CURRENT_TIMESTAMP AT TIME ZONE r.timezone) + INTERVAL '1 day')
              AT TIME ZONE r.timezone AS "dayEnd"
          FROM restaurants r
          WHERE r.id = ${restaurantId}::uuid
        `;
        if (!context) return null;

        const mine = { restaurantId, table: { restaurantId, captainUserId } };
        const openWhere: Prisma.OrderWhereInput = {
          ...mine,
          status: { in: ['OPEN', 'SUBMITTED'] },
        };
        const closedWhere: Prisma.OrderWhereInput = {
          ...mine,
          status: 'COMPLETED',
          completedAt: { gte: context.dayStart, lt: context.dayEnd },
        };

        const [items, openCount, closedCount] = await Promise.all([
          tx.order.findMany({
            where: view === 'open' ? openWhere : closedWhere,
            select: captainOrderSelect,
            orderBy:
              view === 'open'
                ? [{ openedAt: 'asc' }, { id: 'asc' }]
                : [{ completedAt: 'desc' }, { id: 'desc' }],
          }),
          tx.order.count({ where: openWhere }),
          tx.order.count({ where: closedWhere }),
        ]);

        return { items, openCount, closedCount, currency: context.currency };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }

  /**
   * Orders page, newest first. `from` / `to` are restaurant-local days on `openedAt`; Postgres
   * turns them into UTC bounds so DST and non-UTC zones resolve correctly ([from 00:00, to+1 00:00)).
   */
  async findOrderList(
    restaurantId: string,
    filters: OrderListFilters,
  ): Promise<OrderListResult | null> {
    return this.prisma.$transaction(
      async (tx) => {
        const [context] = await tx.$queryRaw<
          { currency: string; timezone: string; fromStart: Date | null; toEnd: Date | null }[]
        >`
          SELECT
            r.currency,
            r.timezone,
            (${filters.from ?? null}::date)::timestamp AT TIME ZONE r.timezone AS "fromStart",
            (${filters.to ?? null}::date + 1)::timestamp AT TIME ZONE r.timezone AS "toEnd"
          FROM restaurants r
          WHERE r.id = ${restaurantId}::uuid
        `;
        if (!context) return null;

        const where: Prisma.OrderWhereInput = {
          restaurantId,
          ...(filters.status && { status: filters.status }),
          // Voided orders are archived: listed only when cancelled orders are asked for.
          ...(filters.status !== 'CANCELLED' && { deletedAt: null }),
          ...((context.fromStart || context.toEnd) && {
            openedAt: {
              ...(context.fromStart && { gte: context.fromStart }),
              ...(context.toEnd && { lt: context.toEnd }),
            },
          }),
          table: {
            restaurantId,
            ...(filters.captainUserId && { captainUserId: filters.captainUserId }),
            ...(filters.tableNumber && {
              tableNumber: { contains: filters.tableNumber, mode: 'insensitive' },
            }),
          },
        };

        const [items, total] = await Promise.all([
          tx.order.findMany({
            where,
            select: orderListSelect,
            orderBy: [{ openedAt: 'desc' }, { id: 'desc' }],
            skip: (filters.page - 1) * filters.pageSize,
            take: filters.pageSize,
          }),
          tx.order.count({ where }),
        ]);

        return { items, total, currency: context.currency, timezone: context.timezone };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }

  findActiveKotBoard(
    restaurantId: string,
    destination: KotDestination,
    statuses: readonly KotStatus[],
  ): Promise<KotQueueRecord[]> {
    return this.prisma.kot.findMany({
      where: { restaurantId, destination, status: { in: [...statuses] }, voidedAt: null },
      select: kotQueueSelect,
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
  }

  async findKotQueue(
    restaurantId: string,
    query: KotQueueQuery,
  ): Promise<{ items: KotQueueRecord[]; total: number }> {
    const where: Prisma.KotWhereInput = {
      restaurantId,
      destination: query.destination,
      status: { in: [...query.status] },
      voidedAt: null,
    };
    const [items, total] = await this.prisma.$transaction(
      [
        this.prisma.kot.findMany({
          where,
          select: kotQueueSelect,
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
        }),
        this.prisma.kot.count({ where }),
      ],
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
    return { items, total };
  }

  withLockedKot<T>(
    restaurantId: string,
    id: string,
    action: (context: LockedKotContext) => Promise<T>,
    recordedByUserId: string,
    lockingInventory = false,
  ): Promise<T> {
    return this.prisma.$transaction(
      async (tx) => {
        if (lockingInventory) await lockRestaurantInventory(tx, restaurantId);
        const candidate = await tx.kot.findFirst({
          where: { id, restaurantId },
          select: { orderId: true },
        });
        if (candidate) {
          // Share the existing order lock with firing/completion before locking the ticket.
          await tx.$queryRaw`SELECT id FROM orders WHERE id = ${candidate.orderId}::uuid AND restaurant_id = ${restaurantId}::uuid FOR UPDATE`;
          await tx.$queryRaw`SELECT id FROM kots WHERE id = ${id}::uuid AND restaurant_id = ${restaurantId}::uuid FOR UPDATE`;
        }
        const ticket = await tx.kot.findFirst({
          where: { id, restaurantId },
          select: kotQueueSelect,
        });
        const lockedTicket = (): KotQueueRecord => {
          if (!ticket) throw new Error(`KOT ${id} was not found`);
          return ticket;
        };
        return action({
          kot: ticket,
          tx,
          dispatchSettings: () => this.readDispatchSettings(tx, restaurantId),
          setPreparation: async (action, change, reason) => {
            await this.recordBaseline(tx, restaurantId, recordedByUserId, lockedTicket());
            const updated = await tx.kot.update({
              where: { id, restaurantId },
              data: { ...change, controlVersion: { increment: 1 } },
              select: kotQueueSelect,
            });
            await this.recordPreparationEvent(
              tx,
              restaurantId,
              recordedByUserId,
              updated,
              action,
              reason,
            );
            return updated;
          },
          applyItems: (changes, event) =>
            this.applyItemChanges(
              tx,
              restaurantId,
              recordedByUserId,
              lockedTicket(),
              changes,
              event,
            ),
          nextServingGroup: () =>
            this.readNextServingGroup(tx, restaurantId, lockedTicket().orderId),
        });
      },
      lockingInventory ? { timeout: INVENTORY_LOCK_WAITER_TIMEOUT_MS } : undefined,
    );
  }

  /**
   * REST-180: locks one order, then its tickets holding the requested dishes in id order, so a whole Dispatch
   * slip is sent in one transaction. Uses the same lock order as `withLockedKot`.
   */
  withLockedOrderKots<T>(
    restaurantId: string,
    orderId: string,
    kotItemIds: readonly string[],
    userId: string,
    action: (context: LockedOrderKotsContext) => Promise<T>,
  ): Promise<T> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM orders WHERE id = ${orderId}::uuid AND restaurant_id = ${restaurantId}::uuid FOR UPDATE`;
      const locked = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM kots
        WHERE restaurant_id = ${restaurantId}::uuid
          AND order_id = ${orderId}::uuid
          AND id IN (SELECT kot_id FROM kot_items WHERE id = ANY(${[...kotItemIds]}::uuid[]))
        ORDER BY id
        FOR UPDATE`;
      const tickets = await tx.kot.findMany({
        where: { id: { in: locked.map(({ id }) => id) }, orderId, restaurantId },
        select: kotQueueSelect,
        orderBy: { id: 'asc' },
      });
      return action({
        tickets,
        dispatchSettings: () => this.readDispatchSettings(tx, restaurantId),
        applyItems: (ticket, changes, event) =>
          this.applyItemChanges(tx, restaurantId, userId, ticket, changes, event),
        nextServingGroup: () => this.readNextServingGroup(tx, restaurantId, orderId),
      });
    });
  }

  /** The Dispatch screen's snapshot: active tickets of the stations that use dispatch. */
  findDispatchBoard(restaurantId: string): Promise<DispatchBoardRecord> {
    return this.prisma.$transaction(
      async (tx) => {
        const settings = await this.readDispatchSettings(tx, restaurantId);
        const sections = await tx.diningSection.findMany({
          where: { restaurantId, isActive: true },
          select: { id: true, name: true },
          orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
        });
        const destinations: KotDestination[] = [
          ...(settings.dispatchKitchenEnabled ? (['KITCHEN'] as const) : []),
          ...(settings.dispatchBarEnabled ? (['BAR'] as const) : []),
        ];
        const tickets =
          destinations.length === 0
            ? []
            : await tx.kot.findMany({
                where: {
                  restaurantId,
                  voidedAt: null,
                  status: { in: [...ACTIVE_KOT_STATUSES] },
                  destination: { in: destinations },
                },
                select: dispatchTicketSelect,
                orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
              });
        return { settings, sections, tickets };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }

  private readDispatchSettings(
    tx: Prisma.TransactionClient,
    restaurantId: string,
  ): Promise<DispatchSettingsRecord> {
    return tx.restaurant.findUniqueOrThrow({
      where: { id: restaurantId },
      select: dispatchSettingsSelect,
    });
  }

  private async recordPreparationEvent(
    tx: Prisma.TransactionClient,
    restaurantId: string,
    recordedByUserId: string,
    ticket: KotQueueRecord,
    action: string,
    reason?: string,
  ): Promise<void> {
    await tx.preparationEvent.create({
      data: {
        restaurantId,
        kotId: ticket.id,
        recordedByUserId,
        action,
        status: ticket.status,
        version: ticket.controlVersion,
        acceptedAt: ticket.acceptedAt,
        heldAt: ticket.heldAt,
        holdReason: ticket.holdReason,
        isPriority: ticket.isPriority,
        targetSeconds: ticket.targetSeconds,
        reason,
        // Capture time after the row locks; transaction-start timestamps can precede
        // an earlier version committed by another operator while this writer waited.
        createdAt: new Date(),
      },
    });
  }

  /** The first change to a ticket also records the state it started from. */
  private async recordBaseline(
    tx: Prisma.TransactionClient,
    restaurantId: string,
    userId: string,
    ticket: KotQueueRecord,
  ): Promise<void> {
    if (!(await tx.preparationEvent.count({ where: { restaurantId, kotId: ticket.id } }))) {
      await this.recordPreparationEvent(tx, restaurantId, userId, ticket, 'BASELINE');
    }
  }

  /**
   * Writes new quantities for some lines of a locked ticket (REST-182). Line and ticket statuses are
   * worked out from them, so everything that reads a ticket's status keeps working.
   */
  private async applyItemChanges(
    tx: Prisma.TransactionClient,
    restaurantId: string,
    userId: string,
    ticket: KotQueueRecord,
    changes: readonly KotItemChange[],
    event: { action: string; reason: string },
  ): Promise<AppliedItems> {
    const id = ticket.id;
    const now = new Date();
    await this.recordBaseline(tx, restaurantId, userId, ticket);
    const items = ticket.items.map((item) => ({ ...item }));
    for (const change of changes) {
      const item = items.find((line) => line.id === change.id);
      if (!item) throw new Error(`KOT item ${change.id} is not on ticket ${id}`);
      item.readyQuantity = change.readyQuantity ?? item.readyQuantity;
      item.servedQuantity = change.servedQuantity ?? item.servedQuantity;
      Object.assign(item, settledLine(item, change.start || item.status !== 'PENDING', now));
      await tx.kotItem.update({
        where: { id: item.id, kot: { id, restaurantId } },
        data: {
          readyQuantity: item.readyQuantity,
          servedQuantity: item.servedQuantity,
          status: item.status,
          readyAt: item.readyAt,
        },
      });
    }
    const status = rollUpStatus(items);
    await tx.kot.update({
      where: { id, restaurantId },
      data: {
        status,
        completedAt: status === 'COMPLETED' ? now : null,
        readyAt: earliestReadyAt(items),
        ...(changes.some(({ start }) => start) && !ticket.acceptedAt ? { acceptedAt: now } : {}),
        controlVersion: { increment: 1 },
      },
    });
    const roundReady = status === 'READY' && (await this.stampReadyRound(tx, restaurantId, ticket));
    const record = await tx.kot.findFirstOrThrow({
      where: { id, restaurantId },
      select: kotQueueSelect,
    });
    await this.recordPreparationEvent(
      tx,
      restaurantId,
      userId,
      record,
      event.action,
      event.reason.slice(0, 255),
    );
    return { record, roundReady };
  }

  /**
   * The guest hears "Your food is ready" only when every ticket of the round is Ready, so "Guest
   * notified · h:mm pm" is stamped on all of them at that moment. True when it was stamped now.
   */
  private async stampReadyRound(
    tx: Prisma.TransactionClient,
    restaurantId: string,
    ticket: KotQueueRecord,
  ): Promise<boolean> {
    const qrRoundId = ticket.qrRound ? ticket.qrRoundId : null;
    if (!qrRoundId) return false;
    const waiting = await tx.kot.count({
      where: {
        restaurantId,
        qrRoundId,
        voidedAt: null,
        status: { in: ['PENDING', 'PREPARING'] },
      },
    });
    if (waiting > 0) return false;
    const { count } = await tx.kot.updateMany({
      where: { restaurantId, qrRoundId, guestNotifiedAt: null },
      data: { guestNotifiedAt: new Date() },
    });
    return count > 0;
  }

  private async readNextServingGroup(
    tx: Prisma.TransactionClient,
    restaurantId: string,
    orderId: string,
  ): Promise<NextServingGroup> {
    const { items } = await tx.order.findFirstOrThrow({
      where: { id: orderId, restaurantId },
      select: servingStateSelect,
    });
    return nextServingGroup(items.flatMap(({ kotItems }) => kotItems));
  }

  private async startServingGroup(
    tx: Prisma.TransactionClient,
    restaurantId: string,
    orderId: string,
    servingGroup: number,
    userId: string,
  ): Promise<KotQueueRecord[]> {
    const waiting: Prisma.KotItemWhereInput = { servingGroup, calledAt: null };
    const tickets = await tx.kot.findMany({
      where: { orderId, restaurantId, voidedAt: null, items: { some: waiting } },
      select: kotQueueSelect,
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    await tx.kotItem.updateMany({
      where: { ...waiting, kot: { orderId, restaurantId } },
      data: { calledAt: new Date() },
    });
    await tx.order.update({ where: { id: orderId, restaurantId }, data: { servingGroup } });
    const started: KotQueueRecord[] = [];
    for (const ticket of tickets) {
      // A ticket whose dishes in this group were all voided has nothing to start.
      if (
        !ticket.items.some(
          (item) =>
            item.servingGroup === servingGroup &&
            item.calledAt === null &&
            activeQuantity(item) > 0,
        )
      ) {
        continue;
      }
      await this.recordBaseline(tx, restaurantId, userId, ticket);
      const updated = await tx.kot.update({
        where: { id: ticket.id, restaurantId },
        data: { controlVersion: { increment: 1 } },
        select: kotQueueSelect,
      });
      await this.recordPreparationEvent(
        tx,
        restaurantId,
        userId,
        updated,
        'GROUP_START',
        `Serve ${groupOrdinal(servingGroup)}`,
      );
      started.push(updated);
    }
    return started;
  }

  async preparationHistory(restaurantId: string, kotId: string, query: PreparationHistoryQuery) {
    return this.prisma.$transaction(
      async (tx) => {
        const kot = await tx.kot.findFirst({
          where: { id: kotId, restaurantId },
          select: { id: true },
        });
        if (!kot) return null;
        const where = { restaurantId, kotId };
        const [items, total] = await Promise.all([
          tx.preparationEvent.findMany({
            where,
            orderBy: [{ version: 'desc' }, { id: 'desc' }],
            skip: (query.page - 1) * query.pageSize,
            take: query.pageSize,
            include: { recordedBy: { select: { id: true, name: true } } },
          }),
          tx.preparationEvent.count({ where }),
        ]);
        return { items, total };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }

  findById(restaurantId: string, orderId: string): Promise<OrderRecord | null> {
    return this.prisma.order.findFirst({
      where: { id: orderId, restaurantId },
      select: orderSelect,
    });
  }

  /** All opening paths lock the same table before reading or inserting its open order. */
  withLockedTable(
    restaurantId: string,
    tableId: string,
    reservationId: string,
    open: (context: OrderOpeningContext) => Promise<OrderRecord>,
  ): Promise<OrderRecord> {
    return this.prisma.$transaction(async (tx) => {
      // Match reservation editing's lock order: reservation first, then table.
      await tx.$queryRaw`SELECT id FROM reservations WHERE id = ${reservationId}::uuid AND restaurant_id = ${restaurantId}::uuid FOR UPDATE`;
      const links = await tx.reservationTable.findMany({
        where: { restaurantId, reservationId },
        select: { tableId: true },
      });
      const secondaryTableIds = links.map((link) => link.tableId);
      await lockTables(tx, restaurantId, [tableId, ...secondaryTableIds]);

      const table = await tx.restaurantTable.findFirst({
        where: { id: tableId, restaurantId },
        select: {
          id: true,
          isActive: true,
          mergedIntoTableId: true,
          currentStatus: { select: { code: true } },
        },
      });
      const secondaryTables = await tx.restaurantTable.findMany({
        where: { restaurantId, id: { in: secondaryTableIds } },
        select: {
          id: true,
          tableNumber: true,
          mergedIntoTableId: true,
          currentStatus: { select: { code: true } },
        },
        orderBy: { tableNumber: 'asc' },
      });
      const reservation = await tx.reservation.findFirst({
        where: { id: reservationId, restaurantId },
        select: { id: true, tableId: true, status: true, partySize: true, reservationAt: true },
      });
      const reservationGraceMinutes = await findReservationGraceMinutes(tx, restaurantId);
      const existingOrder = await tx.order.findFirst({
        where: {
          restaurantId,
          OR: [{ tableId }, { reservationId }],
          status: { in: ['OPEN', 'SUBMITTED'] },
        },
        select: orderSelect,
        orderBy: [{ openedAt: 'asc' }, { id: 'asc' }],
      });

      return open({
        table,
        secondaryTables,
        reservation,
        reservationGraceMinutes,
        existingOrder,
        findOpenVisit: (openVisitTableId) => findOpenVisit(tx, restaurantId, openVisitTableId),
        claimVisit: async (attach) => {
          await claimOpenVisit(tx, { restaurantId, tableId, reservationId, attach });
          return attach.orderId
            ? tx.order.findFirstOrThrow({
                where: { id: attach.orderId, restaurantId },
                select: orderSelect,
              })
            : null;
        },
        create: async (details) =>
          tx.order.create({
            data: {
              restaurantId,
              tableId,
              ...details,
              businessDate: toDateOnly(
                await resolveBusinessDate(tx, restaurantId, details.openedAt),
              ),
            },
            select: orderSelect,
          }),
        seatAndOccupy: async () => {
          if (reservation?.status === 'BOOKED') {
            await tx.reservation.update({
              where: { id: reservation.id, restaurantId },
              data: { status: 'SEATED' },
            });
          }
          await setTableLifecycleStatus(tx, restaurantId, tableId, 'OCCUPIED');
          await linkMergedTables(tx, restaurantId, tableId, secondaryTableIds);
          for (const secondaryTableId of secondaryTableIds) {
            await setTableLifecycleStatus(tx, restaurantId, secondaryTableId, 'OCCUPIED');
          }
        },
      });
    });
  }

  findCompletedPaidOrder(restaurantId: string, orderId: string): Promise<OrderRecord | null> {
    return this.prisma.order.findFirst({
      where: {
        id: orderId,
        restaurantId,
        status: 'COMPLETED',
        // Paid in full, or split and every guest has paid (the order then completes).
        bills: {
          some: {
            parentBillId: null,
            OR: [
              { status: 'PAID', payments: { some: { status: 'COMPLETED' } } },
              { status: 'SPLIT' },
            ],
          },
        },
      },
      select: orderSelect,
    });
  }
}
