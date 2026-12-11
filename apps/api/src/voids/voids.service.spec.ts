import { ConflictException, ForbiddenException } from '@nestjs/common';
import { Prisma } from '@rms/db';
import { Permission } from '@rms/permissions';

import type { Actor } from '../common/auth/authenticated-request';
import type { LossFlagService } from '../loss/loss-flag.service';
import type { NotificationsService } from '../notifications/notifications.service';
import type { QrRealtimePublisher } from '../notifications/qr-realtime.publisher';
import type { OrdersRepository } from '../orders/orders.repository';
import type { ThermalPrintingService } from '../thermal-printing/thermal-printing.service';
import type { LockedVoidContext, VoidOrderRecord, VoidsRepository } from './voids.repository';
import { VoidsService } from './voids.service';

const REASON = { id: '00000000-0000-4000-8000-0000000000aa', name: 'Guest changed mind' };

function actor(permissions: Permission[]): Actor {
  return {
    userId: 'u-captain',
    restaurantId: 'r1',
    roleId: 'role1',
    role: 'CAPTAIN',
    isOwner: false,
    permissions,
    emailVerifiedAt: null,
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
    bill: null,
    kots: [{ id: 'k1', status: 'PREPARING', voidedAt: null }],
    items: [
      {
        id: 'oi1',
        quantity: 3,
        voidedQuantity: 0,
        chargedVoidQuantity: 0,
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
    updateLine: jest.fn(),
    addKotItemVoided: jest.fn(),
    retireEmptyTickets: jest.fn(),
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
  return {
    service: new VoidsService(repository, orders, qr, notifications, printing, flags),
    context,
    flags,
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
        bill: {
          id: 'b1',
          status: 'OPEN',
          gstRate: new Prisma.Decimal(5),
          discountAmount: new Prisma.Decimal(0),
        },
      }),
    );
    await service
      .voidItem(actor([Permission.ORDER_VOID, Permission.ORDER_VOID_SENT]), 'o1', 'oi1', {
        quantity: 1,
        reasonId: REASON.id,
      })
      .catch(() => undefined); // response read is mocked out
    expect(context.addKotItemVoided).toHaveBeenCalledWith('ki1', 1);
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
  };
  const manager = actor([Permission.ORDER_VOID, Permission.ORDER_VOID_SENT]);

  it('keeps a started unit on the bill when the reason presets "guest still pays"', async () => {
    const order = orderRecord({ bill: openBill });
    order.items[0] = {
      ...order.items[0]!,
      quantity: 1,
      sentQuantity: 1,
      kotItems: [{ ...order.items[0]!.kotItems[0]!, status: 'READY', quantity: 1 }],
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
    const { service, context } = setup(orderRecord({ bill: openBill }), true);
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
      bill: {
        id: 'b1',
        status: 'OPEN',
        gstRate: new Prisma.Decimal(5),
        discountAmount: new Prisma.Decimal(0),
      },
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
    expect(context.retireEmptyTickets).toHaveBeenCalledWith(['k1']);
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
    } = {},
  ) {
    const context = {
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
