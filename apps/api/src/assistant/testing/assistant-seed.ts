import { randomUUID } from 'node:crypto';

import { SYSTEM_TABLE_STATUSES } from '@rms/db';
import type { Permission } from '@rms/permissions';

import type { Actor } from '../../common/auth/authenticated-request';
import type { PrismaService } from '../../common/database/prisma.service';

/** A small restaurant for the assistant's PostgreSQL integration specs. */
export type SeededRestaurant = {
  actor: Actor;
  tableIds: string[];
  dishIds: Record<string, string>;
  /** Creates a PAID bill on a new order at the given table. */
  paidOrder(options: {
    tableIndex?: number;
    paidAt: Date;
    lines: { dish: string; quantity: number; voided?: number; price: number }[];
    discount?: number;
    guestCount?: number;
    reservationId?: string;
    /** KOTs as lists of line indexes; each KOT gets one kot_item per listed line. */
    kots?: number[][];
  }): Promise<{ orderId: string; orderItemIds: string[] }>;
  reservation(options: {
    guestName?: string;
    phone?: string;
    createdAt: Date;
    reservationAt: Date;
    partySize?: number;
    status?: 'BOOKED' | 'SEATED' | 'COMPLETED' | 'CANCELLED' | 'NO_SHOW';
  }): Promise<{ id: string; guestId: string }>;
  qrGuestOnOrder(orderId: string, guestId: string): Promise<void>;
  waste(options: {
    item: string;
    cost: number;
    localDay: string;
    status?: 'LOGGED' | 'DISPUTED';
  }): Promise<void>;
  /** A void of one order line, as the KOT screen records it. */
  voidItem(options: {
    orderId: string;
    orderItemId: string;
    voidedAt: Date;
    quantity?: number;
    reason?: string;
    kotStatus?: 'PENDING' | 'PREPARING' | 'READY' | 'COMPLETED' | null;
    resolution?:
      | 'NOT_REQUIRED'
      | 'PENDING_RESOLUTION'
      | 'LOGGED_AS_WASTE'
      | 'SERVED_ELSEWHERE'
      | 'RETURNED_TO_STOCK'
      | 'GIVEN_TO_GUEST';
    chargedToGuest?: boolean;
    /** The combo component the voided KOT line made (its dish name). */
    componentDish?: string;
  }): Promise<void>;
  cleanup(): Promise<void>;
};

let counter = 0;

/** The seeded restaurant's business day (REST-131): Asia/Kolkata (+05:30) minus the 04:00 cutoff. */
function businessDateOf(at: Date): Date {
  const local = new Date(at.getTime() + (5.5 - 4) * 3_600_000);
  return new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()));
}

export async function seedRestaurant(
  prisma: PrismaService,
  options: { name?: string; owner?: boolean; permissions?: Permission[] } = {},
): Promise<SeededRestaurant> {
  const restaurant = await prisma.restaurant.create({
    data: { name: options.name ?? 'REST-156', timezone: 'Asia/Kolkata' },
  });
  const restaurantId = restaurant.id;
  const isOwner = options.owner ?? true;
  const role = await prisma.role.create({
    data: { restaurantId, name: isOwner ? 'Owner' : 'Custom', isOwner },
  });
  const user = await prisma.user.create({
    data: { restaurantId, roleId: role.id, name: 'Owner', email: `${restaurantId}@example.test` },
  });
  const actor: Actor = {
    restaurantId,
    userId: user.id,
    roleId: role.id,
    role: role.name,
    isOwner,
    permissions: options.permissions ?? [],
    emailVerifiedAt: null,
    features: [],
    subscription: null,
  };
  const section = await prisma.diningSection.create({ data: { restaurantId, name: 'Floor' } });
  const statuses = await prisma.tableStatus.createManyAndReturn({
    data: SYSTEM_TABLE_STATUSES.map((status) => ({ ...status, restaurantId, isSystem: true })),
  });
  const available = statuses.find((s) => s.code === 'AVAILABLE') ?? statuses[0]!;
  const tableIds: string[] = [];
  for (const number of ['T1', 'T2']) {
    const table = await prisma.restaurantTable.create({
      data: {
        restaurantId,
        sectionId: section.id,
        tableNumber: number,
        capacity: 4,
        currentStatusId: available.id,
      },
    });
    tableIds.push(table.id);
  }
  const category = await prisma.menuCategory.create({
    data: { restaurantId, name: 'Mains', categoryType: 'FOOD' },
  });
  const dishIds: Record<string, string> = {};
  for (const name of ['Dal Makhani', 'Butter Naan', 'Paneer Tikka']) {
    const dish = await prisma.menuItem.create({
      data: { restaurantId, categoryId: category.id, name, price: 100, itemType: 'FOOD' },
    });
    dishIds[name] = dish.id;
  }
  const wasteReason = await prisma.wasteReason.create({ data: { restaurantId, name: 'Spoiled' } });

  return {
    actor,
    tableIds,
    dishIds,
    async paidOrder(o) {
      const order = await prisma.order.create({
        data: {
          restaurantId,
          tableId: tableIds[o.tableIndex ?? 0]!,
          reservationId: o.reservationId,
          createdByUserId: user.id,
          status: 'COMPLETED',
          openedAt: o.paidAt,
          businessDate: businessDateOf(o.paidAt),
          guestCount: o.guestCount,
        },
      });
      const orderItemIds: string[] = [];
      let subtotal = 0;
      for (const line of o.lines) {
        const item = await prisma.orderItem.create({
          data: {
            orderId: order.id,
            menuItemId: dishIds[line.dish]!,
            quantity: line.quantity,
            voidedQuantity: line.voided ?? 0,
            unitPrice: line.price,
          },
        });
        orderItemIds.push(item.id);
        subtotal += (line.quantity - (line.voided ?? 0)) * line.price;
      }
      for (const lineIndexes of o.kots ?? []) {
        const kot = await prisma.kot.create({
          data: {
            restaurantId,
            orderId: order.id,
            createdByUserId: user.id,
            kotNumber: `K${++counter}`,
            destination: 'KITCHEN',
          },
        });
        for (const index of lineIndexes) {
          await prisma.kotItem.create({
            data: { kotId: kot.id, orderItemId: orderItemIds[index]!, quantity: 1 },
          });
        }
      }
      const discount = o.discount ?? 0;
      await prisma.bill.create({
        data: {
          restaurantId,
          orderId: order.id,
          generatedByUserId: user.id,
          billNumber: `B${++counter}`,
          subtotal,
          discountAmount: discount,
          gstAmount: 0,
          totalAmount: subtotal - discount,
          status: 'PAID',
          generatedAt: o.paidAt,
          paidAt: o.paidAt,
          businessDate: businessDateOf(o.paidAt),
        },
      });
      return { orderId: order.id, orderItemIds };
    },
    async reservation(o) {
      const guest = await prisma.guest.create({
        data: {
          restaurantId,
          guestName: o.guestName ?? 'Asha Verma',
          phoneNumber: o.phone ?? `+9198${String(++counter).padStart(8, '0')}`,
        },
      });
      const reservation = await prisma.reservation.create({
        data: {
          restaurantId,
          guestId: guest.id,
          createdByUserId: user.id,
          reservationAt: o.reservationAt,
          partySize: o.partySize ?? 2,
          status: o.status ?? 'BOOKED',
          createdAt: o.createdAt,
        },
      });
      return { id: reservation.id, guestId: guest.id };
    },
    async qrGuestOnOrder(orderId, guestId) {
      const session = await prisma.qrSession.create({
        data: { restaurantId, tableId: tableIds[0]!, orderId, status: 'CLOSED' },
      });
      await prisma.qrGuest.create({
        data: {
          restaurantId,
          sessionId: session.id,
          guestId,
          displayName: 'Guest',
          secretHash: randomUUID().replace(/-/g, ''),
        },
      });
    },
    async waste(o) {
      await prisma.wasteEntry.create({
        data: {
          restaurantId,
          loggedById: user.id,
          reasonId: wasteReason.id,
          reasonName: 'Spoiled',
          itemName: o.item,
          subject: 'INGREDIENT',
          quantity: 1,
          unit: 'KG',
          cost: o.cost,
          countedCost: o.cost,
          status: o.status ?? 'LOGGED',
          localDay: new Date(`${o.localDay}T00:00:00.000Z`),
        },
      });
    },
    async voidItem(o) {
      let kotItemId: string | undefined;
      let kotId: string | undefined;
      if (o.componentDish) {
        const kot = await prisma.kot.create({
          data: {
            restaurantId,
            orderId: o.orderId,
            createdByUserId: user.id,
            kotNumber: `K${++counter}`,
            destination: 'KITCHEN',
          },
        });
        const kotItem = await prisma.kotItem.create({
          data: {
            kotId: kot.id,
            orderItemId: o.orderItemId,
            quantity: o.quantity ?? 1,
            componentMenuItemId: dishIds[o.componentDish]!,
          },
        });
        kotId = kot.id;
        kotItemId = kotItem.id;
      }
      await prisma.kotItemVoid.create({
        data: {
          restaurantId,
          orderId: o.orderId,
          orderItemId: o.orderItemId,
          kotId,
          kotItemId,
          quantity: o.quantity ?? 1,
          kotStatusAtVoid: o.kotStatus === undefined ? 'COMPLETED' : o.kotStatus,
          reasonName: o.reason ?? 'Guest changed mind',
          voidedByUserId: user.id,
          voidedAt: o.voidedAt,
          resolutionStatus: o.resolution ?? 'PENDING_RESOLUTION',
          chargedToGuest: o.chargedToGuest ?? false,
        },
      });
    },
    async cleanup() {
      const id = restaurantId;
      await prisma.$transaction([
        prisma.$executeRaw`DELETE FROM qr_guests WHERE restaurant_id = ${id}::uuid`,
        prisma.$executeRaw`DELETE FROM qr_sessions WHERE restaurant_id = ${id}::uuid`,
        prisma.$executeRaw`DELETE FROM kot_item_voids WHERE restaurant_id = ${id}::uuid`,
        prisma.$executeRaw`DELETE FROM loss_flags WHERE restaurant_id = ${id}::uuid`,
        prisma.$executeRaw`DELETE FROM kot_items WHERE kot_id IN (SELECT id FROM kots WHERE restaurant_id = ${id}::uuid)`,
        prisma.$executeRaw`DELETE FROM kots WHERE restaurant_id = ${id}::uuid`,
        prisma.$executeRaw`DELETE FROM bills WHERE restaurant_id = ${id}::uuid`,
        prisma.$executeRaw`DELETE FROM order_items WHERE order_id IN (SELECT id FROM orders WHERE restaurant_id = ${id}::uuid)`,
        prisma.$executeRaw`DELETE FROM orders WHERE restaurant_id = ${id}::uuid`,
        prisma.$executeRaw`DELETE FROM reservations WHERE restaurant_id = ${id}::uuid`,
        prisma.$executeRaw`DELETE FROM guests WHERE restaurant_id = ${id}::uuid`,
        prisma.$executeRaw`DELETE FROM restaurant_tables WHERE restaurant_id = ${id}::uuid`,
        prisma.$executeRaw`DELETE FROM table_statuses WHERE restaurant_id = ${id}::uuid`,
        prisma.$executeRaw`DELETE FROM dining_sections WHERE restaurant_id = ${id}::uuid`,
        prisma.$executeRaw`DELETE FROM menu_items WHERE restaurant_id = ${id}::uuid`,
        prisma.$executeRaw`DELETE FROM menu_categories WHERE restaurant_id = ${id}::uuid`,
        prisma.$executeRaw`DELETE FROM waste_entries WHERE restaurant_id = ${id}::uuid`,
        prisma.$executeRaw`DELETE FROM stock_items WHERE restaurant_id = ${id}::uuid`,
        prisma.$executeRaw`DELETE FROM assistant_threads WHERE restaurant_id = ${id}::uuid`,
        prisma.$executeRaw`DELETE FROM ai_usage_events WHERE restaurant_id = ${id}::uuid`,
        prisma.$executeRaw`DELETE FROM users WHERE restaurant_id = ${id}::uuid`,
        prisma.$executeRaw`DELETE FROM roles WHERE restaurant_id = ${id}::uuid`,
        prisma.$executeRaw`DELETE FROM restaurants WHERE id = ${id}::uuid`,
      ]);
    },
  };
}
