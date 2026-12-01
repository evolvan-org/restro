import { ConflictException, ForbiddenException } from '@nestjs/common';
import { Prisma } from '@rms/db';
import { Permission } from '@rms/permissions';

import type { Actor } from '../common/auth/authenticated-request';
import type { QrRealtimePublisher } from '../notifications/qr-realtime.publisher';
import type { OrdersRepository } from '../orders/orders.repository';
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

function setup(order: VoidOrderRecord) {
  const context = {
    order,
    reason: jest.fn().mockResolvedValue({ ...REASON, requiresNote: false }),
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
  return { service: new VoidsService(repository, orders, qr), context };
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
    expect(totals?.subtotal?.toString()).toBe('520');
    expect(totals?.totalAmount?.toString()).toBe('546');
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
    expect(context.updateBill).toHaveBeenCalledWith({
      status: 'CANCELLED',
      cancellationReason: REASON.name,
    });
    expect(context.closeQrSessions).toHaveBeenCalledWith(['s1'], expect.any(Date));
    expect(context.softDeleteOrder).toHaveBeenCalled();
    expect(context.cancelReservation).toHaveBeenCalledWith('res1', REASON.name);
    expect(context.reconcileTable).toHaveBeenCalled();
  });
});
