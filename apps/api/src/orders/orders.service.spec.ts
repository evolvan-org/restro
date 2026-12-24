import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { API_ERROR_CODES, type CreateOrderRequest, orderListQuerySchema } from '@rms/api-contract';
import { Prisma } from '@rms/db';
import { Permission } from '@rms/permissions';

import type { Actor } from '../common/auth/authenticated-request';
import type { OpenVisit } from '../common/database/open-visit';
import type { NotificationsService } from '../notifications/notifications.service';
import type { QrRealtimePublisher } from '../notifications/qr-realtime.publisher';
import type { StockConsumptionService } from '../stock/stock-consumption.service';
import type { ThermalPrintingService } from '../thermal-printing/thermal-printing.service';
import * as mapper from './orders.mapper';
import type {
  CaptainOrderRecord,
  OrderListRecord,
  OrderOpeningContext,
  OrderRecord,
  OrdersRepository,
} from './orders.repository';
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
    bills: [],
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
          bills: [{ billNumber: 'B-7', status: 'PAID', totalAmount: D('413.00') }],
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
      features: [],
      subscription: null,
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

  it('tells the guest the food is ready once the whole round is ready', async () => {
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

describe('OrdersService · order dispatch (REST-180)', () => {
  const actor = { userId: 'dispatcher', restaurantId: 'r1' } as unknown as Actor;

  function ticket(id: string, overrides: Record<string, unknown> = {}) {
    return {
      id,
      orderId: 'o1',
      kotNumber: 'KOT-000001',
      destination: 'KITCHEN',
      status: 'READY',
      voidedAt: null,
      heldAt: null,
      createdAt: new Date(),
      items: [],
      order: {
        table: { id: 't7', tableNumber: '7', mergedTables: [], section: { id: 's', name: 'Main' } },
      },
      source: 'STAFF',
      guestNotifiedAt: null,
      approvedByUser: null,
      qrRoundId: null,
      qrRound: null,
      ...overrides,
    };
  }

  function setupDispatch(
    tickets: ReturnType<typeof ticket>[],
    switches: { kitchen?: boolean; bar?: boolean } = {},
  ) {
    const dispatchSettings = async () => ({
      dispatchKitchenEnabled: switches.kitchen ?? true,
      dispatchBarEnabled: switches.bar ?? true,
    });
    const setStatus = jest.fn(async (status: string) => ({ ...tickets[0], status }));
    const complete = jest.fn(async (row: ReturnType<typeof ticket>) => ({
      ...row,
      status: 'COMPLETED',
    }));
    const repository = {
      withLockedKot: (_r: string, _id: string, run: (c: unknown) => unknown) =>
        run({ kot: tickets[0], setStatus, dispatchSettings }),
      withLockedOrderKots: (
        _r: string,
        _o: string,
        _ids: string[],
        _u: string,
        run: (c: unknown) => unknown,
      ) => run({ tickets, dispatchSettings, complete }),
    } as unknown as OrdersRepository;
    const publish = jest.fn().mockResolvedValue(undefined);
    const service = new OrdersService(
      repository,
      { ticketReady: jest.fn() } as unknown as NotificationsService,
      { publish } as unknown as QrRealtimePublisher,
      { scheduleAutomatic: jest.fn() } as unknown as ThermalPrintingService,
      { consumeKot: jest.fn() } as unknown as StockConsumptionService,
    );
    return { service, setStatus, complete, publish };
  }

  const completeAtStation = { status: 'COMPLETED', expectedStatus: 'READY' } as const;

  it('refuses completion at a station that uses dispatch', async () => {
    const { service, setStatus } = setupDispatch([ticket('k1')], { bar: false });
    await expect(service.updateKotStatus(actor, 'k1', completeAtStation)).rejects.toThrow(
      new ConflictException('This order goes through dispatch. Send it from the Dispatch screen.'),
    );
    expect(setStatus).not.toHaveBeenCalled();
  });

  it.each([
    ['dispatch is off', { kitchen: false, bar: false }],
    ['only the other station uses dispatch', { kitchen: false, bar: true }],
  ])('lets the kitchen complete its ticket when %s', async (_name, switches) => {
    const { service, setStatus } = setupDispatch([ticket('k1')], switches);
    await service.updateKotStatus(actor, 'k1', completeAtStation);
    expect(setStatus).toHaveBeenCalledWith('COMPLETED');
  });

  it('completes every ticket on the slip', async () => {
    const { service, complete } = setupDispatch([
      ticket('k1'),
      ticket('k2', { destination: 'BAR' }),
    ]);
    await expect(
      service.sendDispatch(actor, { orderId: 'o1', kotIds: ['k2', 'k1'] }),
    ).resolves.toEqual({ orderId: 'o1', kotIds: ['k1', 'k2'] });
    expect(complete).toHaveBeenCalledTimes(2);
  });

  it('returns 404 when a ticket is not on that order', async () => {
    const { service, complete } = setupDispatch([ticket('k1')]);
    await expect(
      service.sendDispatch(actor, { orderId: 'o1', kotIds: ['k1', 'missing'] }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(complete).not.toHaveBeenCalled();
  });

  it.each([
    ['was already sent', { status: 'COMPLETED' }],
    ['was voided', { voidedAt: new Date() }],
  ])('sends nothing when one ticket %s', async (_name, change) => {
    const { service, complete, publish } = setupDispatch([ticket('k1'), ticket('k2', change)]);
    await expect(
      service.sendDispatch(actor, { orderId: 'o1', kotIds: ['k1', 'k2'] }),
    ).rejects.toThrow(/changed on another screen/);
    expect(complete).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();
  });

  it('sends nothing when dispatch is off for one of the stations', async () => {
    const { service, complete } = setupDispatch(
      [ticket('k1'), ticket('k2', { destination: 'BAR' })],
      { bar: false },
    );
    await expect(
      service.sendDispatch(actor, { orderId: 'o1', kotIds: ['k1', 'k2'] }),
    ).rejects.toThrow('Dispatch is off for this station.');
    expect(complete).not.toHaveBeenCalled();
  });

  it('updates the guest tracker once per QR round', async () => {
    const round = (id: string) => ({
      qrRoundId: id,
      qrRound: { sessionId: 'visit-1', tableId: 't7' },
    });
    const { service, publish } = setupDispatch([
      ticket('k1', round('round-1')),
      ticket('k2', { ...round('round-1'), destination: 'BAR' }),
      ticket('k3', round('round-2')),
      ticket('k4'),
    ]);
    await service.sendDispatch(actor, { orderId: 'o1', kotIds: ['k1', 'k2', 'k3', 'k4'] });
    expect(publish.mock.calls).toEqual(
      ['round-1', 'round-2'].map((roundId) => [
        'r1',
        ['visit-1'],
        { kind: 'round.kitchen', tableId: 't7', roundId },
      ]),
    );
  });
});

describe('OrdersService.create · QR visit at the table', () => {
  const TABLE = '5b1c8a0e-2f4d-4c1a-9b7e-1f2d3c4b5a60';
  const BOOKING = '7d2e9b1f-3a5c-4d2b-8c8f-2a3b4c5d6e70';
  const SESSION = '9e3f0c2a-4b6d-4e3c-9d9a-3b4c5d6e7f80';
  const QR_ORDER = 'af4a1d3b-5c7e-4f4d-8eab-4c5d6e7f8091';
  const input: CreateOrderRequest = { tableId: TABLE, reservationId: BOOKING };
  const asha = { displayName: 'Asha', phoneNumber: '+919876543210' };
  const nobody: OpenVisit = { order: null, qrSession: null, hasSeatedParty: false };
  const qrWaiting: OpenVisit = {
    order: null,
    qrSession: { id: SESSION, reservationId: null, guests: [asha] },
    hasSeatedParty: false,
  };
  const qrApproved: OpenVisit = {
    order: { id: QR_ORDER, reservationId: null },
    qrSession: { id: SESSION, reservationId: null, guests: [asha] },
    hasSeatedParty: false,
  };

  beforeEach(() => {
    jest.spyOn(mapper, 'toOrder').mockImplementation((order) => order as never);
  });
  afterEach(() => jest.restoreAllMocks());

  function setupCreate(visit: OpenVisit, existingOrder: { id: string } | null = null) {
    const created = { id: 'new-order' } as OrderRecord;
    const claimed = { id: QR_ORDER } as OrderRecord;
    const create = jest.fn().mockResolvedValue(created);
    const claimVisit = jest.fn(async (attach: { orderId: string | null }) =>
      attach.orderId ? claimed : null,
    );
    const seatAndOccupy = jest.fn().mockResolvedValue(undefined);
    const context: OrderOpeningContext = {
      table: {
        id: TABLE,
        isActive: true,
        mergedIntoTableId: null,
        currentStatus: { code: 'RESERVED' },
      },
      secondaryTables: [],
      reservation: {
        id: BOOKING,
        tableId: TABLE,
        status: 'BOOKED',
        partySize: 2,
        reservationAt: new Date(),
      },
      reservationGraceMinutes: 15,
      existingOrder: existingOrder as OrderRecord | null,
      findOpenVisit: jest.fn().mockResolvedValue(visit),
      claimVisit,
      create,
      seatAndOccupy,
    };
    const repository = {
      withLockedTable: jest.fn(
        (_r: string, _t: string, _res: string, open: (c: OrderOpeningContext) => unknown) =>
          open(context),
      ),
    } as unknown as OrdersRepository;
    const service = new OrdersService(
      repository,
      {} as NotificationsService,
      { publish: jest.fn() } as unknown as QrRealtimePublisher,
      {} as ThermalPrintingService,
      {} as StockConsumptionService,
    );
    return { service, create, claimVisit, seatAndOccupy };
  }

  async function conflictBody(promise: Promise<unknown>): Promise<Record<string, unknown>> {
    const error = await promise.catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ConflictException);
    return (error as ConflictException).getResponse() as Record<string, unknown>;
  }

  it('asks whether a booking is the party already ordering by QR', async () => {
    const { service, create, claimVisit } = setupCreate(qrWaiting);
    const body = await conflictBody(service.create(actor, input));
    expect(body).toMatchObject({
      code: API_ERROR_CODES.TABLE_HAS_OPEN_QR_VISIT,
      openVisit: { kind: 'qr-session', id: SESSION },
    });
    expect(claimVisit).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });

  it('links the QR visit and opens a new order once staff confirm the same party', async () => {
    const { service, create, claimVisit, seatAndOccupy } = setupCreate(qrWaiting);
    await expect(
      service.create(actor, { ...input, attachToOpenOrder: { kind: 'qr-session', id: SESSION } }),
    ).resolves.toMatchObject({ id: 'new-order' });
    expect(claimVisit).toHaveBeenCalledWith({ orderId: null, qrSessionId: SESSION });
    expect(create).toHaveBeenCalledTimes(1);
    expect(seatAndOccupy).toHaveBeenCalledTimes(1);
  });

  it('returns the approved QR order, linked, instead of opening a second one', async () => {
    const { service, create, claimVisit, seatAndOccupy } = setupCreate(qrApproved, {
      id: QR_ORDER,
    });
    await expect(
      service.create(actor, { ...input, attachToOpenOrder: { kind: 'qr-session', id: SESSION } }),
    ).resolves.toMatchObject({ id: QR_ORDER });
    expect(claimVisit).toHaveBeenCalledWith({ orderId: QR_ORDER, qrSessionId: SESSION });
    expect(create).not.toHaveBeenCalled();
    expect(seatAndOccupy).toHaveBeenCalledTimes(1);
  });

  it('refuses a confirmation for a different visit', async () => {
    const { service, create } = setupCreate(qrWaiting);
    const body = await conflictBody(
      service.create(actor, { ...input, attachToOpenOrder: { kind: 'qr-session', id: QR_ORDER } }),
    );
    expect(body).toMatchObject({ code: API_ERROR_CODES.TABLE_HAS_OPEN_QR_VISIT });
    expect(create).not.toHaveBeenCalled();
  });

  it('refuses a confirmation when nobody is ordering by QR', async () => {
    const { service, create } = setupCreate(nobody);
    await expect(
      service.create(actor, { ...input, attachToOpenOrder: { kind: 'qr-session', id: SESSION } }),
    ).rejects.toThrow('There are no QR guests at this table to attach to');
    expect(create).not.toHaveBeenCalled();
  });

  it('does not prompt when a party is already seated at the table', async () => {
    const { service, create } = setupCreate({ ...qrWaiting, hasSeatedParty: true });
    await expect(service.create(actor, input)).resolves.toMatchObject({ id: 'new-order' });
    expect(create).toHaveBeenCalledTimes(1);
  });

  it("still refuses another party's open order", async () => {
    const { service, create } = setupCreate(
      { ...nobody, order: { id: QR_ORDER, reservationId: 'someone-else' } },
      { id: QR_ORDER },
    );
    const body = await conflictBody(service.create(actor, input));
    expect(body).toMatchObject({ existingOrder: { id: QR_ORDER } });
    expect(create).not.toHaveBeenCalled();
  });
});
