import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { recordPaymentRequestSchema } from '@rms/api-contract';
import { Prisma } from '@rms/db';

import type { Actor } from '../common/auth/authenticated-request';
import type { QrRealtimePublisher } from '../notifications/qr-realtime.publisher';
import { type BillsRepository, PaymentConflictError } from './bills.repository';
import { BillsService } from './bills.service';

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
        },
        createPayment,
        paidQrShares,
      }),
  } as unknown as BillsRepository;
  const qrRealtime = { publish: jest.fn() } as unknown as QrRealtimePublisher;
  return { service: new BillsService(repository, qrRealtime), createPayment };
}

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

describe('BillsService settlement for online payments (REST-121)', () => {
  // Bill total 118.40 shows as ₹118 to QR guests (rounded to the rupee).
  const fractional = { status: 'OPEN', subtotal: D('100.00'), totalAmount: D('118.40') };
  const share = (over: Record<string, unknown>) => ({
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    paymentMethod: 'RAZORPAY',
    paidAmount: D('59.00'),
    tipAmount: D('0'),
    tipRecipient: null,
    referenceNumber: 'pay_1',
    recordedByUserId: null,
    paidAt: new Date('2026-12-02T10:00:00Z'),
    ...over,
  });

  it('settles QR shares against the rounded total and aggregates tips per waiter', async () => {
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
    await expect(
      service.settleQrSession({ restaurantId: 'r1', userId: null }, 'b', 'session-1'),
    ).rejects.toBeInstanceOf(ConflictException);
    const payment = createPayment.mock.calls[0][0];
    // Bill part 118 (tips excluded from balance math) + 20 tip.
    expect(payment.amount.toFixed(2)).toBe('138.00');
    expect(payment.tipAmount.toFixed(2)).toBe('20.00');
    expect(payment.recordedByUserId).toBeNull();
    expect(payment.paymentMethod).toBe('RAZORPAY');
    expect(payment.tenders).toEqual([
      expect.objectContaining({ method: 'RAZORPAY', amount: '79.00', tipAmount: '20.00' }),
      expect.objectContaining({ method: 'CASH', amount: '59.00', referenceNumber: null }),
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
      .mockResolvedValue([share({ paidAmount: D('100.00'), tipAmount: D('18.00') })]);
    const { service } = setup(fractional, 'SUBMITTED', createPayment, paidQrShares);
    await expect(
      service.settleQrSession({ restaurantId: 'r1', userId: null }, 'b', 'session-1'),
    ).rejects.toBeInstanceOf(BadRequestException);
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
