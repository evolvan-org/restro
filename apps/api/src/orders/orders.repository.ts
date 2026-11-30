import { Injectable } from '@nestjs/common';
import type {
  CaptainOrderView,
  KotDestination,
  KotQueueQuery,
  KotStatus,
  OrderListQuery,
} from '@rms/api-contract';
import { Prisma } from '@rms/db';

import { INVENTORY_LOCK_WAITER_TIMEOUT_MS } from '../common/database/inventory-lock';
import { createKotTickets } from '../common/database/kot-tickets';
import { type MenuSetupRecord, menuSetupSelect } from '../common/database/menu-setup';
import { PrismaService } from '../common/database/prisma.service';
import { setTableLifecycleStatus } from '../common/database/table-lifecycle';

const orderSelect = {
  id: true,
  tableId: true,
  table: { select: { id: true, tableNumber: true } },
  reservationId: true,
  createdByUserId: true,
  status: true,
  notes: true,
  openedAt: true,
  completedAt: true,
  createdAt: true,
  updatedAt: true,
  kots: { select: { status: true } },
  items: {
    select: {
      id: true,
      menuItemId: true,
      variantId: true,
      variantName: true,
      kotItems: { select: { quantity: true } },
      menuItem: { select: { name: true, itemType: true } },
      quantity: true,
      unitPrice: true,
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
  createdAt: true,
  items: {
    select: {
      id: true,
      orderItemId: true,
      quantity: true,
      status: true,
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

const kotQueueSelect = {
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
          section: { select: { id: true, name: true } },
        },
      },
    },
  },
} satisfies Prisma.KotSelect;

const captainOrderSelect = {
  id: true,
  status: true,
  openedAt: true,
  completedAt: true,
  table: { select: { id: true, tableNumber: true } },
  bill: { select: { billNumber: true, status: true, totalAmount: true } },
  kots: { select: { status: true } },
  items: {
    select: {
      quantity: true,
      unitPrice: true,
      status: true,
      variantName: true,
      menuItem: { select: { name: true } },
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  },
} satisfies Prisma.OrderSelect;

const orderListSelect = {
  ...captainOrderSelect,
  table: {
    select: { id: true, tableNumber: true, captain: { select: { id: true, name: true } } },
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

type NewOrder = {
  createdByUserId: string;
  reservationId: string | null;
  status: 'OPEN';
  openedAt: Date;
};

export type OrderOpeningContext = {
  table: { id: string; isActive: boolean; currentStatus: { code: string } } | null;
  reservation: { id: string; tableId: string | null; status: string } | null;
  existingOrder: OrderRecord | null;
  create: (details: NewOrder) => Promise<OrderRecord>;
  seatAndOccupy: () => Promise<void>;
};

export type LockedOrderContext = {
  order: Pick<OrderRecord, 'id' | 'status'> | null;
  findMenuItem: (id: string) => Promise<
    | (MenuSetupRecord & {
        id: string;
        name: string;
        price: Prisma.Decimal;
        isAvailable: boolean;
        variants: { id: string; name: string; price: Prisma.Decimal }[];
      })
    | null
  >;
  findItem: (id: string) => Promise<{
    id: string;
    status: OrderRecord['items'][number]['status'];
    quantity: number;
    kotItems: { quantity: number }[];
  } | null>;
  findMergeableItem: (match: {
    menuItemId: string;
    variantId: string | null;
    specialInstructions: string | null;
    unitPrice: Prisma.Decimal;
  }) => Promise<{ id: string; quantity: number } | null>;
  add: (data: {
    menuItemId: string;
    variantId: string | null;
    variantName: string | null;
    quantity: number;
    specialInstructions: string | null;
    unitPrice: Prisma.Decimal;
  }) => Promise<string>;
  update: (
    id: string,
    data: { quantity: number } | { specialInstructions: string | null },
  ) => Promise<void>;
  cancel: (id: string) => Promise<void>;
  findActiveItems: () => Promise<
    {
      id: string;
      quantity: number;
      kotItems: { quantity: number }[];
      menuItem: { itemType: 'FOOD' | 'BAR' };
    }[]
  >;
  createKots: (
    createdByUserId: string,
    groups: {
      destination: 'KITCHEN' | 'BAR';
      items: { orderItemId: string; quantity: number }[];
    }[],
  ) => Promise<KotRecord[]>;
  submit: () => Promise<void>;
  refresh: () => Promise<OrderRecord>;
};

export type LockedKotContext = {
  kot: KotQueueRecord | null;
  /** The locking transaction, for writers that must commit with the status (sales deduction). */
  tx: Prisma.TransactionClient;
  /** Writes the KOT and every one of its items in this transaction; completedAt is stamped on COMPLETED. */
  setStatus: (status: KotStatus) => Promise<KotQueueRecord>;
};

@Injectable()
export class OrdersRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** Item edits and future KOT/lifecycle writers must lock the order before checking state. */
  withLockedOrder<T>(
    restaurantId: string,
    orderId: string,
    mutate: (context: LockedOrderContext) => Promise<T>,
  ): Promise<T> {
    return this.prisma.$transaction(
      async (tx) => {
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
              where: { id, restaurantId, isActive: true },
              select: {
                id: true,
                name: true,
                price: true,
                isAvailable: true,
                ...menuSetupSelect,
                variants: {
                  where: { isActive: true },
                  select: { id: true, name: true, price: true },
                },
              },
            }),
          findItem: async (id) => {
            await tx.$queryRaw`SELECT id FROM order_items WHERE id = ${id}::uuid AND order_id = ${orderId}::uuid FOR UPDATE`;
            return tx.orderItem.findFirst({
              where: { id, orderId, order: { restaurantId } },
              select: {
                id: true,
                status: true,
                quantity: true,
                kotItems: { select: { quantity: true } },
              },
            });
          },
          findMergeableItem: ({ menuItemId, variantId, specialInstructions, unitPrice }) =>
            tx.orderItem.findFirst({
              where: {
                orderId,
                order: { restaurantId },
                menuItemId,
                variantId,
                specialInstructions,
                unitPrice,
                status: 'ACTIVE',
              },
              select: { id: true, quantity: true },
              orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
            }),
          add: async (data) => {
            const item = await tx.orderItem.create({
              data: { ...data, orderId, status: 'ACTIVE' },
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
                kotItems: { select: { quantity: true } },
                menuItem: { select: { itemType: true } },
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
        timeout: 15_000,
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
      where: { restaurantId, destination, status: { in: [...statuses] } },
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
  ): Promise<T> {
    return this.prisma.$transaction(
      async (tx) => {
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
        return action({
          kot: ticket,
          tx,
          setStatus: async (status) => {
            await tx.kot.update({
              where: { id, restaurantId },
              data: { status, completedAt: status === 'COMPLETED' ? new Date() : null },
            });
            await tx.kotItem.updateMany({
              where: { kotId: id, kot: { restaurantId } },
              data: { status },
            });
            // The guest hears "Your food is on its way" only when every ticket of the round is
            // Ready, so "Guest notified · h:mm pm" is stamped on all of them at that moment.
            const roundId = ticket?.qrRound ? ticket.qrRoundId : null;
            if (status === 'READY' && roundId) {
              const waiting = await tx.kot.count({
                where: {
                  restaurantId,
                  qrRoundId: roundId,
                  status: { in: ['PENDING', 'PREPARING'] },
                },
              });
              if (waiting === 0) {
                await tx.kot.updateMany({
                  where: { restaurantId, qrRoundId: roundId, guestNotifiedAt: null },
                  data: { guestNotifiedAt: new Date() },
                });
              }
            }
            return tx.kot.findFirstOrThrow({ where: { id, restaurantId }, select: kotQueueSelect });
          },
        });
        // Leaving PENDING deducts recipe stock under the inventory lock, which may wait out an
        // inventory write.
      },
      { timeout: INVENTORY_LOCK_WAITER_TIMEOUT_MS },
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
      await tx.$queryRaw`SELECT id FROM restaurant_tables WHERE id = ${tableId}::uuid AND restaurant_id = ${restaurantId}::uuid FOR UPDATE`;

      const table = await tx.restaurantTable.findFirst({
        where: { id: tableId, restaurantId },
        select: { id: true, isActive: true, currentStatus: { select: { code: true } } },
      });
      const reservation = await tx.reservation.findFirst({
        where: { id: reservationId, restaurantId },
        select: { id: true, tableId: true, status: true },
      });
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
        reservation,
        existingOrder,
        create: (details) =>
          tx.order.create({
            data: { restaurantId, tableId, ...details },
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
        bill: { status: 'PAID', payments: { some: { status: 'COMPLETED' } } },
      },
      select: orderSelect,
    });
  }
}
