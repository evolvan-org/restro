import { ConflictException, ForbiddenException } from '@nestjs/common';
import { Prisma } from '@rms/db';
import { Permission } from '@rms/permissions';

import type { Actor } from '../common/auth/authenticated-request';
import type { LossFlagService } from '../loss/loss-flag.service';
import type { NotificationsService } from '../notifications/notifications.service';
import type { QrRealtimePublisher } from '../notifications/qr-realtime.publisher';
import type { OrdersRepository } from '../orders/orders.repository';
import type { OrdersService } from '../orders/orders.service';
import type { ThermalPrintingService } from '../thermal-printing/thermal-printing.service';
import type { WasteService } from '../waste/waste.service';
import type { LockedVoidContext, VoidOrderRecord, VoidsRepository } from './voids.repository';
import { VoidsService } from './voids.service';

const REASON = { id: '00000000-0000-4000-8000-0000000000aa', name: 'Guest changed mind' };
const WASTE_REASON = '00000000-0000-4000-8000-0000000000bb';
/** Smallest valid JPEG header, enough for the type sniffing. */
const PHOTO = { buffer: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]), size: 6 };

/** REST-133 bill fields: no VAT, no service charge, no approved discount. */
const NO_EXTRAS = {
  vatRate: new Prisma.Decimal(0),
  serviceChargeRate: new Prisma.Decimal(0),
  serviceChargeRemoved: false,
  discountApprovedById: null,
};

function actor(permissions: Permission[]): Actor {
  return {
    userId: 'u-captain',
    restaurantId: 'r1',
    roleId: 'role1',
    role: 'CAPTAIN',
    isOwner: false,
    permissions,
    emailVerifiedAt: null,
    features: [],
    subscription: null,
  };
}

function orderRecord(overrides: Partial<VoidOrderRecord> = {}): VoidOrderRecord {
  return {
    id: 'o1',
    status: 'SUBMITTED',
    deletedAt: null,
    tableId: 't1',
    reservationId: 'res1',
    reservation: { id: 'res1', status: 'SEATED' },
    table: { tableNumber: 'T4', captainUserId: 'u-captain' },
    bills: [],
    kots: [{ id: 'k1', status: 'PREPARING', voidedAt: null }],
    items: [
      {
        id: 'oi1',
        menuItemId: 'm1',
        nameSnapshot: 'Paneer Tikka',
        variantName: null,
        menuItem: { name: 'Paneer Tikka', category: { taxClass: 'GST' } },
        quantity: 3,
        voidedQuantity: 0,
        chargedVoidQuantity: 0,
        compedQuantity: 0,
        taxClassSnapshot: 'GST',
        sentQuantity: 3,
        unitPrice: new Prisma.Decimal('260'),
        selectionSnapshot: null,
        kotItems: [
          {
            id: 'ki1',
            kotId: 'k1',
            status: 'PREPARING',
            quantity: 3,
            voidedQuantity: 0,
            readyQuantity: 0,
            servedQuantity: 0,
            componentMenuItemId: null,
            createdAt: new Date('2026-12-01T08:00:00Z'),
          },
        ],
      },
    ],
    qrSessions: [],
    ...overrides,
  } as VoidOrderRecord;
}

function setup(order: VoidOrderRecord, chargeIfPrepared = false) {
  const context = {
    order,
    restrictedUntil: jest.fn().mockResolvedValue(null),
    reason: jest.fn().mockResolvedValue({ ...REASON, requiresNote: false, chargeIfPrepared }),
    maxDiscountPercent: jest.fn().mockResolvedValue(new Prisma.Decimal(20)),
    wasteReason: jest.fn().mockResolvedValue({ id: WASTE_REASON, name: 'Dropped' }),
    awaitingStationWaste: jest
      .fn()
      .mockResolvedValue({ id: 'v1', quantity: 1, orderItemId: 'oi1' }),
    settleStationWaste: jest.fn().mockResolvedValue(true),
    updateLine: jest.fn(),
    addKotItemVoided: jest.fn(),
    settleTickets: jest.fn(),
    createVoids: jest.fn().mockResolvedValue(['v1']),
    updateBill: jest.fn(),
    clearUnpaidShares: jest.fn(),
    closeQrSessions: jest.fn(),
    tableQrSessionIds: jest.fn().mockResolvedValue([]),
    softDeleteOrder: jest.fn(),
    cancelReservation: jest.fn(),
    reconcileTable: jest.fn(),
  } satisfies LockedVoidContext;
  const repository = {
    withLockedOrder: jest.fn((_r: string, _o: string, run: (c: LockedVoidContext) => unknown) =>
      run(context),
    ),
    findVoids: jest.fn().mockResolvedValue([]),
  } as unknown as VoidsRepository;
  const orders = {
    findById: jest.fn().mockResolvedValue(null),
  } as unknown as OrdersRepository;
  const qr = { publish: jest.fn() } as unknown as QrRealtimePublisher;
  const notifications = {
    usersWith: jest.fn().mockResolvedValue([]),
    deliver: jest.fn(),
  } as unknown as NotificationsService;
  const printing = { printVoidSlips: jest.fn() } as unknown as ThermalPrintingService;
  const flags = { onVoid: jest.fn() } as unknown as LossFlagService;
  const waste = { create: jest.fn().mockResolvedValue({}) };
  const ordersService = { fire: jest.fn().mockResolvedValue({}) };
  return {
    service: new VoidsService(
      repository,
      orders,
      qr,
      notifications,
      printing,
      flags,
      waste as unknown as WasteService,
      ordersService as unknown as OrdersService,
    ),
    context,
    flags,
    waste,
    ordersService,
    notifications,
    repository,
  };
}

describe('VoidsService.voidItem', () => {
  it('refuses a captain voiding units the kitchen has started', async () => {
    const { service, context } = setup(orderRecord());
    await expect(
      service.voidItem(actor([Permission.ORDER_VOID]), 'o1', 'oi1', {
        quantity: 1,
        reasonId: REASON.id,
      }),
    ).rejects.toThrow(ForbiddenException);
    expect(context.addKotItemVoided).not.toHaveBeenCalled();
  });

  it('refuses a manager whose voids a loss case tightened, for started units', async () => {
    const { service, context } = setup(orderRecord());
    context.restrictedUntil.mockResolvedValue(new Date('2026-12-25T00:00:00Z'));
    await expect(
      service.voidItem(actor([Permission.ORDER_VOID, Permission.ORDER_VOID_SENT]), 'o1', 'oi1', {
        quantity: 1,
        reasonId: REASON.id,
      }),
    ).rejects.toThrow(
      'Until 2026-12-25, another manager has to void items the kitchen has started.',
    );
    expect(context.addKotItemVoided).not.toHaveBeenCalled();
  });

  it('lets a manager void a started unit, asks for a resolution and re-totals the open bill', async () => {
    const { service, context } = setup(
      orderRecord({
        bills: [
          {
            id: 'b1',
            status: 'OPEN',
            gstRate: new Prisma.Decimal(5),
            discountAmount: new Prisma.Decimal(0),
            ...NO_EXTRAS,
            payments: [],
          },
        ],
      }),
    );
    await service
      .voidItem(actor([Permission.ORDER_VOID, Permission.ORDER_VOID_SENT]), 'o1', 'oi1', {
        quantity: 1,
        reasonId: REASON.id,
      })
      .catch(() => undefined); // response read is mocked out
    expect(context.addKotItemVoided).toHaveBeenCalledWith('ki1', 1, 'PREPARING');
    expect(context.settleTickets).toHaveBeenCalledWith(['k1']);
    expect(context.createVoids.mock.calls[0]?.[0]).toEqual([
      expect.objectContaining({
        kotItemId: 'ki1',
        quantity: 1,
        kotStatusAtVoid: 'PREPARING',
        resolutionStatus: 'PENDING_RESOLUTION',
      }),
    ]);
    expect(context.updateLine).toHaveBeenCalledWith('oi1', { voidedQuantity: 1, cancel: false });
    const totals = context.updateBill.mock.calls[0]?.[0];
    expect(context.updateBill.mock.calls[0]?.[1]).toMatchObject({ kind: 'ITEM_VOIDED' });
    expect(totals?.subtotal?.toString()).toBe('520');
    expect(totals?.totalAmount?.toString()).toBe('546');
  });

  const openBill = {
    id: 'b1',
    status: 'OPEN' as const,
    gstRate: new Prisma.Decimal(5),
    discountAmount: new Prisma.Decimal(0),
    ...NO_EXTRAS,
    payments: [],
  };
  const manager = actor([Permission.ORDER_VOID, Permission.ORDER_VOID_SENT]);

  it('keeps an approved discount above the staff cap after a void (REST-133)', async () => {
    const order = orderRecord({
      bills: [{ ...openBill, discountAmount: new Prisma.Decimal(390), discountApprovedById: 'm1' }],
    });
    const { service, context } = setup(order);
    await service
      .voidItem(manager, 'o1', 'oi1', { quantity: 1, reasonId: REASON.id })
      .catch(() => undefined);
    const totals = context.updateBill.mock.calls[0]?.[0];
    // Subtotal 520: the staff cap would be 104, but the approved 390 only clamps to the subtotal.
    expect(totals?.subtotal?.toString()).toBe('520');
    expect(totals?.discountAmount?.toString()).toBe('390');
  });

  it('clamps comped units to the billed units left after a void (REST-133)', async () => {
    const order = orderRecord({ bills: [openBill] });
    order.items[0] = { ...order.items[0]!, compedQuantity: 3 };
    const { service, context } = setup(order);
    await service
      .voidItem(manager, 'o1', 'oi1', { quantity: 1, reasonId: REASON.id })
      .catch(() => undefined);
    expect(context.updateLine).toHaveBeenCalledWith('oi1', {
      voidedQuantity: 1,
      compedQuantity: 2,
      cancel: false,
    });
    const totals = context.updateBill.mock.calls[0]?.[0];
    expect(totals?.subtotal?.toString()).toBe('0');
    expect(totals?.compAmount?.toString()).toBe('520');
  });

  it('keeps a started unit on the bill when the reason presets "guest still pays"', async () => {
    const order = orderRecord({ bills: [openBill] });
    order.items[0] = {
      ...order.items[0]!,
      quantity: 1,
      sentQuantity: 1,
      kotItems: [
        { ...order.items[0]!.kotItems[0]!, status: 'READY', quantity: 1, readyQuantity: 1 },
      ],
    };
    const { service, context } = setup(order, true);
    await service.voidItem(manager, 'o1', 'oi1', { reasonId: REASON.id }).catch(() => undefined);
    expect(context.createVoids.mock.calls[0]?.[0]).toEqual([
      expect.objectContaining({ kotItemId: 'ki1', chargedToGuest: true }),
    ]);
    // Every unit voided, but the line stays (billed) instead of being cancelled.
    expect(context.updateLine).toHaveBeenCalledWith('oi1', {
      voidedQuantity: 1,
      chargedVoidQuantity: 1,
      cancel: false,
    });
    const [totals, event] = context.updateBill.mock.calls[0] ?? [];
    expect(totals?.subtotal?.toString()).toBe('260');
    expect(event).toMatchObject({ kind: 'ITEM_VOIDED', data: { charged: true } });
  });

  it('lets the user switch the preset off and takes the unit off the bill', async () => {
    const { service, context } = setup(orderRecord({ bills: [openBill] }), true);
    await service
      .voidItem(manager, 'o1', 'oi1', { quantity: 1, reasonId: REASON.id, chargeGuest: false })
      .catch(() => undefined);
    expect(context.createVoids.mock.calls[0]?.[0]).toEqual([
      expect.objectContaining({ chargedToGuest: false }),
    ]);
    expect(context.updateLine).toHaveBeenCalledWith('oi1', { voidedQuantity: 1, cancel: false });
    expect(context.updateBill.mock.calls[0]?.[0]?.subtotal?.toString()).toBe('520');
  });

  it('never charges units the kitchen had not started', async () => {
    const order = orderRecord({ kots: [{ id: 'k1', status: 'PENDING', voidedAt: null }] });
    order.items[0] = {
      ...order.items[0]!,
      kotItems: [{ ...order.items[0]!.kotItems[0]!, status: 'PENDING' }],
    };
    const { service, context } = setup(order, true);
    await service
      .voidItem(actor([Permission.ORDER_VOID]), 'o1', 'oi1', {
        quantity: 1,
        reasonId: REASON.id,
        chargeGuest: true,
      })
      .catch(() => undefined);
    expect(context.createVoids.mock.calls[0]?.[0]).toEqual([
      expect.objectContaining({ resolutionStatus: 'NOT_REQUIRED', chargedToGuest: false }),
    ]);
    expect(context.updateLine).toHaveBeenCalledWith('oi1', { voidedQuantity: 1, cancel: false });
  });

  it('takes unsent units off the line quantity without a resolution', async () => {
    const order = orderRecord({ kots: [] });
    order.items[0] = { ...order.items[0]!, sentQuantity: 0, kotItems: [] };
    const { service, context } = setup(order);
    await service
      .voidItem(actor([Permission.ORDER_VOID]), 'o1', 'oi1', { quantity: 2, reasonId: REASON.id })
      .catch(() => undefined);
    expect(context.updateLine).toHaveBeenCalledWith('oi1', {
      quantity: 1,
      voidedQuantity: 0,
      cancel: false,
    });
    expect(context.createVoids.mock.calls[0]?.[0]).toEqual([
      expect.objectContaining({ kotItemId: null, quantity: 2, resolutionStatus: 'NOT_REQUIRED' }),
    ]);
  });

  it('refuses when a guest already paid part of the bill', async () => {
    const { service } = setup(
      orderRecord({ qrSessions: [{ id: 's1', shares: [{ id: 'sh1', status: 'PAID' }] }] }),
    );
    await expect(
      service.voidItem(actor([Permission.ORDER_VOID_SENT]), 'o1', 'oi1', { reasonId: REASON.id }),
    ).rejects.toThrow(ConflictException);
  });
});

describe('VoidsService.voidOrder', () => {
  it('refuses once any ticket is being prepared', async () => {
    const { service } = setup(orderRecord());
    await expect(
      service.voidOrder(actor([Permission.ORDER_VOID]), 'o1', {
        reasonId: REASON.id,
        releaseTable: true,
      }),
    ).rejects.toThrow(ConflictException);
  });

  it('soft-deletes a pending order, cancels its bill and frees the table', async () => {
    const order = orderRecord({
      kots: [{ id: 'k1', status: 'PENDING', voidedAt: null }],
      bills: [
        {
          id: 'b1',
          status: 'OPEN',
          gstRate: new Prisma.Decimal(5),
          discountAmount: new Prisma.Decimal(0),
          ...NO_EXTRAS,
          payments: [],
        },
      ],
      qrSessions: [{ id: 's1', shares: [] }],
    });
    order.items[0] = {
      ...order.items[0]!,
      quantity: 4,
      kotItems: [{ ...order.items[0]!.kotItems[0]!, status: 'PENDING' }],
    };
    const { service, context } = setup(order);
    await service
      .voidOrder(actor([Permission.ORDER_VOID]), 'o1', { reasonId: REASON.id, releaseTable: true })
      .catch(() => undefined);
    expect(context.createVoids.mock.calls[0]?.[0]).toEqual([
      expect.objectContaining({ kotItemId: 'ki1', quantity: 3, resolutionStatus: 'NOT_REQUIRED' }),
      expect.objectContaining({ kotItemId: null, quantity: 1 }),
    ]);
    expect(context.updateLine).toHaveBeenCalledWith('oi1', { voidedQuantity: 3, cancel: true });
    expect(context.settleTickets).toHaveBeenCalledWith(['k1']);
    expect(context.updateBill).toHaveBeenCalledWith(
      { status: 'CANCELLED', cancellationReason: REASON.name },
      expect.objectContaining({ kind: 'CANCELLED', actorId: 'u-captain', reason: REASON.name }),
    );
    expect(context.closeQrSessions).toHaveBeenCalledWith(['s1'], expect.any(Date));
    expect(context.softDeleteOrder).toHaveBeenCalled();
    expect(context.cancelReservation).toHaveBeenCalledWith('res1', REASON.name);
    expect(context.reconcileTable).toHaveBeenCalled();
  });
});

describe('VoidsService.resolve', () => {
  function resolution(
    status: 'PENDING_RESOLUTION' | 'SERVED_ELSEWHERE',
    won = true,
    at: {
      kotStatusAtVoid?: 'PREPARING' | 'READY' | 'COMPLETED';
      destination?: 'KITCHEN' | 'BAR';
      chargedToGuest?: boolean;
      target?: { tableNumber: string; kotNumber: string; free: number } | null;
    } = {},
  ) {
    const context = {
      serveTarget: jest.fn().mockResolvedValue(at.target ?? null),
      record: {
        id: 'v1',
        resolutionStatus: status,
        quantity: 1,
        kotItemId: 'ki1',
        kotStatusAtVoid: at.kotStatusAtVoid ?? 'PREPARING',
        chargedToGuest: at.chargedToGuest ?? false,
        kotItem: {
          quantity: 3,
          kot: { kotNumber: 'KOT-000104', destination: at.destination ?? 'KITCHEN' },
        },
      },
      shares: jest.fn().mockResolvedValue([{ stockItemId: 'paneer' }]),
      returnToStock: jest.fn(),
      resolve: jest.fn().mockResolvedValue(won),
    };
    const repository = {
      withResolution: jest.fn((_r: string, _v: string, run: (c: typeof context) => unknown) =>
        run(context),
      ),
      findVoid: jest.fn().mockResolvedValue(null),
    } as unknown as VoidsRepository;
    const service = new VoidsService(
      repository,
      {} as OrdersRepository,
      {} as QrRealtimePublisher,
      {} as NotificationsService,
      {} as ThermalPrintingService,
      {} as LossFlagService,
      {} as WasteService,
      {} as OrdersService,
    );
    return { service, context };
  }

  it('puts the voided share back in stock', async () => {
    const { service, context } = resolution('PENDING_RESOLUTION');
    await service
      .resolve(actor([Permission.WASTE_LOG]), 'v1', { action: 'RETURN_TO_STOCK' })
      .catch(() => undefined); // the final read is mocked out
    expect(context.returnToStock).toHaveBeenCalledWith(
      [{ stockItemId: 'paneer' }],
      'u-captain',
      'Void put back · KOT-000104',
    );
    expect(context.resolve).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'RETURNED_TO_STOCK' }),
    );
  });

  it('refuses to put a cooked kitchen dish back in stock', async () => {
    const { service, context } = resolution('PENDING_RESOLUTION', true, {
      kotStatusAtVoid: 'READY',
    });
    await expect(
      service.resolve(actor([Permission.WASTE_LOG]), 'v1', { action: 'RETURN_TO_STOCK' }),
    ).rejects.toThrow(ConflictException);
    expect(context.returnToStock).not.toHaveBeenCalled();
    expect(context.resolve).not.toHaveBeenCalled();
  });

  it('puts a ready bar item (sealed bottle) back in stock', async () => {
    const { service, context } = resolution('PENDING_RESOLUTION', true, {
      kotStatusAtVoid: 'READY',
      destination: 'BAR',
    });
    await service
      .resolve(actor([Permission.WASTE_LOG]), 'v1', { action: 'RETURN_TO_STOCK' })
      .catch(() => undefined);
    expect(context.returnToStock).toHaveBeenCalled();
  });

  it('gives a charged void to the guest without touching stock', async () => {
    const { service, context } = resolution('PENDING_RESOLUTION', true, {
      kotStatusAtVoid: 'COMPLETED',
      chargedToGuest: true,
    });
    await service
      .resolve(actor([Permission.WASTE_LOG]), 'v1', { action: 'GIVEN_TO_GUEST' })
      .catch(() => undefined);
    expect(context.returnToStock).not.toHaveBeenCalled();
    expect(context.resolve).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'GIVEN_TO_GUEST' }),
    );
  });

  it('refuses "given to guest" for a void the guest did not pay for', async () => {
    const { service, context } = resolution('PENDING_RESOLUTION', true, {
      kotStatusAtVoid: 'READY',
    });
    await expect(
      service.resolve(actor([Permission.WASTE_LOG]), 'v1', { action: 'GIVEN_TO_GUEST' }),
    ).rejects.toThrow(ConflictException);
    expect(context.resolve).not.toHaveBeenCalled();
  });

  it('links a dish served to another table, puts its stock back and saves the link', async () => {
    const { service, context } = resolution('PENDING_RESOLUTION', true, {
      kotStatusAtVoid: 'READY',
      target: { tableNumber: 'T9', kotNumber: 'KOT-000120', free: 2 },
    });
    await service
      .resolve(actor([Permission.WASTE_LOG]), 'v1', {
        action: 'SERVED_ELSEWHERE',
        servedToKotItemId: 'ki-t9',
      })
      .catch(() => undefined);
    expect(context.serveTarget).toHaveBeenCalledWith('ki-t9');
    // That table's ticket deducts the dish, so this one's stock comes back: one dish, one deduction.
    expect(context.returnToStock).toHaveBeenCalledWith(
      [{ stockItemId: 'paneer' }],
      'u-captain',
      'Served to T9 · KOT-000120',
    );
    expect(context.resolve).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'SERVED_ELSEWHERE', servedToKotItemId: 'ki-t9' }),
    );
  });

  it('refuses a ticket line that is another dish, served, or already covered', async () => {
    const { service, context } = resolution('PENDING_RESOLUTION', true, {
      kotStatusAtVoid: 'READY',
      target: null,
    });
    await expect(
      service.resolve(actor([Permission.WASTE_LOG]), 'v1', {
        action: 'SERVED_ELSEWHERE',
        servedToKotItemId: 'ki-other',
      }),
    ).rejects.toThrow(ConflictException);
    expect(context.returnToStock).not.toHaveBeenCalled();
    expect(context.resolve).not.toHaveBeenCalled();
  });

  it('keeps stock deducted for an unlinked "served elsewhere"', async () => {
    const { service, context } = resolution('PENDING_RESOLUTION', true, {
      kotStatusAtVoid: 'READY',
    });
    await service
      .resolve(actor([Permission.WASTE_LOG]), 'v1', { action: 'SERVED_ELSEWHERE', note: 'T9' })
      .catch(() => undefined);
    expect(context.serveTarget).not.toHaveBeenCalled();
    expect(context.returnToStock).not.toHaveBeenCalled();
  });

  it('tells the second teammate it was already resolved', async () => {
    const { service, context } = resolution('SERVED_ELSEWHERE');
    await expect(
      service.resolve(actor([Permission.WASTE_LOG]), 'v1', { action: 'SERVED_ELSEWHERE' }),
    ).rejects.toThrow(ConflictException);
    expect(context.resolve).not.toHaveBeenCalled();
  });

  it('loses a race cleanly when the conditional update finds it resolved', async () => {
    const { service } = resolution('PENDING_RESOLUTION', false);
    await expect(
      service.resolve(actor([Permission.WASTE_LOG]), 'v1', { action: 'SERVED_ELSEWHERE' }),
    ).rejects.toThrow(ConflictException);
  });
});

describe('VoidsService.wasteItem', () => {
  const openBill = {
    id: 'b1',
    status: 'OPEN' as const,
    gstRate: new Prisma.Decimal(5),
    discountAmount: new Prisma.Decimal(0),
    ...NO_EXTRAS,
    payments: [],
  };
  const captain = actor([Permission.ORDER_READ, Permission.WASTE_LOG]);
  const cook = { ...actor([Permission.KOT_UPDATE_STATUS, Permission.WASTE_LOG]), userId: 'u-cook' };

  it('lets a captain waste a started dish with a photo and takes it off the bill', async () => {
    const { service, context, waste } = setup(orderRecord({ bills: [openBill] }));
    await service
      .wasteItem(
        captain,
        'o1',
        'oi1',
        { source: 'ORDER', quantity: 1, wasteReasonId: WASTE_REASON },
        PHOTO,
      )
      .catch(() => undefined); // response read is mocked out
    expect(context.createVoids.mock.calls[0]?.[0]).toEqual([
      expect.objectContaining({
        kotItemId: 'ki1',
        quantity: 1,
        resolutionStatus: 'PENDING_RESOLUTION',
        chargedToGuest: false,
      }),
    ]);
    expect(context.createVoids.mock.calls[0]?.[1]).toMatchObject({
      reasonId: null,
      reasonName: 'Waste · Dropped',
    });
    expect(context.updateLine).toHaveBeenCalledWith('oi1', { voidedQuantity: 1, cancel: false });
    expect(context.updateBill.mock.calls[0]?.[0]?.subtotal?.toString()).toBe('520');
    expect(waste.create).toHaveBeenCalledWith(
      captain,
      expect.objectContaining({ kotItemVoidId: 'v1', reasonId: WASTE_REASON }),
      PHOTO,
      { photoLater: false, fromServiceWaste: true },
    );
  });

  it('needs a photo from the order screen', async () => {
    const { service, context } = setup(orderRecord());
    await expect(
      service.wasteItem(
        captain,
        'o1',
        'oi1',
        { source: 'ORDER', quantity: 1, wasteReasonId: WASTE_REASON },
        undefined,
      ),
    ).rejects.toThrow('Take a photo of the waste');
    expect(context.createVoids).not.toHaveBeenCalled();
  });

  it('refuses units the kitchen has not started', async () => {
    const order = orderRecord();
    const line = order.items[0]!;
    line.kotItems[0]!.status = 'PENDING';
    const { service } = setup(order);
    await expect(
      service.wasteItem(
        captain,
        'o1',
        'oi1',
        { source: 'ORDER', quantity: 1, wasteReasonId: WASTE_REASON },
        PHOTO,
      ),
    ).rejects.toThrow(ConflictException);
  });

  it('keeps a dish wasted at the station on the bill and tells the captain', async () => {
    const { service, context, waste, notifications } = setup(orderRecord({ bills: [openBill] }));
    await service
      .wasteItem(
        cook,
        'o1',
        'oi1',
        { source: 'STATION', kotItemId: 'ki1', quantity: 1, wasteReasonId: WASTE_REASON },
        undefined,
      )
      .catch(() => undefined);
    expect(context.createVoids.mock.calls[0]?.[0]).toEqual([
      expect.objectContaining({ chargedToGuest: true, stationWaste: 'AWAITING_CAPTAIN' }),
    ]);
    expect(context.updateLine).toHaveBeenCalledWith('oi1', {
      voidedQuantity: 1,
      chargedVoidQuantity: 1,
      cancel: false,
    });
    expect(context.updateBill).not.toHaveBeenCalled();
    expect(waste.create).toHaveBeenCalledWith(cook, expect.anything(), undefined, {
      photoLater: true,
      fromServiceWaste: true,
    });
    expect((notifications.deliver as jest.Mock).mock.calls[0]?.[1]).toEqual(['u-captain']);
  });

  it('wastes only units still at the station, not ones already served (REST-182)', async () => {
    const partServed = () => {
      const order = orderRecord();
      Object.assign(order.items[0]!.kotItems[0]!, { readyQuantity: 1, servedQuantity: 1 });
      return order;
    };
    const waste = (quantity: number) =>
      ({ source: 'STATION', kotItemId: 'ki1', quantity, wasteReasonId: WASTE_REASON }) as const;

    const one = setup(partServed());
    await one.service.wasteItem(cook, 'o1', 'oi1', waste(1), undefined).catch(() => undefined);
    expect(one.context.addKotItemVoided.mock.calls).toEqual([['ki1', 1, 'PREPARING']]);

    const tooMany = setup(partServed());
    await expect(tooMany.service.wasteItem(cook, 'o1', 'oi1', waste(3), undefined)).rejects.toThrow(
      'Only 2 of this item are still at the station.',
    );
    expect(tooMany.context.addKotItemVoided).not.toHaveBeenCalled();
  });

  it('keeps a dish on the bill when the guest still pays, and tells no one', async () => {
    const { service, context, notifications } = setup(orderRecord({ bills: [openBill] }));
    await service
      .wasteItem(
        captain,
        'o1',
        'oi1',
        { source: 'ORDER', quantity: 1, wasteReasonId: WASTE_REASON, chargeGuest: true },
        PHOTO,
      )
      .catch(() => undefined);
    const rows = context.createVoids.mock.calls[0]?.[0] as Record<string, unknown>[];
    expect(rows[0]).toMatchObject({ chargedToGuest: true });
    expect(rows[0]).not.toHaveProperty('stationWaste');
    expect(context.updateLine).toHaveBeenCalledWith('oi1', {
      voidedQuantity: 1,
      chargedVoidQuantity: 1,
      cancel: false,
    });
    expect(context.updateBill).not.toHaveBeenCalled();
    expect(notifications.deliver).not.toHaveBeenCalled();
  });
});

describe('VoidsService.settleKitchenWaste', () => {
  const openBill = {
    id: 'b1',
    status: 'OPEN' as const,
    gstRate: new Prisma.Decimal(5),
    discountAmount: new Prisma.Decimal(0),
    ...NO_EXTRAS,
    payments: [],
  };
  const captain = actor([Permission.ORDER_WRITE]);
  function wastedOrder() {
    const order = orderRecord({ bills: [openBill] });
    Object.assign(order.items[0]!, { voidedQuantity: 1, chargedVoidQuantity: 1 });
    return order;
  }

  it('remakes: one more unit to send, the wasted one stops being billed, then fires it', async () => {
    const { service, context, ordersService, repository } = setup(wastedOrder());
    (repository.findVoids as jest.Mock).mockResolvedValue([{ orderItemId: 'oi1' }]);
    await service
      .settleKitchenWaste(captain, 'o1', 'v1', { decision: 'REMAKE' })
      .catch(() => undefined);
    expect(context.settleStationWaste).toHaveBeenCalledWith('v1', 'REMADE');
    expect(context.updateLine).toHaveBeenCalledWith('oi1', {
      quantity: 4,
      chargedVoidQuantity: -1,
      cancel: false,
    });
    expect(context.updateBill).not.toHaveBeenCalled();
    expect(ordersService.fire).toHaveBeenCalledWith(captain, 'o1', { itemIds: ['oi1'] });
  });

  it('takes the wasted unit off the bill', async () => {
    const { service, context, ordersService } = setup(wastedOrder());
    await service
      .settleKitchenWaste(captain, 'o1', 'v1', { decision: 'TAKE_OFF_BILL' })
      .catch(() => undefined);
    expect(context.settleStationWaste).toHaveBeenCalledWith('v1', 'TAKEN_OFF_BILL');
    expect(context.updateLine).toHaveBeenCalledWith('oi1', {
      chargedVoidQuantity: -1,
      cancel: false,
    });
    // 3 ordered − 1 voided + 0 still charged = 2 × 260.
    expect(context.updateBill.mock.calls[0]?.[0]?.subtotal?.toString()).toBe('520');
    expect(ordersService.fire).not.toHaveBeenCalled();
  });

  it('tells the second captain it was already handled', async () => {
    const { service, context } = setup(wastedOrder());
    context.awaitingStationWaste.mockResolvedValue(null);
    await expect(
      service.settleKitchenWaste(captain, 'o1', 'v1', { decision: 'TAKE_OFF_BILL' }),
    ).rejects.toThrow(ConflictException);
  });
});

describe('VoidsService.wasteVoid', () => {
  const captain = actor([Permission.ORDER_READ, Permission.WASTE_LOG]);

  it('needs a photo from the void dialog', async () => {
    const { service, waste } = setup(orderRecord());
    await expect(
      service.wasteVoid(captain, 'v1', { source: 'ORDER', wasteReasonId: WASTE_REASON }, undefined),
    ).rejects.toThrow('Take a photo of the waste');
    expect(waste.create).not.toHaveBeenCalled();
  });

  it('only lets a display skip the photo', async () => {
    const { service, waste } = setup(orderRecord());
    await expect(
      service.wasteVoid(
        captain,
        'v1',
        { source: 'STATION', wasteReasonId: WASTE_REASON },
        undefined,
      ),
    ).rejects.toThrow(ForbiddenException);
    expect(waste.create).not.toHaveBeenCalled();
  });
});
