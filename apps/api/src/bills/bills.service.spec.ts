import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { recordPaymentRequestSchema } from '@rms/api-contract';
import { Prisma } from '@rms/db';

import type { Actor } from '../common/auth/authenticated-request';
import type { LossFlagService } from '../loss/loss-flag.service';
import type { QrRealtimePublisher } from '../notifications/qr-realtime.publisher';
import type { WhatsAppSettingsRepository } from '../restaurant/whatsapp-settings.repository';
import type { WhatsAppService } from '../whatsapp/whatsapp.service';
import { type BillsRepository, PaymentConflictError } from './bills.repository';
import { BillsService } from './bills.service';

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
      }),
  } as unknown as BillsRepository;
  const qrRealtime = { publish: jest.fn() } as unknown as QrRealtimePublisher;
  const flags = {
    onBillCancelled: jest.fn(),
    onDiscount: jest.fn(),
  } as unknown as LossFlagService;
  return {
    service: new BillsService(repository, qrRealtime, flags, stubWa, stubWaRepo),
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
            discountAmount: D('0'),
          },
          restaurant: async () => ({ maxDiscountPercent: D('30') }),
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
        }),
    );
    const service = new BillsService(
      { withLockedOrder } as unknown as BillsRepository,
      { publish: jest.fn() } as unknown as QrRealtimePublisher,
      {} as unknown as LossFlagService,
      stubWa,
      stubWaRepo,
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
