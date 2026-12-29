import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { qrFloorResponseSchema } from '@rms/api-contract';
import { Prisma } from '@rms/db';
import { Permission } from '@rms/permissions';

import type { BillsService } from '../bills/bills.service';
import type { Actor } from '../common/auth/authenticated-request';
import type { NotificationsService } from '../notifications/notifications.service';
import type { QrRealtimePublisher } from '../notifications/qr-realtime.publisher';
import type { RazorpayPaymentsService } from '../payments/razorpay-payments.service';
import type { ThermalPrintingService } from '../thermal-printing/thermal-printing.service';
import type { QrGuestRepository } from './qr-guest.repository';
import type { QrNotifier } from './qr-notifier.service';
import type { QrStaffRepository } from './qr-staff.repository';
import { QrStaffService } from './qr-staff.service';

const captain = (userId: string): Actor =>
  ({
    userId,
    restaurantId: 'r1',
    roleId: 'role',
    role: 'CAPTAIN',
    isOwner: false,
    permissions: [
      Permission.QR_ORDER_READ,
      Permission.QR_ORDER_APPROVE,
      Permission.TABLE_BE_CAPTAIN,
    ],
    emailVerifiedAt: null,
    features: [],
    subscription: null,
  }) as Actor;
const manager: Actor = {
  ...captain('meera'),
  role: 'MANAGER',
  permissions: [Permission.QR_ORDER_READ, Permission.QR_ORDER_APPROVE, Permission.QR_ORDER_MANAGE],
};

function setup(round: { status: string; ownerCaptainUserId: string | null }) {
  const approveRound = jest
    .fn()
    .mockResolvedValue({ kind: 'approved', kotIds: ['k1', 'k2'], orderId: 'o1', tableId: 't1' });
  const repository = {
    findRestaurantQrState: jest.fn().mockResolvedValue({
      qrOrderingEnabled: true,
      qrEscalationMinutes: 3,
      defaultGstRate: new Prisma.Decimal(5),
      liquorVatRate: new Prisma.Decimal(0),
      serviceChargeEnabled: false,
      serviceChargePercent: new Prisma.Decimal(0),
    }),
    withLockedRound: jest.fn((_r: string, _id: string, run: (c: unknown) => unknown) =>
      run({
        round: { id: 'round-1', sessionId: 's1', tableId: 't7', roundNumber: 1, ...round },
        tx: {},
        seatedIds: [],
      }),
    ),
    approveRound,
    rejectRound: jest.fn(),
    findRound: jest.fn().mockResolvedValue(null),
    findCaptainCandidate: jest.fn(),
    floor: jest.fn(),
    resolveStaleAlerts: jest.fn().mockResolvedValue(1),
    findAlerts: jest.fn().mockResolvedValue([]),
    countMyWaiting: jest.fn().mockResolvedValue({ count: 0, oldest: null }),
    countOpenAlerts: jest.fn().mockResolvedValue(0),
  };
  const notifications = { ticketSent: jest.fn() };
  const notifier = { live: jest.fn(), roundSubmitted: jest.fn() };
  const service = new QrStaffService(
    repository as unknown as QrStaffRepository,
    {} as QrGuestRepository,
    notifier as unknown as QrNotifier,
    {} as QrRealtimePublisher,
    {} as BillsService,
    notifications as unknown as NotificationsService,
    { scheduleAutomatic: jest.fn() } as unknown as ThermalPrintingService,
    { closeOpenLinks: jest.fn() } as unknown as RazorpayPaymentsService,
  );
  return { service, repository, notifications, approveRound };
}

describe('QrStaffService.canAct', () => {
  const { service } = setup({ status: 'AWAITING_APPROVAL', ownerCaptainUserId: 'arjun' });
  it('lets the owner captain and managers act; other captains only see', () => {
    expect(service.canAct(captain('arjun'), { ownerCaptainUserId: 'arjun' })).toBe(true);
    expect(service.canAct(captain('priya'), { ownerCaptainUserId: 'arjun' })).toBe(false);
    expect(service.canAct(manager, { ownerCaptainUserId: 'arjun' })).toBe(true);
    expect(
      service.canAct(
        { ...captain('x'), isOwner: true, permissions: [] },
        { ownerCaptainUserId: 'arjun' },
      ),
    ).toBe(true);
  });
});

describe('QrStaffService.approve', () => {
  it('forbids another captain from approving', async () => {
    const { service, approveRound } = setup({
      status: 'AWAITING_APPROVAL',
      ownerCaptainUserId: 'arjun',
    });
    await expect(
      service.approve(captain('priya'), 'round-1', { items: [] }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(approveRound).not.toHaveBeenCalled();
  });

  it('refuses a round that was already decided', async () => {
    const { service } = setup({ status: 'APPROVED', ownerCaptainUserId: 'arjun' });
    await expect(
      service.approve(captain('arjun'), 'round-1', { items: [] }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('asks for a reject when every item was removed', async () => {
    const { service, approveRound } = setup({
      status: 'AWAITING_APPROVAL',
      ownerCaptainUserId: 'arjun',
    });
    approveRound.mockResolvedValue({ kind: 'empty' });
    await expect(
      service.approve(captain('arjun'), 'round-1', { items: [] }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('lets a manager approve an escalated round and sends the KOTs to the stations', async () => {
    const { service, notifications, approveRound } = setup({
      status: 'AWAITING_APPROVAL',
      ownerCaptainUserId: 'arjun',
    });
    await service
      .approve(manager, 'round-1', {
        items: [
          { id: 'i1', quantity: 1, outOfStock: false },
          { id: 'i2', servingGroup: 3, outOfStock: false },
        ],
      })
      .catch(() => undefined); // detail re-read is not mocked
    expect(approveRound).toHaveBeenCalledWith(
      {},
      expect.objectContaining({
        approverUserId: 'meera',
        edits: new Map([
          ['i1', { quantity: 1, outOfStock: false }],
          ['i2', { servingGroup: 3, outOfStock: false }],
        ]),
      }),
    );
    expect(notifications.ticketSent).toHaveBeenCalledWith('r1', ['k1', 'k2']);
  });
});

describe('QrStaffService.assignCaptain', () => {
  it('rejects users who are not eligible to be captains', async () => {
    const { service, repository } = setup({
      status: 'AWAITING_APPROVAL',
      ownerCaptainUserId: 'arjun',
    });
    repository.findCaptainCandidate.mockResolvedValue({
      id: 'rina',
      name: 'Rina',
      status: 'ACTIVE',
      role: { name: 'RECEPTION', isOwner: false, permissions: [{ permissionKey: 'order:read' }] },
    });
    await expect(
      service.assignCaptain(manager, 't7', { captainUserId: 'rina', moveWaitingOrders: true }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('QrStaffService alerts', () => {
  it('closes alerts whose cause is gone before listing them', async () => {
    const { service, repository } = setup({
      status: 'AWAITING_APPROVAL',
      ownerCaptainUserId: 'arjun',
    });
    await service.alerts(manager);
    expect(repository.resolveStaleAlerts).toHaveBeenCalledWith('r1', expect.any(Date));
    expect(repository.resolveStaleAlerts.mock.invocationCallOrder[0]).toBeLessThan(
      repository.findAlerts.mock.invocationCallOrder[0] ?? Infinity,
    );
  });

  it('keeps the manager badge count in step, and skips the cleanup for captains', async () => {
    const managerSetup = setup({ status: 'AWAITING_APPROVAL', ownerCaptainUserId: 'arjun' });
    await managerSetup.service.summary(manager);
    expect(managerSetup.repository.resolveStaleAlerts).toHaveBeenCalled();
    const captainSetup = setup({ status: 'AWAITING_APPROVAL', ownerCaptainUserId: 'arjun' });
    await captainSetup.service.summary(captain('arjun'));
    expect(captainSetup.repository.resolveStaleAlerts).not.toHaveBeenCalled();
  });
});

describe('QrStaffService.floor', () => {
  const tableId = '00000000-0000-4000-8000-000000000001';
  const emptyTableId = '00000000-0000-4000-8000-000000000002';
  const firstRoundId = '00000000-0000-4000-8000-000000000003';
  const secondRoundId = '00000000-0000-4000-8000-000000000004';
  const submittedAt = new Date('2026-12-09T10:00:00Z');

  it('links the oldest pending round only for staff with QR order read permission', async () => {
    const { service, repository } = setup({
      status: 'AWAITING_APPROVAL',
      ownerCaptainUserId: 'arjun',
    });
    repository.floor.mockResolvedValue({
      tables: [
        { id: tableId, captainUserId: 'arjun' },
        { id: emptyTableId, captainUserId: null },
      ],
      waiting: [
        { id: firstRoundId, tableId, submittedAt, escalatedAt: null },
        {
          id: secondRoundId,
          tableId,
          submittedAt: new Date('2026-12-09T10:01:00Z'),
          escalatedAt: null,
        },
      ],
      billRequested: [],
    });

    const captainFloor = qrFloorResponseSchema.parse(await service.floor(captain('arjun')));
    expect(captainFloor.tables).toMatchObject([
      { tableId, waitingRoundId: firstRoundId, waitingSince: submittedAt.toISOString() },
      { tableId: emptyTableId, waitingRoundId: null, waitingSince: null },
    ]);

    const floorOnly = await service.floor({
      ...captain('arjun'),
      permissions: [Permission.FLOOR_READ],
    });
    expect(floorOnly.tables[0]).toMatchObject({
      tableId,
      waitingRoundId: null,
      waitingSince: submittedAt.toISOString(),
    });
  });
});

describe('QrStaffService payments', () => {
  const billView = (paid: string | null, total = '399') => ({
    status: 'OPEN',
    order: {
      id: 'o1',
      items: [
        {
          id: 'oi1',
          quantity: 1,
          voidedQuantity: 0,
          compedQuantity: 0,
          taxClassSnapshot: 'GST',
          unitPrice: new Prisma.Decimal(380),
          menuItem: { name: 'Dish', category: { taxClass: 'GST' } },
          qrRoundItems: [],
        },
      ],
      bills: [],
    },
    shares: paid
      ? [
          {
            id: 'sh0',
            status: 'PAID',
            paidAmount: new Prisma.Decimal(paid),
            amount: new Prisma.Decimal(paid),
          },
        ]
      : [],
    total,
  });

  function paymentSetup(
    view: unknown,
    settleQrSession = jest
      .fn()
      .mockResolvedValue({ billId: 'b1', tableId: 't7', closedSessions: ['s1'] }),
  ) {
    const base = setup({ status: 'AWAITING_APPROVAL', ownerCaptainUserId: 'arjun' });
    const tx = { marker: 'session-tx' };
    const repository = {
      ...base.repository,
      findSessionTable: jest.fn().mockResolvedValue({
        id: 's1',
        status: 'OPEN',
        table: { id: 't7', tableNumber: '7', captainUserId: 'arjun' },
      }),
      findShare: jest.fn().mockResolvedValue({ id: 'sh1', sessionId: 's1' }),
      markSharePaid: jest.fn().mockResolvedValue(1),
      withLockedSession: jest.fn(
        (_r: string, _s: string, run: (tx: unknown, found: boolean) => unknown) => run(tx, true),
      ),
      createPaidShare: jest.fn(),
      hasUpiQr: jest.fn().mockResolvedValue(false),
    };
    const guests = { findSessionView: jest.fn().mockResolvedValue(view) };
    const bills = {
      settleQrSession,
      announceClosedSessions: jest.fn(),
      sendQrSettlementReceipts: jest.fn(),
    };
    const notifier = { live: jest.fn() };
    const payments = { closeOpenLinks: jest.fn().mockResolvedValue(undefined) };
    const service = new QrStaffService(
      repository as unknown as QrStaffRepository,
      guests as unknown as QrGuestRepository,
      notifier as unknown as QrNotifier,
      {} as QrRealtimePublisher,
      bills as unknown as BillsService,
      {} as NotificationsService,
      { scheduleAutomatic: jest.fn() } as unknown as ThermalPrintingService,
      payments as unknown as RazorpayPaymentsService,
    );
    const finalBill = { settled: true } as Awaited<ReturnType<QrStaffService['bill']>>;
    jest.spyOn(service, 'bill').mockResolvedValue(finalBill);
    return { service, repository, guests, bills, notifier, payments, tx, finalBill };
  }

  it('closes the share’s open payment QR before staff record the share paid', async () => {
    const { service, repository, payments } = paymentSetup(billView(null));
    await service.recordSharePayment(captain('arjun'), 'sh1', { method: 'CASH', amount: '399.00' });
    expect(payments.closeOpenLinks).toHaveBeenCalledWith('r1', { qrShareId: 'sh1' });
    expect(payments.closeOpenLinks.mock.invocationCallOrder[0]).toBeLessThan(
      repository.markSharePaid.mock.invocationCallOrder[0]!,
    );
  });

  it('does not record the share when its payment QR was just paid online', async () => {
    const { service, repository, payments } = paymentSetup(billView(null));
    payments.closeOpenLinks.mockRejectedValue(
      new ConflictException('This share was just paid online'),
    );
    await expect(
      service.recordSharePayment(captain('arjun'), 'sh1', { method: 'CASH', amount: '399.00' }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(repository.markSharePaid).not.toHaveBeenCalled();
  });

  it('rejects a collection above what is still owed (₹399 payable)', async () => {
    const { service, repository, bills } = paymentSetup(billView(null));
    await expect(
      service.collectAtTable(captain('arjun'), 's1', { method: 'CASH', amount: '424.00' }),
    ).rejects.toThrow(BadRequestException);
    expect(repository.createPaidShare).not.toHaveBeenCalled();
    expect(bills.settleQrSession).not.toHaveBeenCalled();
  });

  it('records a part payment without settling the bill', async () => {
    const { service, repository, bills, notifier } = paymentSetup(billView(null));
    await service.collectAtTable(captain('arjun'), 's1', { method: 'CASH', amount: '200.00' });
    expect(repository.createPaidShare).toHaveBeenCalled();
    expect(bills.settleQrSession).not.toHaveBeenCalled();
    expect(bills.announceClosedSessions).not.toHaveBeenCalled();
    expect(notifier.live).toHaveBeenCalledWith('r1', ['s1'], { kind: 'bill.changed' });
  });

  it('settles the bill in the same transaction as the share that clears it', async () => {
    const { service, repository, bills, tx, finalBill } = paymentSetup(billView(null));
    await expect(
      service.recordSharePayment(captain('arjun'), 'sh1', { method: 'UPI', amount: '399.00' }),
    ).resolves.toBe(finalBill);
    expect(repository.markSharePaid).toHaveBeenCalledWith(tx, 'sh1', expect.anything());
    expect(bills.settleQrSession).toHaveBeenCalledWith(captain('arjun'), tx, 'o1', 's1', undefined);
    // Only after commit: guest phones go to "All paid" and the floor drops "Bill requested".
    expect(bills.announceClosedSessions).toHaveBeenCalledWith('r1', 't7', ['s1']);
    expect(bills.sendQrSettlementReceipts).toHaveBeenCalledWith(captain('arjun'), 'b1');
  });

  it('settles paise totals: ₹250 at 5% GST is due as ₹262.50, not ₹263', async () => {
    const view = billView(null);
    view.order.items[0]!.unitPrice = new Prisma.Decimal(250);
    const { service, bills } = paymentSetup(view);
    await expect(
      service.collectAtTable(captain('arjun'), 's1', { method: 'CASH', amount: '263.00' }),
    ).rejects.toThrow(BadRequestException);
    await service.collectAtTable(captain('arjun'), 's1', { method: 'CASH', amount: '262.50' });
    expect(bills.settleQrSession).toHaveBeenCalledTimes(1);
  });

  it('rolls the share back when the bill cannot be settled, so no guest sees “Paid”', async () => {
    const settle = jest
      .fn()
      .mockRejectedValue(
        new BadRequestException('The tender amounts must add up to the full amount due'),
      );
    const { service, bills, notifier } = paymentSetup(billView(null), settle);
    const attempt = service.recordSharePayment(captain('arjun'), 'sh1', {
      method: 'UPI',
      amount: '399.00',
    });
    // The error escapes the locked transaction callback, which makes Prisma roll it back.
    await expect(attempt).rejects.toBeInstanceOf(ConflictException);
    await expect(attempt).rejects.toThrow(/payment was not recorded.*full amount due/);
    expect(notifier.live).not.toHaveBeenCalled();
    expect(bills.announceClosedSessions).not.toHaveBeenCalled();
  });

  it('closes a bill stuck with whole-rupee shares, recording the extra paise as a tip', async () => {
    const view = billView('263.00');
    view.order.items[0]!.unitPrice = new Prisma.Decimal(250);
    const { service, bills, tx } = paymentSetup(view);
    await service.finalizePaidBill(captain('arjun'), 's1');
    expect(bills.settleQrSession).toHaveBeenCalledWith(
      captain('arjun'),
      tx,
      'o1',
      's1',
      new Prisma.Decimal('0.50'),
    );
  });

  it('refuses to close a bill the shares do not cover', async () => {
    const { service, bills } = paymentSetup(billView('200.00'));
    await expect(service.finalizePaidBill(captain('arjun'), 's1')).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(bills.settleQrSession).not.toHaveBeenCalled();
  });
});

describe('QrStaffService.floor', () => {
  it('shows "Bill requested" only for tables the repository reports as still waiting', async () => {
    const { service, repository } = setup({
      status: 'AWAITING_APPROVAL',
      ownerCaptainUserId: 'arjun',
    });
    Object.assign(repository, {
      floor: jest.fn().mockResolvedValue({
        tables: [
          { id: 't1', captainUserId: 'arjun' },
          { id: 't2', captainUserId: 'arjun' },
        ],
        waiting: [],
        billRequested: [{ tableId: 't1' }],
      }),
    });
    const floor = await service.floor(manager);
    expect(floor.tables.map((table) => [table.tableId, table.billRequested])).toEqual([
      ['t1', true],
      ['t2', false],
    ]);
  });
});
