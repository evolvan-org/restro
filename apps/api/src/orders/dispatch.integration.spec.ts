import { ConflictException, NotFoundException } from '@nestjs/common';
import type { KotDestination } from '@rms/api-contract';

import type { Actor } from '../common/auth/authenticated-request';
import { PrismaService } from '../common/database/prisma.service';
import type { NotificationsService } from '../notifications/notifications.service';
import type { QrRealtimePublisher } from '../notifications/qr-realtime.publisher';
import type { StockConsumptionService } from '../stock/stock-consumption.service';
import type { ThermalPrintingService } from '../thermal-printing/thermal-printing.service';
import { OrdersRepository } from './orders.repository';
import { OrdersService } from './orders.service';

const databaseUrl = process.env.RESERVATION_TEST_DATABASE_URL;
const describeWithPostgres = databaseUrl ? describe : describe.skip;

describeWithPostgres('Order dispatch in PostgreSQL (REST-180)', () => {
  const prisma = new PrismaService({ datasourceUrl: databaseUrl });
  const service = new OrdersService(
    new OrdersRepository(prisma),
    { ticketReady: jest.fn(), nextGroupReminder: jest.fn() } as unknown as NotificationsService,
    { publish: jest.fn() } as unknown as QrRealtimePublisher,
    {} as ThermalPrintingService,
    {} as StockConsumptionService,
  );

  const restaurants: string[] = [];
  let actor: Actor;
  let orderId: string;
  let orderItemId: string;
  let kitchen: string;
  let bar: string;

  async function createRestaurant(): Promise<{
    actor: Actor;
    orderId: string;
    orderItemId: string;
  }> {
    const { id: restaurantId } = await prisma.restaurant.create({
      data: { name: 'REST-180', dispatchKitchenEnabled: true, dispatchBarEnabled: true },
    });
    restaurants.push(restaurantId);
    const role = await prisma.role.create({ data: { restaurantId, name: 'Owner', isOwner: true } });
    const user = await prisma.user.create({
      data: { restaurantId, roleId: role.id, name: 'Owner', email: `${restaurantId}@example.test` },
    });
    const section = await prisma.diningSection.create({ data: { restaurantId, name: 'Floor' } });
    const status = await prisma.tableStatus.create({
      data: { restaurantId, code: 'OCCUPIED', name: 'Occupied' },
    });
    const table = await prisma.restaurantTable.create({
      data: {
        restaurantId,
        sectionId: section.id,
        tableNumber: '12',
        capacity: 4,
        currentStatusId: status.id,
        captainUserId: user.id,
      },
    });
    const order = await prisma.order.create({
      data: {
        restaurantId,
        tableId: table.id,
        createdByUserId: user.id,
        status: 'SUBMITTED',
        openedAt: new Date(),
        businessDate: new Date('2026-12-24'),
      },
    });
    const category = await prisma.menuCategory.create({
      data: { restaurantId, name: 'Mains', categoryType: 'FOOD' },
    });
    const menuItem = await prisma.menuItem.create({
      data: { restaurantId, categoryId: category.id, name: 'Dal', itemType: 'FOOD', price: 100 },
    });
    const orderItem = await prisma.orderItem.create({
      data: { orderId: order.id, menuItemId: menuItem.id, quantity: 2, unitPrice: 100 },
    });
    return {
      orderItemId: orderItem.id,
      orderId: order.id,
      actor: {
        restaurantId,
        userId: user.id,
        roleId: role.id,
        role: 'Owner',
        isOwner: true,
        permissions: [],
        emailVerifiedAt: null,
        features: [],
        subscription: null,
      },
    };
  }

  async function createTicket(kotNumber: string, destination: KotDestination): Promise<string> {
    const kot = await prisma.kot.create({
      data: {
        restaurantId: actor.restaurantId,
        orderId,
        createdByUserId: actor.userId,
        kotNumber,
        destination,
        status: 'PREPARING',
        items: {
          create: { orderItemId, quantity: 1, status: 'PREPARING', calledAt: new Date() },
        },
      },
    });
    return kot.id;
  }

  const itemOf = (kotId: string) => prisma.kotItem.findFirstOrThrow({ where: { kotId } });
  /** The slip for some tickets, one dish each. */
  const slip = async (...kotIds: string[]) => ({
    orderId,
    items: await Promise.all(
      kotIds.map(async (kotId) => ({ kotItemId: (await itemOf(kotId)).id, quantity: 1 })),
    ),
  });

  const markReady = async (id: string) =>
    service.updateKotItems(actor, id, {
      action: 'READY',
      items: [{ id: (await itemOf(id)).id, expectedReadyQuantity: 0, readyQuantity: 1 }],
    });
  const statuses = async () =>
    (await prisma.kot.findMany({ where: { orderId }, orderBy: { kotNumber: 'asc' } })).map(
      ({ status }) => status,
    );

  beforeEach(async () => {
    ({ actor, orderId, orderItemId } = await createRestaurant());
    kitchen = await createTicket('KOT-000001', 'KITCHEN');
    bar = await createTicket('KOT-000002', 'BAR');
  });

  afterEach(async () => {
    const where = { restaurantId: { in: restaurants.splice(0) } };
    await prisma.$transaction([
      prisma.preparationEvent.deleteMany({ where }),
      prisma.kot.deleteMany({ where }),
      prisma.order.deleteMany({ where }),
      prisma.menuItem.deleteMany({ where }),
      prisma.menuCategory.deleteMany({ where }),
      prisma.restaurantTable.deleteMany({ where }),
      prisma.tableStatus.deleteMany({ where }),
      prisma.diningSection.deleteMany({ where }),
      prisma.user.deleteMany({ where }),
      prisma.restaurant.deleteMany({ where: { id: where.restaurantId } }),
    ]);
  });

  afterAll(() => prisma.$disconnect());

  it('records when a ticket became ready and shows it on the board', async () => {
    const before = Date.now();
    await markReady(kitchen);
    const { readyAt } = await prisma.kot.findUniqueOrThrow({ where: { id: kitchen } });
    expect(readyAt?.getTime()).toBeGreaterThanOrEqual(before);

    const board = await service.dispatchBoard(actor);
    expect(board.ready).toEqual([
      expect.objectContaining({
        orderId,
        captainName: 'Owner',
        readySince: readyAt?.toISOString(),
        tickets: [expect.objectContaining({ id: kitchen })],
      }),
    ]);
    expect(board.cooking).toEqual([expect.objectContaining({ kotId: bar, orderId })]);
  });

  it('leaves out stations that do not use dispatch', async () => {
    await prisma.restaurant.update({
      where: { id: actor.restaurantId },
      data: { dispatchBarEnabled: false },
    });
    await markReady(kitchen);
    await markReady(bar);
    const board = await service.dispatchBoard(actor);
    expect(board.ready[0]?.tickets.map(({ id }) => id)).toEqual([kitchen]);
    expect(board.cooking).toEqual([]);
  });

  it('sends the whole slip and records who sent each ticket', async () => {
    await markReady(kitchen);
    await markReady(bar);
    await service.sendDispatch(actor, await slip(kitchen, bar));

    expect(await statuses()).toEqual(['COMPLETED', 'COMPLETED']);
    for (const kotId of [kitchen, bar]) {
      const events = await prisma.preparationEvent.findMany({
        where: { kotId },
        orderBy: { version: 'asc' },
      });
      expect(events.map(({ action, status }) => [action, status])).toEqual([
        ['BASELINE', 'PREPARING'],
        ['ITEM_READY', 'READY'],
        ['ITEM_SERVED', 'COMPLETED'],
      ]);
      expect(events.at(-1)?.recordedByUserId).toBe(actor.userId);
    }
    expect((await service.dispatchBoard(actor)).ready).toEqual([]);
  });

  it('lets only one of two people send the same slip', async () => {
    await markReady(kitchen);
    await markReady(bar);
    const results = await Promise.allSettled([
      service.sendDispatch(actor, await slip(kitchen, bar)),
      service.sendDispatch(actor, await slip(bar, kitchen)),
    ]);
    const refused = results.filter((result) => result.status === 'rejected');
    expect(refused).toHaveLength(1);
    expect(refused[0]?.reason).toBeInstanceOf(ConflictException);
    expect(
      await prisma.preparationEvent.count({
        where: { status: 'COMPLETED', kotId: { in: [kitchen, bar] } },
      }),
    ).toBe(2);
  });

  it('sends nothing when one ticket is not ready', async () => {
    await markReady(kitchen);
    await expect(service.sendDispatch(actor, await slip(kitchen, bar))).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(await statuses()).toEqual(['READY', 'PREPARING']);
  });

  it("hides another restaurant's order", async () => {
    await markReady(kitchen);
    const other = await createRestaurant();
    await expect(service.sendDispatch(other.actor, await slip(kitchen))).rejects.toBeInstanceOf(
      NotFoundException,
    );
    // An order of the caller's own does not open up someone else's ticket either.
    await expect(
      service.sendDispatch(other.actor, { ...(await slip(kitchen)), orderId: other.orderId }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect((await service.dispatchBoard(other.actor)).ready).toEqual([]);
    expect(await statuses()).toEqual(['READY', 'PREPARING']);
  });
});
