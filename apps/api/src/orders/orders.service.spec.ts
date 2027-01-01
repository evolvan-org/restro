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

/** A ticket line, started and cooking unless overridden. */
function dish(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    orderItemId: `line-${id}`,
    quantity: 1,
    voidedQuantity: 0,
    readyQuantity: 0,
    servedQuantity: 0,
    servingGroup: 1,
    calledAt: new Date(),
    readyAt: null,
    status: 'PREPARING',
    componentMenuItemId: null,
    nameSnapshot: id,
    instructionsSnapshot: null,
    stockUsageIssue: null,
    voids: [],
    coveredBy: [],
    orderItem: { menuItemId: 'm1', specialInstructions: null, variantName: null },
    ...overrides,
  };
}

function ticket(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    orderId: 'o1',
    kotNumber: 'KOT-000042',
    destination: 'KITCHEN',
    status: 'PREPARING',
    voidedAt: null,
    heldAt: null,
    createdAt: new Date(),
    items: [dish(`${id}-dal`)],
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

type Ticket = ReturnType<typeof ticket>;
type Change = { id: string; start?: boolean; readyQuantity?: number; servedQuantity?: number };

/** Applies changes to the fake ticket the way the repository would. */
function applied(row: Ticket, changes: Change[]): Ticket {
  return {
    ...row,
    items: row.items.map((item) => {
      const change = changes.find(({ id }) => id === item.id);
      return change
        ? {
            ...item,
            readyQuantity: change.readyQuantity ?? item.readyQuantity,
            servedQuantity: change.servedQuantity ?? item.servedQuantity,
          }
        : item;
    }),
  };
}

function setupKots(
  tickets: Ticket[],
  options: {
    kitchen?: boolean;
    bar?: boolean;
    roundReady?: boolean;
    next?: { group: number; itemCount: number; reminder: boolean } | null;
  } = {},
) {
  const tx = {};
  const dispatchSettings = async () => ({
    dispatchKitchenEnabled: options.kitchen ?? false,
    dispatchBarEnabled: options.bar ?? false,
  });
  const nextServingGroup = async () => options.next ?? null;
  const applyItems = jest.fn(
    async (
      row: Ticket,
      changes: Change[],
      _event: { action: string; reason: string },
    ): Promise<{ record: Ticket; roundReady: boolean }> => ({
      record: applied(row, changes),
      roundReady: options.roundReady ?? false,
    }),
  );
  const repository = {
    withLockedKot: (_r: string, _id: string, run: (c: unknown) => unknown) =>
      run({
        kot: tickets[0],
        tx,
        dispatchSettings,
        nextServingGroup,
        applyItems: (changes: Change[], event: { action: string; reason: string }) =>
          applyItems(tickets[0]!, changes, event),
      }),
    withLockedOrderKots: (
      _r: string,
      _o: string,
      _ids: string[],
      _u: string,
      run: (c: unknown) => unknown,
    ) => run({ tickets, dispatchSettings, nextServingGroup, applyItems }),
  } as unknown as OrdersRepository;
  const publish = jest.fn().mockResolvedValue(undefined);
  const notifications = { ticketReady: jest.fn(), nextGroupReminder: jest.fn() };
  const consumeKot = jest.fn().mockResolvedValue(undefined);
  const service = new OrdersService(
    repository,
    notifications as unknown as NotificationsService,
    { publish } as unknown as QrRealtimePublisher,
    { scheduleAutomatic: jest.fn() } as unknown as ThermalPrintingService,
    { consumeKot } as unknown as StockConsumptionService,
  );
  return { service, applyItems, publish, notifications, consumeKot, tx };
}

const chef = { userId: 'chef', restaurantId: 'r1' } as unknown as Actor;
const markReady = (id: string, from: number, to: number) => ({
  action: 'READY' as const,
  items: [{ id, expectedReadyQuantity: from, readyQuantity: to }],
});

describe('OrdersService.updateKotItems · QR tickets (REST-88)', () => {
  const qr = {
    source: 'QR',
    approvedByUser: { name: 'Arjun Mehta' },
    qrRoundId: 'round-1',
    qrRound: { sessionId: 'visit-1', tableId: 't7' },
  };

  it('tells the guest the food is ready once the whole round is ready', async () => {
    const { service, publish } = setupKots([ticket('k1', qr)], { roundReady: true });
    await service.updateKotItems(chef, 'k1', markReady('k1-dal', 0, 1));
    expect(publish).toHaveBeenCalledWith('r1', ['visit-1'], {
      kind: 'round.ready',
      tableId: 't7',
      roundId: 'round-1',
    });
  });

  it('sends plain kitchen progress when the round was not just completed', async () => {
    // The stamp stays after an undo, so ticking the dish again must not announce it twice.
    const { service, publish } = setupKots([ticket('k1', { ...qr, guestNotifiedAt: new Date() })]);
    await service.updateKotItems(chef, 'k1', markReady('k1-dal', 0, 1));
    expect(publish).toHaveBeenCalledWith(
      'r1',
      ['visit-1'],
      expect.objectContaining({ kind: 'round.kitchen' }),
    );
  });

  it('publishes nothing for staff-entered tickets', async () => {
    const { service, publish } = setupKots([ticket('k1')]);
    await service.updateKotItems(chef, 'k1', markReady('k1-dal', 0, 1));
    expect(publish).not.toHaveBeenCalled();
  });
});

describe('OrdersService.updateKotItems · sales deduction (REST-102)', () => {
  it('deducts recipe stock only for the dishes being started', async () => {
    const pending = { status: 'PENDING' };
    const { service, consumeKot, tx } = setupKots([
      ticket('k1', { items: [dish('soup', pending), dish('dal', pending)] }),
    ]);
    await service.updateKotItems(chef, 'k1', { action: 'START', itemIds: ['soup'] });
    expect(consumeKot).toHaveBeenCalledWith(tx, 'r1', 'chef', {
      id: 'k1',
      kotNumber: 'KOT-000042',
      itemIds: ['soup'],
    });
  });

  it('does not deduct again on later steps', async () => {
    const { service, consumeKot } = setupKots([ticket('k1')]);
    await service.updateKotItems(chef, 'k1', markReady('k1-dal', 0, 1));
    expect(consumeKot).not.toHaveBeenCalled();
  });
});

describe('OrdersService.updateKotItems · dish by dish (REST-182)', () => {
  const naan = (overrides: Record<string, unknown> = {}) =>
    ticket('k1', { items: [dish('Butter Naan', { quantity: 6, ...overrides })] });

  it('records part quantities in the ticket history', async () => {
    const { service, applyItems } = setupKots([naan({ readyQuantity: 1 })]);
    await service.updateKotItems(chef, 'k1', markReady('Butter Naan', 1, 2));
    expect(applyItems).toHaveBeenCalledWith(
      expect.anything(),
      [{ id: 'Butter Naan', readyQuantity: 2 }],
      { action: 'ITEM_READY', reason: 'Butter Naan 2 of 6' },
    );
  });

  it('undoes a tick until that quantity was sent', async () => {
    const { service, applyItems } = setupKots([naan({ readyQuantity: 4, servedQuantity: 2 })]);
    await service.updateKotItems(chef, 'k1', markReady('Butter Naan', 4, 2));
    expect(applyItems.mock.calls[0]?.[2]).toMatchObject({ action: 'ITEM_UNDO' });
    await expect(
      service.updateKotItems(chef, 'k1', markReady('Butter Naan', 4, 1)),
    ).rejects.toThrow(/already sent to the table/);
  });

  it.each([
    ['the ready count is stale', naan({ readyQuantity: 2 }), markReady('Butter Naan', 1, 2)],
    ['more is ready than ordered', naan(), markReady('Butter Naan', 0, 7)],
    ['the dish has not been started', naan({ status: 'PENDING' }), markReady('Butter Naan', 0, 1)],
    [
      'the dish waits for the captain',
      naan({ status: 'PENDING', calledAt: null }),
      { action: 'START' as const, itemIds: ['Butter Naan'] },
    ],
    [
      'the dish was already started',
      naan(),
      { action: 'START' as const, itemIds: ['Butter Naan'] },
    ],
    ['the dish was voided', naan({ voidedQuantity: 6 }), markReady('Butter Naan', 0, 0)],
    ['the ticket is on hold', { ...naan(), heldAt: new Date() }, markReady('Butter Naan', 0, 1)],
    [
      'more is served than ready',
      naan({ readyQuantity: 1 }),
      { action: 'SERVE' as const, items: [{ id: 'Butter Naan', quantity: 2 }] },
    ],
  ])('refuses when %s', async (_name, row, input) => {
    const { service, applyItems } = setupKots([row as Ticket]);
    await expect(service.updateKotItems(chef, 'k1', input)).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(applyItems).not.toHaveBeenCalled();
  });

  it('says "Order ready" once per group, not once per dish', async () => {
    const items = [dish('soup'), dish('tikka'), dish('cake', { servingGroup: 2 })];
    const first = setupKots([ticket('k1', { items })]);
    await first.service.updateKotItems(chef, 'k1', markReady('soup', 0, 1));
    expect(first.notifications.ticketReady).not.toHaveBeenCalled();

    const last = setupKots([
      ticket('k1', { items: [dish('soup', { readyQuantity: 1 }), ...items.slice(1)] }),
    ]);
    await last.service.updateKotItems(chef, 'k1', markReady('tikka', 0, 1));
    expect(last.notifications.ticketReady).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['everything started is served', true, 1],
    ['a started dish is still unserved', false, 0],
  ])('reminds the captain only when %s', async (_name, reminder, calls) => {
    const { service, notifications } = setupKots([naan({ readyQuantity: 6 })], {
      next: { group: 2, itemCount: 1, reminder },
    });
    await service.updateKotItems(chef, 'k1', {
      action: 'SERVE',
      items: [{ id: 'Butter Naan', quantity: 6 }],
    });
    expect(notifications.nextGroupReminder).toHaveBeenCalledTimes(calls);
  });
});

describe('OrdersService · order dispatch (REST-180)', () => {
  const ready = (id: string, overrides: Record<string, unknown> = {}) =>
    ticket(id, {
      status: 'READY',
      items: [dish(`${id}-dal`, { status: 'READY', readyQuantity: 1 })],
      ...overrides,
    });
  const slip = (...ids: string[]) => ({
    orderId: 'o1',
    items: ids.map((id) => ({ kotItemId: `${id}-dal`, quantity: 1 })),
  });
  const on = { kitchen: true, bar: true };
  const serve = { action: 'SERVE' as const, items: [{ id: 'k1-dal', quantity: 1 }] };

  it('refuses completion at a station that uses dispatch', async () => {
    const { service, applyItems } = setupKots([ready('k1')], { kitchen: true });
    await expect(service.updateKotItems(chef, 'k1', serve)).rejects.toThrow(
      new ConflictException('This order goes through dispatch. Send it from the Dispatch screen.'),
    );
    expect(applyItems).not.toHaveBeenCalled();
  });

  it.each([
    ['dispatch is off', { kitchen: false, bar: false }],
    ['only the other station uses dispatch', { kitchen: false, bar: true }],
  ])('lets the kitchen complete its dishes when %s', async (_name, switches) => {
    const { service, applyItems } = setupKots([ready('k1')], switches);
    await service.updateKotItems(chef, 'k1', serve);
    expect(applyItems.mock.calls[0]?.[1]).toEqual([{ id: 'k1-dal', servedQuantity: 1 }]);
  });

  it('sends every ticket on the slip, then reminds the captain once', async () => {
    const { service, applyItems, notifications } = setupKots(
      [ready('k1'), ready('k2', { destination: 'BAR' })],
      { ...on, next: { group: 2, itemCount: 1, reminder: true } },
    );
    await expect(service.sendDispatch(chef, slip('k2', 'k1'))).resolves.toEqual(slip('k2', 'k1'));
    expect(applyItems).toHaveBeenCalledTimes(2);
    expect(notifications.nextGroupReminder).toHaveBeenCalledTimes(1);
  });

  it('returns 404 when a dish is not on that order', async () => {
    const { service, applyItems } = setupKots([ready('k1')], on);
    await expect(service.sendDispatch(chef, slip('k1', 'missing'))).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(applyItems).not.toHaveBeenCalled();
  });

  it.each([
    ['was already sent', { items: [dish('k2-dal', { readyQuantity: 1, servedQuantity: 1 })] }],
    ['has more ready now', { items: [dish('k2-dal', { quantity: 3, readyQuantity: 2 })] }],
    ['was voided', { voidedAt: new Date() }],
  ])('sends nothing when one dish %s', async (_name, change) => {
    const { service, applyItems, publish } = setupKots([ready('k1'), ready('k2', change)], on);
    await expect(service.sendDispatch(chef, slip('k1', 'k2'))).rejects.toThrow(
      /changed on another screen/,
    );
    expect(applyItems).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();
  });

  it('sends nothing when dispatch is off for one of the stations', async () => {
    const { service, applyItems } = setupKots([ready('k1'), ready('k2', { destination: 'BAR' })], {
      kitchen: true,
    });
    await expect(service.sendDispatch(chef, slip('k1', 'k2'))).rejects.toThrow(
      'Dispatch is off for this station.',
    );
    expect(applyItems).not.toHaveBeenCalled();
  });

  it('updates the guest tracker once per QR round', async () => {
    const round = (id: string) => ({
      qrRoundId: id,
      qrRound: { sessionId: 'visit-1', tableId: 't7' },
    });
    const { service, publish } = setupKots(
      [
        ready('k1', round('round-1')),
        ready('k2', { ...round('round-1'), destination: 'BAR' }),
        ready('k3', round('round-2')),
        ready('k4'),
      ],
      on,
    );
    await service.sendDispatch(chef, slip('k1', 'k2', 'k3', 'k4'));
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
