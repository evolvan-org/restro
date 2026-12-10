import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { orderListQuerySchema, orderSchema } from '@rms/api-contract';
import { Prisma } from '@rms/db';
import { Permission } from '@rms/permissions';

import type { Actor } from '../common/auth/authenticated-request';
import type { NotificationsService } from '../notifications/notifications.service';
import type { QrRealtimePublisher } from '../notifications/qr-realtime.publisher';
import type { StockConsumptionService } from '../stock/stock-consumption.service';
import type { ThermalPrintingService } from '../thermal-printing/thermal-printing.service';
import type { CaptainOrderRecord, OrderListRecord, OrdersRepository } from './orders.repository';
import { OrdersService } from './orders.service';

const actor = { userId: 'captain-1', restaurantId: 'r1' } as unknown as Actor;
const D = (v: string): Prisma.Decimal => new Prisma.Decimal(v);

function record(overrides: Partial<CaptainOrderRecord> = {}): CaptainOrderRecord {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    status: 'SUBMITTED',
    openedAt: new Date('2026-11-24T10:00:00Z'),
    completedAt: null,
    table: { id: '22222222-2222-4222-8222-222222222222', tableNumber: 'T2', mergedTables: [] },
    reservation: null,
    qrSessions: [],
    bill: null,
    kots: [{ status: 'READY' }, { status: 'PREPARING' }, { status: 'READY' }],
    items: [
      { quantity: 2, unitPrice: D('150.00'), status: 'ACTIVE', menuItem: { name: 'Naan' } },
      { quantity: 1, unitPrice: D('300.00'), status: 'CANCELLED', menuItem: { name: 'Dal' } },
      { quantity: 1, unitPrice: D('50.00'), status: 'ACTIVE', menuItem: { name: 'Naan' } },
    ],
    ...overrides,
  } as CaptainOrderRecord;
}

function setup(result: unknown) {
  const findCaptainOrders = jest.fn().mockResolvedValue(result);
  const repository = { findCaptainOrders } as unknown as OrdersRepository;
  const service = new OrdersService(
    repository,
    {} as NotificationsService,
    { publish: jest.fn() } as unknown as QrRealtimePublisher,
    { scheduleAutomatic: jest.fn() } as unknown as ThermalPrintingService,
    { consumeKot: jest.fn() } as unknown as StockConsumptionService,
  );
  return { service, findCaptainOrders };
}

describe('OrdersService.captainOrders', () => {
  it('scopes the query to the calling captain', async () => {
    const { service, findCaptainOrders } = setup({
      items: [],
      openCount: 0,
      closedCount: 0,
      currency: 'INR',
    });
    await service.captainOrders(actor, { view: 'closed' });
    expect(findCaptainOrders).toHaveBeenCalledWith('r1', 'captain-1', 'closed');
  });

  it('summarises active lines and ticket states', async () => {
    const { service } = setup({ items: [record()], openCount: 1, closedCount: 4, currency: 'INR' });
    const response = await service.captainOrders(actor, { view: 'open' });
    expect(response).toMatchObject({ openCount: 1, closedCount: 4, currency: 'INR' });
    expect(response.data[0]).toMatchObject({
      itemCount: 3,
      itemNames: ['Naan'],
      kotCounts: { pending: 0, preparing: 1, ready: 2, completed: 0 },
      total: '350.00',
      bill: null,
    });
  });

  it('uses the paid bill total for a settled order', async () => {
    const { service } = setup({
      items: [
        record({
          status: 'COMPLETED',
          bill: { billNumber: 'B-7', status: 'PAID', totalAmount: D('413.00') },
        }),
      ],
      openCount: 0,
      closedCount: 1,
      currency: 'INR',
    });
    const response = await service.captainOrders(actor, { view: 'closed' });
    expect(response.data[0]).toMatchObject({
      total: '413.00',
      bill: { billNumber: 'B-7', status: 'PAID' },
    });
  });

  it('includes QR guest summary when an order comes from QR ordering', async () => {
    const { service } = setup({
      items: [
        record({
          qrSessions: [
            {
              guests: [
                { displayName: 'Abhishek', guest: { phoneNumber: '+916239712997' } },
                { displayName: 'Priya', guest: { phoneNumber: '+919876543210' } },
              ],
            },
          ],
        }),
      ],
      openCount: 1,
      closedCount: 0,
      currency: 'INR',
    });
    const response = await service.captainOrders(actor, { view: 'open' });
    expect(response.data[0]?.guest).toEqual({
      name: 'Abhishek, Priya',
      phoneNumber: '+916239712997',
      partySize: 2,
      isQr: true,
    });
  });

  it('404s when the restaurant is gone', async () => {
    const { service } = setup(null);
    await expect(service.captainOrders(actor, { view: 'open' })).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});

describe('OrdersService.list', () => {
  const OTHER_CAPTAIN = '33333333-3333-4333-8333-333333333333';
  const query = orderListQuerySchema.parse({ captainId: OTHER_CAPTAIN });

  function listActor(overrides: Partial<Actor>): Actor {
    return {
      userId: 'u1',
      restaurantId: 'r1',
      roleId: 'role1',
      role: 'Custom',
      isOwner: false,
      permissions: [Permission.ORDER_READ],
      emailVerifiedAt: null,
      ...overrides,
    };
  }

  function setupList(result: unknown = { items: [], total: 0, currency: 'INR', timezone: 'UTC' }) {
    const findOrderList = jest.fn().mockResolvedValue(result);
    const service = new OrdersService(
      { findOrderList } as unknown as OrdersRepository,
      {} as NotificationsService,
      { publish: jest.fn() } as unknown as QrRealtimePublisher,
      { scheduleAutomatic: jest.fn() } as unknown as ThermalPrintingService,
      { consumeKot: jest.fn() } as unknown as StockConsumptionService,
    );
    return { service, findOrderList };
  }

  it('forces a captain onto their own tables, ignoring the requested captain', async () => {
    const { service, findOrderList } = setupList();
    await service.list(
      listActor({ permissions: [Permission.ORDER_READ, Permission.TABLE_BE_CAPTAIN] }),
      query,
    );
    expect(findOrderList).toHaveBeenCalledWith(
      'r1',
      expect.objectContaining({ captainUserId: 'u1' }),
    );
  });

  it('lets a captain assigner filter by any captain, or see every order', async () => {
    const { service, findOrderList } = setupList();
    const manager = listActor({
      permissions: [Permission.ORDER_READ, Permission.TABLE_ASSIGN_CAPTAIN],
    });
    await service.list(manager, query);
    expect(findOrderList).toHaveBeenLastCalledWith(
      'r1',
      expect.objectContaining({ captainUserId: OTHER_CAPTAIN }),
    );
    await service.list(manager, orderListQuerySchema.parse({}));
    expect(findOrderList.mock.lastCall?.[1]).not.toHaveProperty('captainUserId');
  });

  it('shows the owner every order', async () => {
    const { service, findOrderList } = setupList();
    await service.list(
      listActor({ isOwner: true, permissions: [] }),
      orderListQuerySchema.parse({}),
    );
    expect(findOrderList.mock.lastCall?.[1]).not.toHaveProperty('captainUserId');
  });

  it('403s roles that are neither captains nor captain assigners', async () => {
    const { service, findOrderList } = setupList();
    await expect(service.list(listActor({}), query)).rejects.toBeInstanceOf(ForbiddenException);
    expect(findOrderList).not.toHaveBeenCalled();
  });

  it('maps rows with their captain, page meta, currency and timezone', async () => {
    const row = {
      ...record(),
      table: {
        id: '22222222-2222-4222-8222-222222222222',
        tableNumber: 'T2',
        mergedTables: [],
        captain: { id: OTHER_CAPTAIN, name: 'Isha Rao' },
      },
    } as OrderListRecord;
    const { service } = setupList({
      items: [row],
      total: 41,
      currency: 'INR',
      timezone: 'Asia/Kolkata',
    });
    const response = await service.list(
      listActor({ isOwner: true, permissions: [] }),
      orderListQuerySchema.parse({ page: 2 }),
    );
    expect(response).toMatchObject({
      meta: { page: 2, pageSize: 20, total: 41, totalPages: 3 },
      currency: 'INR',
      timezone: 'Asia/Kolkata',
    });
    expect(response.data[0]).toMatchObject({
      table: {
        id: '22222222-2222-4222-8222-222222222222',
        tableNumber: 'T2',
        mergedTableNumbers: [],
      },
      captain: { id: OTHER_CAPTAIN, name: 'Isha Rao' },
      total: '350.00',
    });
    expect(response.data[0]?.table).not.toHaveProperty('captain');
  });

  it('rejects a start date after the end date', () => {
    expect(orderListQuerySchema.safeParse({ from: '2026-11-26', to: '2026-11-25' }).success).toBe(
      false,
    );
    expect(orderListQuerySchema.safeParse({ from: '2026-11-25' }).success).toBe(true);
  });
});

describe('OrdersService.updateKotStatus · QR tickets (REST-88)', () => {
  const actor = { userId: 'chef', restaurantId: 'r1' } as unknown as Actor;
  function setupKot(ticket: Record<string, unknown>) {
    const record = {
      id: 'k1',
      orderId: 'o1',
      kotNumber: 'KOT-000001',
      destination: 'KITCHEN',
      status: 'PREPARING',
      createdAt: new Date(),
      items: [],
      order: {
        table: { id: 't7', tableNumber: '7', mergedTables: [], section: { id: 's', name: 'Main' } },
      },
      source: 'QR',
      guestNotifiedAt: null,
      approvedByUser: { name: 'Arjun Mehta' },
      qrRoundId: 'round-1',
      qrRound: { sessionId: 'visit-1', tableId: 't7' },
      ...ticket,
    };
    const repository = {
      withLockedKot: (_r: string, _id: string, run: (c: unknown) => unknown) =>
        run({ kot: { ...record, status: 'PREPARING' }, setStatus: async () => record }),
    } as unknown as OrdersRepository;
    const publish = jest.fn().mockResolvedValue(undefined);
    const service = new OrdersService(
      repository,
      { ticketReady: jest.fn() } as unknown as NotificationsService,
      { publish } as unknown as QrRealtimePublisher,
      { scheduleAutomatic: jest.fn() } as unknown as ThermalPrintingService,
      { consumeKot: jest.fn() } as unknown as StockConsumptionService,
    );
    return { service, publish };
  }

  it('tells the guest "on its way" once the whole round is ready', async () => {
    const { service, publish } = setupKot({ status: 'READY', guestNotifiedAt: new Date() });
    await service.updateKotStatus(actor, 'k1', { status: 'READY', expectedStatus: 'PREPARING' });
    expect(publish).toHaveBeenCalledWith('r1', ['visit-1'], {
      kind: 'round.ready',
      tableId: 't7',
      roundId: 'round-1',
    });
  });

  it('sends plain kitchen progress while another ticket of the round is still cooking', async () => {
    const { service, publish } = setupKot({ status: 'READY', guestNotifiedAt: null });
    await service.updateKotStatus(actor, 'k1', { status: 'READY', expectedStatus: 'PREPARING' });
    expect(publish).toHaveBeenCalledWith(
      'r1',
      ['visit-1'],
      expect.objectContaining({ kind: 'round.kitchen' }),
    );
  });

  it('publishes nothing for staff-entered tickets', async () => {
    const { service, publish } = setupKot({
      source: 'STAFF',
      qrRound: null,
      qrRoundId: null,
      status: 'READY',
    });
    await service.updateKotStatus(actor, 'k1', { status: 'READY', expectedStatus: 'PREPARING' });
    expect(publish).not.toHaveBeenCalled();
  });
});

describe('OrdersService.updateKotStatus · sales deduction (REST-102)', () => {
  const actor = { userId: 'chef', restaurantId: 'r1' } as unknown as Actor;
  function setupConsumption(current: 'PENDING' | 'PREPARING') {
    const record = {
      id: 'k1',
      orderId: 'o1',
      kotNumber: 'KOT-000042',
      destination: 'KITCHEN',
      status: current,
      controlVersion: 0,
      acceptedAt: null,
      heldAt: null,
      holdReason: null,
      isPriority: false,
      targetSeconds: null,
      createdAt: new Date(),
      items: [],
      order: {
        table: { id: 't1', tableNumber: '1', mergedTables: [], section: { id: 's', name: 'Main' } },
      },
      source: 'STAFF',
      guestNotifiedAt: null,
      approvedByUser: null,
      qrRoundId: null,
      qrRound: null,
    };
    const tx = {};
    const repository = {
      withLockedKot: (_r: string, _id: string, run: (c: unknown) => unknown) =>
        run({ kot: record, tx, setStatus: async () => record }),
    } as unknown as OrdersRepository;
    const consumeKot = jest.fn().mockResolvedValue(undefined);
    const service = new OrdersService(
      repository,
      { ticketReady: jest.fn() } as unknown as NotificationsService,
      { publish: jest.fn() } as unknown as QrRealtimePublisher,
      { scheduleAutomatic: jest.fn() } as unknown as ThermalPrintingService,
      { consumeKot } as unknown as StockConsumptionService,
    );
    return { service, consumeKot, tx };
  }

  it('deducts recipe stock when the kitchen starts preparing a ticket', async () => {
    const { service, consumeKot, tx } = setupConsumption('PENDING');
    await service.updateKotStatus(actor, 'k1', { status: 'PREPARING', expectedStatus: 'PENDING' });
    expect(consumeKot).toHaveBeenCalledWith(tx, 'r1', 'chef', {
      id: 'k1',
      kotNumber: 'KOT-000042',
    });
  });

  it('does not deduct again on later steps', async () => {
    const { service, consumeKot } = setupConsumption('PREPARING');
    await service.updateKotStatus(actor, 'k1', { status: 'READY', expectedStatus: 'PREPARING' });
    expect(consumeKot).not.toHaveBeenCalled();
  });
});

describe('OrdersService.current QR guest details', () => {
  it('maps qrSession guest details onto the order response', async () => {
    const now = new Date('2026-12-03T11:48:21.517Z');
    const findCurrent = jest.fn().mockResolvedValue({
      id: '464d11ef-4924-4dba-8e74-99afdc98aefd',
      tableId: 'ae7eb0c0-433f-4ea1-9f8d-75c383f3e905',
      table: {
        id: 'ae7eb0c0-433f-4ea1-9f8d-75c383f3e905',
        tableNumber: 'T2',
        mergedTables: [{ tableNumber: 'T3' }],
      },
      reservationId: null,
      reservation: null,
      qrSessions: [
        {
          id: 'b28f8a67-fd1e-4363-9b27-783b96da620b',
          createdAt: now,
          guests: [
            {
              id: 'e5339ccf-4f9e-44f6-85a6-ab771a08070e',
              displayName: 'Abhishek',
              guest: { phoneNumber: '+916239712997' },
            },
          ],
        },
      ],
      createdByUserId: '5e7b9ebf-88e6-4cb3-8396-c9cdacf9b830',
      status: 'SUBMITTED',
      notes: null,
      openedAt: now,
      completedAt: null,
      createdAt: now,
      updatedAt: now,
      kots: [{ status: 'PENDING' }],
      items: [],
      restaurant: { defaultGstRate: new Prisma.Decimal('5.00') },
      bill: null,
    });
    const service = new OrdersService(
      { findCurrent } as unknown as OrdersRepository,
      {} as NotificationsService,
      { publish: jest.fn() } as unknown as QrRealtimePublisher,
      { scheduleAutomatic: jest.fn() } as unknown as ThermalPrintingService,
      { consumeKot: jest.fn() } as unknown as StockConsumptionService,
    );

    const order = await service.current(actor, 'ae7eb0c0-433f-4ea1-9f8d-75c383f3e905');

    expect(() => orderSchema.parse(order)).not.toThrow();
    expect(order.table.mergedTableNumbers).toEqual(['T3']);
    expect(order.qrSession).toEqual({
      id: 'b28f8a67-fd1e-4363-9b27-783b96da620b',
      startedAt: '2026-12-03T11:48:21.517Z',
      guestCount: 1,
      guests: [
        {
          id: 'e5339ccf-4f9e-44f6-85a6-ab771a08070e',
          displayName: 'Abhishek',
          phoneNumber: '+916239712997',
        },
      ],
    });
  });
});

describe('OrdersService.create · one party per table visit', () => {
  const TABLE = 'ae7eb0c0-433f-4ea1-9f8d-75c383f3e905';
  const WALK_IN = '7c1d2a10-3c5f-4f7e-9a51-0b7c2f1e8d44';
  const qrOrder = {
    id: '464d11ef-4924-4dba-8e74-99afdc98aefd',
    tableId: TABLE,
    reservationId: null,
  };

  function setupCreate(context: {
    reservationStatus?: string;
    existingOrder?: Record<string, unknown> | null;
    isOnlySeatedParty?: boolean;
    attached?: Record<string, unknown> | null;
  }) {
    const attachToExistingOrder = jest.fn().mockResolvedValue(context.attached ?? null);
    const create = jest.fn();
    const repository = {
      withLockedTable: jest.fn(
        (_r: string, _t: string, _res: string, open: (c: unknown) => unknown) =>
          open({
            table: { id: TABLE, isActive: true, currentStatus: { code: 'OCCUPIED' } },
            reservation: {
              id: WALK_IN,
              tableId: TABLE,
              status: context.reservationStatus ?? 'SEATED',
              reservationAt: new Date(),
            },
            reservationGraceMinutes: 15,
            existingOrder: context.existingOrder ?? null,
            isOnlySeatedParty: context.isOnlySeatedParty ?? true,
            attachToExistingOrder,
            create,
            seatAndOccupy: jest.fn(),
          }),
      ),
    } as unknown as OrdersRepository;
    const service = new OrdersService(
      repository,
      {} as NotificationsService,
      { publish: jest.fn() } as unknown as QrRealtimePublisher,
      { scheduleAutomatic: jest.fn() } as unknown as ThermalPrintingService,
      { consumeKot: jest.fn() } as unknown as StockConsumptionService,
    );
    return { service, attachToExistingOrder, create };
  }

  function linkedRecord(): Record<string, unknown> {
    const now = new Date('2026-12-04T19:00:00Z');
    return {
      ...qrOrder,
      reservationId: WALK_IN,
      table: { id: TABLE, tableNumber: 'T7', mergedTables: [] },
      reservation: null,
      qrSessions: [],
      createdByUserId: '5e7b9ebf-88e6-4cb3-8396-c9cdacf9b830',
      status: 'SUBMITTED',
      notes: null,
      openedAt: now,
      completedAt: null,
      createdAt: now,
      updatedAt: now,
      kots: [],
      items: [],
      restaurant: { defaultGstRate: new Prisma.Decimal('5.00') },
      bill: null,
    };
  }

  it('attaches the seated walk-in to an order a QR round opened first', async () => {
    const { service, attachToExistingOrder, create } = setupCreate({
      existingOrder: qrOrder,
      attached: linkedRecord(),
    });
    const order = await service.create(actor, { tableId: TABLE, reservationId: WALK_IN });
    expect(attachToExistingOrder).toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
    expect(order.reservationId).toBe(WALK_IN);
  });

  it('keeps the conflict when another party is also seated at the table', async () => {
    const { service, attachToExistingOrder } = setupCreate({
      existingOrder: { ...linkedRecord(), reservationId: null },
      isOnlySeatedParty: false,
    });
    await expect(
      service.create(actor, { tableId: TABLE, reservationId: WALK_IN }),
    ).rejects.toMatchObject({ status: 409 });
    expect(attachToExistingOrder).not.toHaveBeenCalled();
  });

  it('keeps the conflict for a booking that has not been seated', async () => {
    const { service, attachToExistingOrder } = setupCreate({
      reservationStatus: 'BOOKED',
      existingOrder: { ...linkedRecord(), reservationId: null },
    });
    await expect(
      service.create(actor, { tableId: TABLE, reservationId: WALK_IN }),
    ).rejects.toMatchObject({ status: 409 });
    expect(attachToExistingOrder).not.toHaveBeenCalled();
  });

  it('keeps the conflict when the open order belongs to a different party', async () => {
    const { service, attachToExistingOrder } = setupCreate({
      existingOrder: { ...linkedRecord(), reservationId: '0f0e0d0c-0b0a-4908-8706-050403020100' },
    });
    await expect(
      service.create(actor, { tableId: TABLE, reservationId: WALK_IN }),
    ).rejects.toMatchObject({ status: 409 });
    expect(attachToExistingOrder).not.toHaveBeenCalled();
  });
});
