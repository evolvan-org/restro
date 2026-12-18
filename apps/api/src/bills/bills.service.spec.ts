import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { API_ERROR_CODES, recordPaymentRequestSchema } from '@rms/api-contract';
import { Prisma } from '@rms/db';

import type { Actor } from '../common/auth/authenticated-request';
import type { LossFlagService } from '../loss/loss-flag.service';
import type { QrRealtimePublisher } from '../notifications/qr-realtime.publisher';
import type { WhatsAppSettingsRepository } from '../restaurant/whatsapp-settings.repository';
import type { WhatsAppService } from '../whatsapp/whatsapp.service';
import type { BillApprovalService } from './bill-approval.service';
import { type BillsRepository, PaymentConflictError } from './bills.repository';
import { BillsService } from './bills.service';

const stubApproval = { approve: jest.fn() } as unknown as BillApprovalService;

const stubWa = {
  sendBillPaidReceipt: jest.fn().mockResolvedValue({ metaMessageId: null, senderReason: null }),
} as unknown as WhatsAppService;

const stubWaRepo = {
  findByRestaurant: jest.fn().mockResolvedValue(null),
  findRestaurantName: jest.fn().mockResolvedValue(null),
  createMessage: jest.fn().mockResolvedValue({}),
  findMessagesForBill: jest.fn().mockResolvedValue([]),
} as unknown as WhatsAppSettingsRepository;

const actor = { userId: 'u1', restaurantId: 'r1', role: 'RECEPTION' } as unknown as Actor;
const D = (v: string): Prisma.Decimal => new Prisma.Decimal(v);

/** Business-day hooks of the locked billing context: an open day dated 2026-12-13. */
const dayStubs = {
  resolveBusinessDate: jest.fn().mockResolvedValue(new Date('2026-12-13T00:00:00.000Z')),
  assertDayOpen: jest.fn().mockResolvedValue(undefined),
};

function setup(
  bill: { status: string; subtotal: Prisma.Decimal; totalAmount: Prisma.Decimal } | null,
  orderStatus = 'SUBMITTED',
  createPayment = jest.fn(),
  paidQrShares = jest.fn().mockResolvedValue([]),
) {
  const repository = {
    withLockedOrder: (_r: string, _t: unknown, run: (c: unknown) => unknown) =>
      run({
        bill,
        order: {
          status: orderStatus,
          items: [{ quantity: 1, unitPrice: D('100.00'), kotItems: [{ quantity: 1 }] }],
          kots: [{ status: 'COMPLETED' }],
        },
        createPayment,
        paidQrShares,
        ...dayStubs,
      }),
  } as unknown as BillsRepository;
  const qrRealtime = { publish: jest.fn() } as unknown as QrRealtimePublisher;
  const flags = {
    onBillCancelled: jest.fn(),
    onDiscount: jest.fn(),
  } as unknown as LossFlagService;
  return {
    service: new BillsService(repository, qrRealtime, flags, stubWa, stubWaRepo, stubApproval),
    createPayment,
    flags,
  };
}

describe('BillsService.update', () => {
  it('rejects a discount that would put the total below collected QR payments', async () => {
    const update = jest.fn();
    const repository = {
      withLockedOrder: (
        _restaurantId: string,
        _target: unknown,
        run: (context: unknown) => unknown,
      ) =>
        run({
          bill: {
            status: 'OPEN',
            subtotal: D('100.00'),
            totalAmount: D('100.00'),
            gstRate: D('0'),
            vatRate: D('0'),
            serviceChargeRate: D('0'),
            serviceChargeRemoved: false,
            discountAmount: D('0'),
            discountApprovedById: null,
            order: {
              items: [
                {
                  quantity: 1,
                  voidedQuantity: 0,
                  chargedVoidQuantity: 0,
                  compedQuantity: 0,
                  taxClassSnapshot: 'GST',
                  unitPrice: D('100.00'),
                  menuItem: { name: 'Dish', category: { taxClass: 'GST' } },
                },
              ],
            },
          },
          restaurant: async () => ({ maxDiscountPercent: D('30') }),
          assertDayOpen: async () => undefined,
          paidQrShares: async () => [{ paidAmount: D('95.00') }],
          update,
        }),
    } as unknown as BillsRepository;
    const service = new BillsService(
      repository,
      {} as QrRealtimePublisher,
      {} as LossFlagService,
      stubWa,
      stubWaRepo,
      stubApproval,
    );

    await expect(
      service.update({ ...actor, isOwner: true }, 'b', {
        discount: { type: 'AMOUNT', value: '10.00' },
      }),
    ).rejects.toThrow('The new total is less than the QR payments already collected');
    expect(update).not.toHaveBeenCalled();
  });
});

describe('BillsService.recordPayment', () => {
  const open = { status: 'OPEN', subtotal: D('100.00'), totalAmount: D('118.00') };

  it('404s for an unknown bill', async () => {
    await expect(
      setup(null).service.recordPayment(actor, 'b', { paymentMethod: 'CASH', amount: '118.00' }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it.each(['PAID', 'CANCELLED'])('409s for a %s bill', async (status) => {
    const { service, createPayment } = setup({ ...open, status });
    await expect(
      service.recordPayment(actor, 'b', { paymentMethod: 'CASH', amount: '118.00' }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(createPayment).not.toHaveBeenCalled();
  });

  it('400s when amount differs from the total', async () => {
    const { service, createPayment } = setup(open);
    await expect(
      service.recordPayment(actor, 'b', { paymentMethod: 'CASH', amount: '100.00' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(createPayment).not.toHaveBeenCalled();
  });

  it('maps a unique-index violation to 409', async () => {
    const { service } = setup(
      open,
      'SUBMITTED',
      jest.fn().mockRejectedValue(new PaymentConflictError()),
    );
    await expect(
      service.recordPayment(actor, 'b', { paymentMethod: 'CASH', amount: '118.00' }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('discards the reference for CASH and keeps it for UPI', async () => {
    const createPayment = jest.fn().mockRejectedValue(new PaymentConflictError());
    const { service } = setup(open, 'SUBMITTED', createPayment);
    await service
      .recordPayment(actor, 'b', { paymentMethod: 'CASH', amount: '118.00', referenceNumber: 'x' })
      .catch(() => undefined);
    await service
      .recordPayment(actor, 'b', { paymentMethod: 'UPI', amount: '118.00', referenceNumber: 'x' })
      .catch(() => undefined);
    expect(createPayment.mock.calls[0][0]).toMatchObject({
      referenceNumber: null,
      recordedByUserId: 'u1',
    });
    expect(createPayment.mock.calls[1][0]).toMatchObject({ referenceNumber: 'x' });
  });

  it('rejects a split that leaves a balance due', async () => {
    const { service, createPayment } = setup(open);
    await expect(
      service.recordPayment(actor, 'b', {
        paymentMethod: 'CASH',
        amount: '118.00',
        tenders: [
          { method: 'CASH', amount: '60.00' },
          { method: 'UPI', amount: '57.99' },
        ],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(createPayment).not.toHaveBeenCalled();
  });

  it('keeps each mixed-payment amount and its reference', async () => {
    const createPayment = jest.fn().mockRejectedValue(new PaymentConflictError());
    const { service } = setup(open, 'SUBMITTED', createPayment);
    await expect(
      service.recordPayment(actor, 'b', {
        paymentMethod: 'CASH',
        amount: '123.00',
        tipAmount: '5.00',
        tenders: [
          { method: 'CASH', amount: '50.00' },
          { method: 'UPI', amount: '73.00', referenceNumber: 'UPI-1' },
        ],
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(createPayment).toHaveBeenCalledWith(
      expect.objectContaining({
        paymentMethod: 'UPI',
        tenders: [
          { method: 'CASH', amount: '50.00', referenceNumber: null },
          { method: 'UPI', amount: '73.00', referenceNumber: 'UPI-1' },
        ],
      }),
    );
  });

  it('blocks staff settlement once QR collection has started', async () => {
    const { service, createPayment } = setup(
      open,
      'SUBMITTED',
      jest.fn(),
      jest.fn().mockResolvedValue([{}]),
    );
    await expect(
      service.recordPayment(actor, 'b', { paymentMethod: 'CASH', amount: '118.00' }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(createPayment).not.toHaveBeenCalled();
  });
});

describe('BillsService with an open online payment link (REST-121)', () => {
  const open = { status: 'OPEN', subtotal: D('100.00'), totalAmount: D('118.00') };
  const justPaid = new ConflictException('This bill was just paid online. Refresh to see it.');

  it('closes the open link before recording cash', async () => {
    const { service, createPayment } = setup(open);
    const closer = jest.fn().mockResolvedValue(undefined);
    service.useOpenPaymentLinkCloser(closer);
    await service
      .recordPayment(actor, 'b', { paymentMethod: 'CASH', amount: '118.00' })
      .catch(() => undefined);
    expect(closer).toHaveBeenCalledWith('r1', 'b');
    expect(closer.mock.invocationCallOrder[0]).toBeLessThan(
      createPayment.mock.invocationCallOrder[0]!,
    );
  });

  it('records no cash when the guest just paid the link', async () => {
    const { service, createPayment } = setup(open);
    service.useOpenPaymentLinkCloser(jest.fn().mockRejectedValue(justPaid));
    await expect(
      service.recordPayment(actor, 'b', { paymentMethod: 'CASH', amount: '118.00' }),
    ).rejects.toBe(justPaid);
    expect(createPayment).not.toHaveBeenCalled();
  });

  it('leaves links alone when the Razorpay link payment itself settles the bill', async () => {
    const { service } = setup(open);
    const closer = jest.fn();
    service.useOpenPaymentLinkCloser(closer);
    await service
      .recordPayment({ restaurantId: 'r1', userId: null }, 'b', {
        paymentMethod: 'RAZORPAY',
        amount: '118.00',
      })
      .catch(() => undefined);
    expect(closer).not.toHaveBeenCalled();
  });

  it('closes the link before a cancellation or a discount, and stops when it was just paid', async () => {
    const withLockedOrder = jest.fn();
    const service = new BillsService(
      { withLockedOrder } as unknown as BillsRepository,
      {} as QrRealtimePublisher,
      {} as LossFlagService,
      stubWa,
      stubWaRepo,
      stubApproval,
    );
    const closer = jest.fn().mockRejectedValue(justPaid);
    service.useOpenPaymentLinkCloser(closer);
    await expect(service.cancel(actor, 'b', {})).rejects.toBe(justPaid);
    await expect(
      service.update({ ...actor, isOwner: true }, 'b', {
        discount: { type: 'AMOUNT', value: '10.00' },
      }),
    ).rejects.toBe(justPaid);
    expect(closer).toHaveBeenCalledTimes(2);
    expect(withLockedOrder).not.toHaveBeenCalled();
  });
});

describe('BillsService settlement for online payments (REST-121)', () => {
  // QR shares settle the bill to the paisa (no rupee round-off); tips sit on top.
  const fractional = { id: 'b', status: 'OPEN', subtotal: D('100.00'), totalAmount: D('118.40') };
  const gateway = { restaurantId: 'r1', userId: null };
  const tx = {} as Prisma.TransactionClient;
  const share = (over: Record<string, unknown>) => ({
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    paymentMethod: 'RAZORPAY',
    paidAmount: D('59.20'),
    tipAmount: D('0'),
    tipRecipient: null,
    referenceNumber: 'pay_1',
    recordedByUserId: null,
    paidAt: new Date('2026-12-02T10:00:00Z'),
    ...over,
  });

  it('settles QR shares to the paisa and aggregates tips per waiter', async () => {
    const createPayment = jest.fn().mockRejectedValue(new PaymentConflictError());
    const paidQrShares = jest.fn().mockResolvedValue([
      share({ tipAmount: D('20.00'), tipRecipient: { id: 'w1', name: 'Ravi Kumar' } }),
      share({
        id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
        paymentMethod: 'CASH',
        referenceNumber: null,
        recordedByUserId: 'u2',
      }),
    ]);
    const { service } = setup(fractional, 'SUBMITTED', createPayment, paidQrShares);
    await expect(service.settleQrSession(gateway, tx, 'o1', 'session-1')).rejects.toBeInstanceOf(
      ConflictException,
    );
    const payment = createPayment.mock.calls[0][0];
    // Bill part 118.40 (tips excluded from balance math) + 20 tip.
    expect(payment.amount.toFixed(2)).toBe('138.40');
    expect(payment.tipAmount.toFixed(2)).toBe('20.00');
    expect(payment.recordedByUserId).toBeNull();
    expect(payment.paymentMethod).toBe('RAZORPAY');
    expect(payment.tenders).toEqual([
      expect.objectContaining({ method: 'RAZORPAY', amount: '79.20', tipAmount: '20.00' }),
      expect.objectContaining({ method: 'CASH', amount: '59.20', referenceNumber: null }),
    ]);
    expect(payment.tipBreakdown).toEqual([
      {
        userId: 'w1',
        name: 'Ravi Kumar',
        amount: '20.00',
        qrShareId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        razorpayPaymentId: 'pay_1',
      },
    ]);
  });

  it('refuses QR shares that do not cover the bill (tips never fill the gap)', async () => {
    const createPayment = jest.fn();
    const paidQrShares = jest
      .fn()
      .mockResolvedValue([share({ paidAmount: D('100.00'), tipAmount: D('18.40') })]);
    const { service } = setup(fractional, 'SUBMITTED', createPayment, paidQrShares);
    await expect(service.settleQrSession(gateway, tx, 'o1', 'session-1')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(createPayment).not.toHaveBeenCalled();
  });

  it('records a Razorpay link payment with no staff user and its tip recipient', async () => {
    const createPayment = jest.fn().mockRejectedValue(new PaymentConflictError());
    const { service } = setup(
      { status: 'OPEN', subtotal: D('100.00'), totalAmount: D('118.00') },
      'SUBMITTED',
      createPayment,
    );
    const tipBreakdown = [{ userId: 'w1', name: 'Ravi', amount: '50.00' }];
    await service
      .recordPayment({ restaurantId: 'r1', userId: null }, 'b', {
        paymentMethod: 'RAZORPAY',
        amount: '168.00',
        tipAmount: '50.00',
        referenceNumber: 'pay_9',
        tipBreakdown,
      })
      .catch(() => undefined);
    expect(createPayment).toHaveBeenCalledWith(
      expect.objectContaining({
        paymentMethod: 'RAZORPAY',
        referenceNumber: 'pay_9',
        recordedByUserId: null,
        tipBreakdown,
      }),
    );
  });
});

describe('BillsService.settleQrSession', () => {
  // ₹250 + 5% GST = ₹262.50: the bill and the QR shares must agree to the paisa.
  const bill = { status: 'OPEN', subtotal: D('250.00'), totalAmount: D('262.50') };
  const share = (id: string, amount: string) => ({
    id,
    paymentMethod: 'UPI',
    paidAmount: D(amount),
    tipAmount: D('0'),
    tipRecipient: null,
    referenceNumber: null,
    recordedByUserId: 'u1',
    paidAt: new Date('2026-12-01T10:00:00Z'),
  });

  function qrSetup(shares: ReturnType<typeof share>[]) {
    const createPayment = jest.fn().mockRejectedValue(new PaymentConflictError());
    const withLockedOrder = jest.fn(
      (_r: string, _t: unknown, run: (c: unknown) => unknown, _s: boolean, _tx: unknown) =>
        run({
          bill,
          order: {
            status: 'SUBMITTED',
            items: [{ quantity: 1, unitPrice: D('250.00'), kotItems: [{ quantity: 1 }] }],
            kots: [{ status: 'COMPLETED' }],
          },
          createPayment,
          paidQrShares: jest.fn().mockResolvedValue(shares),
          ...dayStubs,
        }),
    );
    const service = new BillsService(
      { withLockedOrder } as unknown as BillsRepository,
      { publish: jest.fn() } as unknown as QrRealtimePublisher,
      {} as unknown as LossFlagService,
      stubWa,
      stubWaRepo,
      stubApproval,
    );
    jest
      .spyOn(service, 'generate')
      .mockResolvedValue({ id: 'b1', totalAmount: '262.50' } as Awaited<
        ReturnType<BillsService['generate']>
      >);
    return { service, createPayment, withLockedOrder };
  }

  it('settles paise totals from split shares inside the caller’s transaction', async () => {
    const tx = { marker: 'outer' } as unknown as Prisma.TransactionClient;
    const { service, createPayment, withLockedOrder } = qrSetup([
      share('s1', '131.25'),
      share('s2', '131.25'),
    ]);
    // The mocked payment insert stops the run right after the tenders are validated.
    await expect(service.settleQrSession(actor, tx, 'o1', 'qs1')).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(service.generate).toHaveBeenCalledWith(
      expect.objectContaining({ restaurantId: 'r1', userId: 'u1' }),
      'o1',
      tx,
    );
    expect(withLockedOrder).toHaveBeenCalledWith(
      'r1',
      { billId: 'b1' },
      expect.any(Function),
      true,
      tx,
    );
    expect(createPayment).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: D('262.50'),
        tenders: [
          expect.objectContaining({ amount: '131.25', qrShareId: 's1' }),
          expect.objectContaining({ amount: '131.25', qrShareId: 's2' }),
        ],
      }),
    );
  });

  it('refuses shares rounded to whole rupees (₹263 against a ₹262.50 bill)', async () => {
    const tx = {} as Prisma.TransactionClient;
    const { service, createPayment } = qrSetup([share('s1', '263.00')]);
    await expect(service.settleQrSession(actor, tx, 'o1', 'qs1')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(createPayment).not.toHaveBeenCalled();
  });

  it('records a sub-rupee overpayment as a tip when asked to', async () => {
    const tx = {} as Prisma.TransactionClient;
    const { service, createPayment } = qrSetup([share('s1', '263.00')]);
    await service.settleQrSession(actor, tx, 'o1', 'qs1', D('0.50')).catch(() => undefined);
    expect(createPayment).toHaveBeenCalledWith(
      expect.objectContaining({ amount: D('263.00'), tipAmount: D('0.50') }),
    );
  });
});

describe('BillsService.announceClosedSessions', () => {
  it('tells guest phones and staff screens (floor board) that the visits are over', async () => {
    const publish = jest.fn();
    const service = new BillsService(
      {} as BillsRepository,
      { publish } as unknown as QrRealtimePublisher,
      {} as unknown as LossFlagService,
      stubWa,
      stubWaRepo,
      stubApproval,
    );
    await service.announceClosedSessions('r1', 't7', []);
    expect(publish).not.toHaveBeenCalled();
    await service.announceClosedSessions('r1', 't7', ['qs1', 'qs2']);
    expect(publish).toHaveBeenCalledWith('r1', ['qs1', 'qs2'], {
      kind: 'session.closed',
      tableId: 't7',
    });
  });
});

describe('BillsService discount approval, service charge and comps (REST-133)', () => {
  const restaurant = {
    maxDiscountPercent: D('20'),
    currency: 'INR',
    timezone: 'Asia/Kolkata',
  };
  const item = (id: string, price: string, quantity: number, compedQuantity = 0) => ({
    id,
    quantity,
    voidedQuantity: 0,
    chargedVoidQuantity: 0,
    compedQuantity,
    taxClassSnapshot: 'GST' as const,
    nameSnapshot: null,
    variantName: null,
    unitPrice: D(price),
    kotItems: [{ quantity }],
    menuItem: { name: `Dish ${id}`, category: { taxClass: 'GST' as const } },
  });

  function billRecord(overrides: Record<string, unknown> = {}) {
    const items = [item('11111111-1111-4111-8111-111111111111', '500.00', 2)];
    return {
      id: 'b1',
      orderId: 'o1',
      billNumber: 'INV-2026-000001',
      generatedByUserId: 'u1',
      generatedAt: new Date('2026-12-01T10:00:00Z'),
      paidAt: null,
      updatedAt: new Date('2026-12-01T10:00:00Z'),
      status: 'OPEN',
      subtotal: D('1000.00'),
      compAmount: D('0'),
      discountAmount: D('0'),
      gstRate: D('5'),
      gstTaxableAmount: D('1000.00'),
      gstAmount: D('50.00'),
      vatRate: D('0'),
      vatTaxableAmount: D('0'),
      vatAmount: D('0'),
      serviceChargeRate: D('10'),
      serviceChargeAmount: D('100.00'),
      serviceChargeRemoved: false,
      discountApprovedById: null,
      businessDate: new Date('2026-12-13T00:00:00.000Z'),
      totalAmount: D('1150.00'),
      cancellationReason: null,
      restaurant,
      order: {
        status: 'SUBMITTED',
        table: { id: 't1', tableNumber: '1', mergedTables: [] },
        items,
        kots: [{ status: 'COMPLETED' }],
      },
      ...overrides,
    };
  }

  function billingSetup(bill = billRecord(), approve = jest.fn().mockResolvedValue('m1')) {
    const update = jest.fn((data: Record<string, unknown>) =>
      Promise.resolve({ ...bill, ...data }),
    );
    const addEvent = jest.fn();
    const setCompedQuantity = jest.fn();
    const repository = {
      withLockedOrder: (_r: string, _t: unknown, run: (c: unknown) => unknown) =>
        run({
          bill,
          order: bill.order,
          restaurant: async () => restaurant,
          paidQrShares: async () => [],
          update,
          addEvent,
          setCompedQuantity,
          ...dayStubs,
        }),
    } as unknown as BillsRepository;
    const service = new BillsService(
      repository,
      { publish: jest.fn() } as unknown as QrRealtimePublisher,
      { onDiscount: jest.fn() } as unknown as LossFlagService,
      stubWa,
      stubWaRepo,
      { approve } as unknown as BillApprovalService,
    );
    return { service, update, addEvent, setCompedQuantity, approve };
  }

  const discounter = {
    ...actor,
    isOwner: false,
    permissions: ['bill:discount'],
  } as unknown as Actor;

  it('applies a discount within the staff limit without asking for approval', async () => {
    const { service, approve, update } = billingSetup();
    await service.update(discounter, 'b1', { discount: { type: 'PERCENT', value: '20' } });
    expect(approve).not.toHaveBeenCalled();
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({ discountAmount: D('200.00'), discountApprovedById: null }),
    );
  });

  it('asks for approval above the staff limit and fails with APPROVAL_REQUIRED', async () => {
    const approve = jest
      .fn()
      .mockRejectedValue(new ForbiddenException({ code: 'APPROVAL_REQUIRED', message: 'x' }));
    const { service, update } = billingSetup(billRecord(), approve);
    const error = await service
      .update(discounter, 'b1', { discount: { type: 'PERCENT', value: '25' } })
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ForbiddenException);
    expect((error as ForbiddenException).getResponse()).toMatchObject({
      code: 'APPROVAL_REQUIRED',
    });
    expect(approve).toHaveBeenCalledWith(discounter, undefined);
    expect(update).not.toHaveBeenCalled();
  });

  it('records the approver on the bill and the DISCOUNT_CHANGED event', async () => {
    const { service, update, addEvent } = billingSetup();
    const approval = { email: 'manager@example.com', pin: '1234' };
    await service.update(discounter, 'b1', {
      discount: { type: 'PERCENT', value: '50' },
      approval,
    });
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({ discountAmount: D('500.00'), discountApprovedById: 'm1' }),
    );
    expect(addEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'DISCOUNT_CHANGED',
        approvedById: 'm1',
        data: expect.objectContaining({ discountPercent: '50.00' }),
      }),
    );
  });

  it('removes the service charge with a reason and retotals', async () => {
    const { service, update, addEvent } = billingSetup();
    await service.updateServiceCharge(actor, 'b1', { applied: false, reason: 'Guest asked' });
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        serviceChargeRemoved: true,
        serviceChargeAmount: D('0.00'),
        totalAmount: D('1050.00'),
      }),
    );
    expect(addEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'SERVICE_CHARGE_REMOVED',
        reason: 'Guest asked',
        data: { serviceChargeBefore: '100.00', serviceChargeAfter: '0.00', totalAmount: '1050.00' },
      }),
    );
  });

  it('asks for approval to comp more units, and writes ITEM_COMPED', async () => {
    const { service, approve, setCompedQuantity, update, addEvent } = billingSetup();
    const lineId = '11111111-1111-4111-8111-111111111111';
    await service.compLine(discounter, 'b1', lineId, { quantity: 1, reason: 'Birthday' });
    expect(approve).toHaveBeenCalled();
    expect(setCompedQuantity).toHaveBeenCalledWith(lineId, 1);
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({ subtotal: D('500.00'), compAmount: D('500.00') }),
    );
    expect(addEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'ITEM_COMPED',
        approvedById: 'm1',
        data: expect.objectContaining({ compedBefore: 0, compedAfter: 1 }),
      }),
    );
  });

  it('reduces a comp without approval', async () => {
    const lineId = '11111111-1111-4111-8111-111111111111';
    const bill = billRecord({
      subtotal: D('500.00'),
      order: {
        status: 'SUBMITTED',
        table: { id: 't1', tableNumber: '1', mergedTables: [] },
        items: [item(lineId, '500.00', 2, 1)],
        kots: [{ status: 'COMPLETED' }],
      },
    });
    const { service, approve, setCompedQuantity } = billingSetup(bill);
    await service.compLine(discounter, 'b1', lineId, { quantity: 0, reason: 'Mistake' });
    expect(approve).not.toHaveBeenCalled();
    expect(setCompedQuantity).toHaveBeenCalledWith(lineId, 0);
  });

  it('400s when comping more units than are billed', async () => {
    const { service, setCompedQuantity } = billingSetup();
    await expect(
      service.compLine(discounter, 'b1', '11111111-1111-4111-8111-111111111111', {
        quantity: 3,
        reason: 'Too many',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(setCompedQuantity).not.toHaveBeenCalled();
  });
});

describe('recordPaymentRequestSchema', () => {
  it('treats the reference as optional for every method', () => {
    for (const paymentMethod of ['CASH', 'CARD', 'UPI'])
      expect(recordPaymentRequestSchema.safeParse({ paymentMethod, amount: '1.00' }).success).toBe(
        true,
      );
  });

  it('rejects unknown methods, and RAZORPAY (only the gateway records it)', () => {
    for (const paymentMethod of ['CHEQUE', 'RAZORPAY'])
      expect(recordPaymentRequestSchema.safeParse({ paymentMethod, amount: '1.00' }).success).toBe(
        false,
      );
  });
});

describe('BillsService business day (REST-131)', () => {
  const day = new Date('2026-12-13T00:00:00.000Z');
  const closedError = new ConflictException({
    message: 'closed',
    code: API_ERROR_CODES.BUSINESS_DAY_CLOSED,
  });
  const order = {
    status: 'SUBMITTED',
    items: [{ quantity: 1, unitPrice: D('100.00'), kotItems: [{ quantity: 1 }] }],
    kots: [{ status: 'COMPLETED' }],
  };
  const restaurant = {
    defaultGstRate: D('5.00'),
    liquorVatRate: D('0.00'),
    serviceChargeEnabled: false,
    serviceChargePercent: D('0.00'),
    maxDiscountPercent: D('20.00'),
    timezone: 'Asia/Kolkata',
  };
  const bill = {
    status: 'OPEN',
    subtotal: D('100.00'),
    totalAmount: D('105.00'),
    discountAmount: D('0.00'),
    gstRate: D('5.00'),
    vatRate: D('0.00'),
    serviceChargeRate: D('0.00'),
    serviceChargeRemoved: false,
    discountApprovedById: null,
    businessDate: day,
    order,
  };

  function build(context: Record<string, unknown>) {
    const repository = {
      withLockedOrder: (_r: string, _t: unknown, run: (c: unknown) => unknown) => run(context),
    } as unknown as BillsRepository;
    return new BillsService(
      repository,
      { publish: jest.fn() } as unknown as QrRealtimePublisher,
      { onBillCancelled: jest.fn(), onDiscount: jest.fn() } as unknown as LossFlagService,
      stubWa,
      stubWaRepo,
      stubApproval,
    );
  }

  const stop = new Error('stop here');

  it('stamps a new bill with the business date of its generation time', async () => {
    const create = jest.fn().mockRejectedValue(stop);
    const resolveBusinessDate = jest.fn().mockResolvedValue(day);
    const service = build({
      bill: null,
      order,
      restaurant: async () => restaurant,
      nextNumber: async () => 'INV-2026-000001',
      resolveBusinessDate,
      assertDayOpen: jest.fn(),
      create,
    });
    await expect(service.generate(actor, 'o1')).rejects.toBe(stop);
    expect(resolveBusinessDate).toHaveBeenCalledWith(expect.any(Date));
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ businessDate: day }));
  });

  it('re-dates a regenerated bill to the current business day', async () => {
    const update = jest.fn().mockRejectedValue(stop);
    const assertDayOpen = jest.fn().mockResolvedValue(undefined);
    const service = build({
      bill: { ...bill, status: 'CANCELLED', businessDate: new Date('2026-12-10T00:00:00.000Z') },
      order,
      restaurant: async () => restaurant,
      resolveBusinessDate: jest.fn().mockResolvedValue(day),
      assertDayOpen,
      update,
    });
    await expect(service.generate(actor, 'o1')).rejects.toBe(stop);
    expect(assertDayOpen).toHaveBeenCalledWith(new Date('2026-12-10T00:00:00.000Z'));
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'OPEN', businessDate: day }),
    );
  });

  it('stamps a payment and its bill with the business day, not the calendar day', async () => {
    // Paid at 01:10 on the 14th: the day before, because the cutoff is 04:00.
    const createPayment = jest.fn().mockResolvedValue({
      id: 'p1',
      billId: 'b1',
      recordedByUserId: 'u1',
      paymentMethod: 'CASH',
      tenders: null,
      amount: D('105.00'),
      tipAmount: D('0.00'),
      status: 'COMPLETED',
      referenceNumber: null,
      paidAt: new Date(),
    });
    const update = jest.fn().mockRejectedValue(stop);
    const service = build({
      bill,
      order,
      createPayment,
      update,
      paidQrShares: jest.fn().mockResolvedValue([]),
      resolveBusinessDate: jest.fn().mockResolvedValue(day),
      assertDayOpen: jest.fn().mockResolvedValue(undefined),
    });
    await expect(
      service.recordPayment(actor, 'b1', { paymentMethod: 'CASH', amount: '105.00' }),
    ).rejects.toBe(stop);
    expect(createPayment).toHaveBeenCalledWith(expect.objectContaining({ businessDate: day }));
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'PAID', businessDate: day }),
    );
  });

  it.each([
    ['update', (service: BillsService) => service.update(actor, 'b1', { resyncItems: true })],
    ['cancel', (service: BillsService) => service.cancel(actor, 'b1', { reason: 'Mistake' })],
    [
      'settle',
      (service: BillsService) =>
        service.recordPayment(actor, 'b1', { paymentMethod: 'CASH', amount: '105.00' }),
    ],
  ])('returns 409 BUSINESS_DAY_CLOSED when you %s a bill on a closed day', async (_name, act) => {
    const createPayment = jest.fn();
    const update = jest.fn();
    const service = build({
      bill,
      order,
      createPayment,
      update,
      restaurant: async () => restaurant,
      paidQrShares: jest.fn().mockResolvedValue([]),
      resolveBusinessDate: jest.fn().mockResolvedValue(day),
      assertDayOpen: jest.fn().mockRejectedValue(closedError),
    });
    await expect(act(service)).rejects.toBe(closedError);
    expect(createPayment).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  it('returns 409 when a cancelled bill on a closed day is regenerated', async () => {
    const update = jest.fn();
    const service = build({
      bill: { ...bill, status: 'CANCELLED' },
      order,
      restaurant: async () => restaurant,
      resolveBusinessDate: jest.fn().mockResolvedValue(day),
      assertDayOpen: jest.fn().mockRejectedValue(closedError),
      update,
    });
    await expect(service.generate(actor, 'o1')).rejects.toBe(closedError);
    expect(update).not.toHaveBeenCalled();
  });
});
