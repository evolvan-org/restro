import { ConflictException, NotFoundException } from '@nestjs/common';

import type { Actor } from '../common/auth/authenticated-request';
import { PrismaService } from '../common/database/prisma.service';
import type { NotificationsService } from '../notifications/notifications.service';
import type { QrRealtimePublisher } from '../notifications/qr-realtime.publisher';
import { StockConsumptionService } from '../stock/stock-consumption.service';
import type { ThermalPrintingService } from '../thermal-printing/thermal-printing.service';
import { VoidsRepository } from '../voids/voids.repository';
import { OrdersRepository } from './orders.repository';
import { OrdersService } from './orders.service';

const databaseUrl = process.env.RESERVATION_TEST_DATABASE_URL;
const describeWithPostgres = databaseUrl ? describe : describe.skip;

describeWithPostgres('Serving groups in PostgreSQL (REST-182)', () => {
  const prisma = new PrismaService({ datasourceUrl: databaseUrl });
  const notifications = {
    ticketSent: jest.fn(),
    ticketReady: jest.fn(),
    nextGroupReminder: jest.fn(),
  };
  const printing = { scheduleAutomatic: jest.fn(), printGroupSlips: jest.fn() };
  const service = new OrdersService(
    new OrdersRepository(prisma),
    notifications as unknown as NotificationsService,
    { publish: jest.fn() } as unknown as QrRealtimePublisher,
    printing as unknown as ThermalPrintingService,
    new StockConsumptionService(),
  );
  const voids = new VoidsRepository(prisma);

  const restaurants: string[] = [];
  let actor: Actor;
  let orderId: string;
  let menuItemId: string;

  async function createRestaurant() {
    const { id: restaurantId } = await prisma.restaurant.create({ data: { name: 'REST-182' } });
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
      },
    });
    const category = await prisma.menuCategory.create({
      data: { restaurantId, name: 'Food', categoryType: 'FOOD' },
    });
    const menuItem = await prisma.menuItem.create({
      data: { restaurantId, categoryId: category.id, name: 'Dish', itemType: 'FOOD', price: 100 },
    });
    const order = await prisma.order.create({
      data: {
        restaurantId,
        tableId: table.id,
        createdByUserId: user.id,
        status: 'OPEN',
        openedAt: new Date(),
        businessDate: new Date('2026-12-28'),
      },
    });
    return {
      orderId: order.id,
      menuItemId: menuItem.id,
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
      } satisfies Actor,
    };
  }

  /** Adds an unsent line to the order and returns its id. */
  async function add(name: string, servingGroup: number, quantity = 1): Promise<string> {
    const { id } = await prisma.orderItem.create({
      data: {
        orderId,
        menuItemId,
        nameSnapshot: name,
        itemTypeSnapshot: 'FOOD',
        quantity,
        unitPrice: 100,
        sentQuantity: 0,
        servingGroup,
      },
    });
    return id;
  }

  const kotItem = (orderItemId: string) =>
    prisma.kotItem.findFirstOrThrow({ where: { orderItemId }, include: { kot: true } });

  async function cook(orderItemId: string): Promise<void> {
    const { id, kotId } = await kotItem(orderItemId);
    await service.updateKotItems(actor, kotId, { action: 'START', itemIds: [id] });
  }

  async function serve(orderItemId: string): Promise<void> {
    const { id, kotId, quantity } = await kotItem(orderItemId);
    await service.updateKotItems(actor, kotId, {
      action: 'READY',
      items: [{ id, expectedReadyQuantity: 0, readyQuantity: quantity }],
    });
    await service.updateKotItems(actor, kotId, { action: 'SERVE', items: [{ id, quantity }] });
  }

  const start = (expectedGroup: number) =>
    service.startNextGroup(actor, orderId, { expectedGroup });
  const move = (orderItemId: string, servingGroup: number) =>
    service.arrangeServingGroups(actor, orderId, { items: [{ orderItemId, servingGroup }] });

  beforeEach(async () => {
    jest.clearAllMocks();
    ({ actor, orderId, menuItemId } = await createRestaurant());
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

  it('takes an order through three groups on one ticket', async () => {
    const [soup, naan, cake] = [
      await add('Soup', 1),
      await add('Naan', 2, 6),
      await add('Cake', 3),
    ];
    const { kots, order } = await service.fire(actor, orderId);
    expect(kots).toHaveLength(1);
    expect(order.nextServingGroup).toEqual({ group: 2, itemCount: 1, reminder: false });

    // A later group is on the ticket but can't be started, and uses no stock yet.
    await expect(cook(naan)).rejects.toBeInstanceOf(ConflictException);
    await cook(soup);
    expect((await kotItem(soup)).stockDeductedAt).not.toBeNull();
    expect((await kotItem(naan)).stockDeductedAt).toBeNull();

    await serve(soup);
    expect((await kotItem(soup)).kot.status).toBe('PREPARING');
    expect(notifications.nextGroupReminder).toHaveBeenCalledTimes(1);

    const second = await start(2);
    expect(second).toMatchObject({ servingGroup: 2, nextServingGroup: { group: 3 } });
    expect(printing.printGroupSlips).toHaveBeenCalledWith(
      actor.restaurantId,
      [expect.objectContaining({ id: kots[0]?.id })],
      2,
    );
    await cook(naan);
    await serve(naan);
    await start(3);
    await cook(cake);
    await serve(cake);

    const { kot } = await kotItem(cake);
    expect(kot).toMatchObject({ status: 'COMPLETED', readyAt: null });
    expect(kot.completedAt).not.toBeNull();
    // Nothing waited after the last group, so there was one reminder per waiting group.
    expect(notifications.nextGroupReminder).toHaveBeenCalledTimes(2);
  });

  it('starts one group when two people tap Start together', async () => {
    await add('Soup', 1);
    await add('Naan', 2);
    await add('Cake', 3);
    await service.fire(actor, orderId);
    const results = await Promise.allSettled([start(2), start(2)]);
    const refused = results.filter((result) => result.status === 'rejected');
    expect(refused).toHaveLength(1);
    expect(refused[0]?.reason).toBeInstanceOf(ConflictException);
    const order = await prisma.order.findUniqueOrThrow({ where: { id: orderId } });
    expect(order.servingGroup).toBe(2);
  });

  it('skips empty groups', async () => {
    await add('Soup', 1);
    const cake = await add('Cake', 3);
    await service.fire(actor, orderId);
    await start(3);
    expect((await kotItem(cake)).calledAt).not.toBeNull();
  });

  it('moves a dish until the kitchen starts it', async () => {
    const soup = await add('Soup', 1);
    const cake = await add('Cake', 3);
    await service.fire(actor, orderId);

    await move(cake, 1);
    expect(await kotItem(cake)).toMatchObject({ servingGroup: 1, calledAt: expect.any(Date) });
    await move(cake, 2);
    expect(await kotItem(cake)).toMatchObject({ servingGroup: 2, calledAt: null });

    await cook(soup);
    await expect(move(soup, 2)).rejects.toBeInstanceOf(ConflictException);
    expect((await kotItem(soup)).servingGroup).toBe(1);
  });

  it('starts a second send straight away once everything was served', async () => {
    const soup = await add('Soup', 1);
    await service.fire(actor, orderId);

    // The soup is still cooking, so the mains wait for the captain.
    const main = await add('Main', 2);
    await service.fire(actor, orderId);
    expect((await kotItem(main)).calledAt).toBeNull();

    await cook(soup);
    await serve(soup);
    await start(2);
    await cook(main);
    await serve(main);

    const [tea, cake] = [await add('Tea', 2), await add('Cake', 3)];
    const { order } = await service.fire(actor, orderId);
    expect((await kotItem(tea)).calledAt).not.toBeNull();
    expect((await kotItem(cake)).calledAt).toBeNull();
    expect(order.nextServingGroup).toEqual({ group: 3, itemCount: 1, reminder: false });
  });

  it('completes a served ticket when its last waiting dish is voided', async () => {
    const soup = await add('Soup', 1);
    const cake = await add('Cake', 3);
    await service.fire(actor, orderId);
    await cook(soup);
    await serve(soup);

    const waiting = await kotItem(cake);
    await voids.withLockedOrder(actor.restaurantId, orderId, async (context) => {
      await context.addKotItemVoided(waiting.id, 1, waiting.status);
      await context.settleTickets([waiting.kotId]);
    });
    expect((await kotItem(soup)).kot).toMatchObject({ status: 'COMPLETED', voidedAt: null });
  });

  it('keeps a ticket started when its started dish is voided and a group waits', async () => {
    const soup = await add('Soup', 1);
    await add('Cake', 3);
    await service.fire(actor, orderId);
    await cook(soup);

    const started = await kotItem(soup);
    await voids.withLockedOrder(actor.restaurantId, orderId, async (context) => {
      await context.addKotItemVoided(started.id, 1, started.status);
      await context.settleTickets([started.kotId]);
    });
    // PENDING would let the whole order be voided, along with a dish the guest still pays for.
    expect((await kotItem(soup)).kot).toMatchObject({ status: 'PREPARING', voidedAt: null });
    expect(await start(3)).toMatchObject({ kitchenStarted: true });
  });

  it('lowers the ready count when a ready unit is voided', async () => {
    const naan = await add('Naan', 1, 6);
    await service.fire(actor, orderId);
    await cook(naan);
    const { id, kotId } = await kotItem(naan);
    await service.updateKotItems(actor, kotId, {
      action: 'READY',
      items: [{ id, expectedReadyQuantity: 0, readyQuantity: 2 }],
    });
    await voids.withLockedOrder(actor.restaurantId, orderId, async (context) => {
      await context.addKotItemVoided(id, 2, 'READY');
      await context.settleTickets([kotId]);
    });
    const line = await kotItem(naan);
    expect(line).toMatchObject({ readyQuantity: 0, readyAt: null, status: 'PREPARING' });
    expect(line.kot).toMatchObject({ status: 'PREPARING', readyAt: null });
  });

  it("hides another restaurant's order", async () => {
    const soup = await add('Soup', 1);
    await add('Cake', 2);
    await service.fire(actor, orderId);
    const other = await createRestaurant();
    await expect(
      service.startNextGroup(other.actor, orderId, { expectedGroup: 2 }),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      service.arrangeServingGroups(other.actor, orderId, {
        items: [{ orderItemId: soup, servingGroup: 2 }],
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
    // The other restaurant's own order doesn't open up this one's dishes either.
    await expect(
      service.arrangeServingGroups(other.actor, other.orderId, {
        items: [{ orderItemId: soup, servingGroup: 2 }],
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});
