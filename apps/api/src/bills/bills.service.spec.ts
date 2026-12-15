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

const orderItem = {
  id: 'i1',
  quantity: 1,
  voidedQuantity: 0,
  chargedVoidQuantity: 0,
  sentQuantity: 1,
  unitPrice: D('100.00'),
  nameSnapshot: 'Thali',
  variantName: null,
  menuItem: { name: 'Thali' },
  kotItems: [{ quantity: 1 }],
};

/** A stored bill as the repository returns it: a ₹100 order with 18% GST, ₹118 to pay. */
function billRecord(overrides: Record<string, unknown> = {}) {
  return {
    id: 'b1',
    orderId: 'o1',
    parentBillId: null,
    splitLabel: null,
    claimedItems: null,
    billNumber: 'INV-2026-000001',
    generatedByUserId: 'u1',
    generatedAt: new Date('2026-12-01T10:00:00Z'),
    paidAt: null,
    updatedAt: new Date('2026-12-01T10:00:00Z'),
    status: 'OPEN',
    subtotal: D('100.00'),
    discountAmount: D('0.00'),
    gstRate: D('18.00'),
    gstAmount: D('18.00'),
    totalAmount: D('118.00'),
    cancellationReason: null,
    payments: [] as ReturnType<typeof paymentRow>[],
    children: [] as {
      id: string;
      status: string;
      billNumber: string;
      splitLabel: string | null;
      totalAmount: Prisma.Decimal;
      payments: ReturnType<typeof paymentRow>[];
    }[],
    parent: null as { subtotal: Prisma.Decimal } | null,
    restaurant: { currency: 'INR', timezone: 'Asia/Kolkata', maxDiscountPercent: D('10.00') },
    order: { table: { id: 't1', tableNumber: 'T1', mergedTables: [] }, items: [orderItem] },
    ...overrides,
  };
}

/** A COMPLETED payment as the repository returns it. */
function paymentRow(values: { amount: Prisma.Decimal; tipAmount?: Prisma.Decimal }) {
  return {
    id: '8b6f2a3c-1111-4111-8111-000000000001',
    billId: 'b1',
    recordedByUserId: 'u1',
    paymentMethod: 'CASH' as const,
    amount: values.amount,
    tipAmount: values.tipAmount ?? D('0.00'),
    status: 'COMPLETED' as const,
    referenceNumber: null,
    failureReason: null,
    paidAt: new Date('2026-12-01T11:00:00Z'),
    tenders: null,
    createdAt: new Date('2026-12-01T11:00:00Z'),
  };
}

/**
 * The service runs against a locked-order context. Each repository method is a mock so a test can
 * change one (for example `context.update`) and read what the service asked for.
 */
function setup(
  bill: Record<string, unknown> | null,
  orderStatus = 'SUBMITTED',
  createPayment = jest.fn().mockRejectedValue(new PaymentConflictError()),
  paidQrShares = jest.fn().mockResolvedValue([]),
) {
  const record = bill ? billRecord(bill) : null;
  const context = {
    bill: record,
    order: {
      id: 'o1',
      status: orderStatus,
      reservationId: null,
      table: { id: 't1', tableNumber: 'T1', captainUserId: null },
      items: record?.order.items ?? [orderItem],
      kots: [{ status: 'COMPLETED' }],
    },
    createPayment,
    paidQrShares,
    restaurant: jest.fn().mockResolvedValue({
      currency: 'INR',
      timezone: 'Asia/Kolkata',
      maxDiscountPercent: D('10.00'),
    }),
    nextNumber: jest.fn().mockResolvedValue('INV-2026-000002'),
    create: jest.fn(),
    update: jest.fn(async (data: Record<string, unknown>) => billRecord({ ...bill, ...data })),
    updateRoot: jest.fn(),
    children: jest.fn().mockResolvedValue([]),
    createChildren: jest.fn(),
    cancelChildren: jest.fn().mockResolvedValue(0),
    addEvent: jest.fn().mockResolvedValue(undefined),
    completeOrder: jest.fn().mockResolvedValue(true),
    completeReservation: jest.fn().mockResolvedValue(undefined),
    getTableStatus: jest.fn().mockResolvedValue(null),
    updateTableStatus: jest.fn().mockResolvedValue(true),
    releaseMergedTables: jest.fn().mockResolvedValue([]),
    withTableStatusSavepoint: jest.fn().mockResolvedValue(null),
    closeQrSessions: jest.fn().mockResolvedValue([]),
  };
  const repository = {
    withLockedOrder: jest.fn((_r: string, _t: unknown, run: (c: unknown) => unknown) =>
      run(context),
    ),
  } as unknown as BillsRepository;
  const qrRealtime = { publish: jest.fn() } as unknown as QrRealtimePublisher;
  const flags = {
    onBillCancelled: jest.fn(),
    onDiscount: jest.fn(),
  } as unknown as LossFlagService;
  return {
    service: new BillsService(repository, qrRealtime, flags, stubWa, stubWaRepo),
    context,
    createPayment,
    flags,
  };
}

describe('BillsService.recordPayment', () => {
  const open = { status: 'OPEN', subtotal: D('100.00'), totalAmount: D('118.00') };

  it('404s for an unknown bill', async () => {
    await expect(
      setup(null).service.recordPayment(actor, 'b1', { paymentMethod: 'CASH', amount: '118.00' }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it.each(['PAID', 'CANCELLED'])('409s for a %s bill', async (status) => {
    const { service, createPayment } = setup({ ...open, status });
    await expect(
      service.recordPayment(actor, 'b1', { paymentMethod: 'CASH', amount: '118.00' }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(createPayment).not.toHaveBeenCalled();
  });

  it('400s when the payment is more than the balance due', async () => {
    const { service, createPayment } = setup(open);
    await expect(
      service.recordPayment(actor, 'b1', { paymentMethod: 'CASH', amount: '119.00' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(createPayment).not.toHaveBeenCalled();
  });

  it('400s when the amount does not cover the tip', async () => {
    const { service, createPayment } = setup(open);
    await expect(
      service.recordPayment(actor, 'b1', {
        paymentMethod: 'CASH',
        amount: '5.00',
        tipAmount: '5.00',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(createPayment).not.toHaveBeenCalled();
  });

  it('records a part payment and leaves the bill and the order open', async () => {
    const { service, context, createPayment } = setup(open);
    const payment = paymentRow({ amount: D('100.00') });
    createPayment.mockResolvedValue(payment);
    context.update.mockImplementation(async (data: Record<string, unknown>) =>
      billRecord({ ...open, ...data, payments: [payment] }),
    );

    const response = await service.recordPayment(actor, 'b1', {
      paymentMethod: 'CASH',
      amount: '100.00',
      waSendReceipt: false,
    });

    expect(createPayment).toHaveBeenCalledWith(
      expect.objectContaining({ amount: D('100.00'), status: 'COMPLETED' }),
    );
    expect(context.completeOrder).not.toHaveBeenCalled();
    expect(context.closeQrSessions).not.toHaveBeenCalled();
    expect(response.bill.status).toBe('OPEN');
    expect(response.bill.paidAmount).toBe('100.00');
    expect(response.bill.balanceAmount).toBe('18.00');
    expect(response.order.status).toBe('SUBMITTED');
    expect(response.order.completedAt).toBeNull();
  });

  it('settles the bill and completes the order once the balance is cleared', async () => {
    const earlier = paymentRow({ amount: D('100.00') });
    const { service, context, createPayment } = setup({ ...open, payments: [earlier] });
    createPayment.mockResolvedValue(paymentRow({ amount: D('18.00') }));

    const response = await service.recordPayment(actor, 'b1', {
      paymentMethod: 'CARD',
      amount: '18.00',
      referenceNumber: 'SLIP-9',
      waSendReceipt: false,
    });

    expect(context.completeOrder).toHaveBeenCalledWith('SUBMITTED', expect.any(Date));
    expect(response.bill.status).toBe('PAID');
    expect(response.order.status).toBe('COMPLETED');
  });

  it('does not complete the order while a split guest still owes money', async () => {
    const { service, context, createPayment } = setup({
      ...open,
      parentBillId: 'root1',
      parent: { subtotal: D('100.00') },
    });
    // This guest pays now; the other guest on the same order has not paid yet.
    context.children.mockResolvedValue([
      { id: 'b1', status: 'PAID' },
      { id: 'b2', status: 'OPEN' },
    ]);
    createPayment.mockResolvedValue(paymentRow({ amount: D('118.00') }));

    const response = await service.recordPayment(actor, 'b1', {
      paymentMethod: 'UPI',
      amount: '118.00',
      waSendReceipt: false,
    });

    expect(response.bill.status).toBe('PAID');
    expect(response.order.status).toBe('SUBMITTED');
    expect(context.completeOrder).not.toHaveBeenCalled();
  });

  it('maps a repeated idempotency key to 409', async () => {
    const { service, createPayment } = setup(open);
    await expect(
      service.recordPayment(actor, 'b1', {
        paymentMethod: 'CASH',
        amount: '118.00',
        idempotencyKey: 'pay-0001-abcd',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(createPayment).toHaveBeenCalledWith(
      expect.objectContaining({ idempotencyKey: 'pay-0001-abcd' }),
    );
  });

  it('discards the reference for CASH and keeps it for UPI', async () => {
    const createPayment = jest.fn().mockRejectedValue(new PaymentConflictError());
    const { service } = setup(open, 'SUBMITTED', createPayment);
    await service
      .recordPayment(actor, 'b1', { paymentMethod: 'CASH', amount: '118.00', referenceNumber: 'x' })
      .catch(() => undefined);
    await service
      .recordPayment(actor, 'b1', { paymentMethod: 'UPI', amount: '118.00', referenceNumber: 'x' })
      .catch(() => undefined);
    expect(createPayment.mock.calls[0][0]).toMatchObject({
      referenceNumber: null,
      recordedByUserId: 'u1',
    });
    expect(createPayment.mock.calls[1][0]).toMatchObject({ referenceNumber: 'x' });
  });

  it('rejects a split whose tenders do not add up to the amount received', async () => {
    const { service, createPayment } = setup(open);
    await expect(
      service.recordPayment(actor, 'b1', {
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
      service.recordPayment(actor, 'b1', {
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
      service.recordPayment(actor, 'b1', { paymentMethod: 'CASH', amount: '118.00' }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(createPayment).not.toHaveBeenCalled();
  });
});

describe('BillsService.split', () => {
  const open = { status: 'OPEN', subtotal: D('100.00'), totalAmount: D('118.00') };

  /** Each child row comes back as a stored bill, so the response mapping runs on real shapes. */
  function echoChildren(context: { createChildren: jest.Mock }) {
    context.createChildren.mockImplementation(async (rows: Record<string, unknown>[]) =>
      rows.map((row) =>
        billRecord({
          ...row,
          id: `c-${String(row.billNumber)}`,
          parentBillId: 'b1',
          payments: [],
        }),
      ),
    );
  }

  it('splits an open bill equally, marks the root SPLIT and logs the split', async () => {
    const { service, context } = setup(open);
    echoChildren(context);
    context.updateRoot.mockResolvedValue(billRecord({ ...open, status: 'SPLIT' }));

    const response = await service.split(actor, 'b1', { mode: 'EQUAL', guests: 2 });

    expect(context.createChildren).toHaveBeenCalledTimes(2);
    const sum = context.createChildren.mock.calls.reduce(
      (total: Prisma.Decimal, call: unknown[]) =>
        total.plus((call[0] as Array<{ totalAmount: Prisma.Decimal }>)[0]!.totalAmount),
      D('0'),
    );
    expect(sum.toFixed(2)).toBe('118.00');
    expect(context.updateRoot).toHaveBeenCalledWith({ status: 'SPLIT' });
    expect(context.addEvent).toHaveBeenCalledWith(expect.objectContaining({ kind: 'SPLIT' }));
    expect(response.parent.status).toBe('SPLIT');
    expect(response.children).toHaveLength(2);
  });

  it.each([
    [
      'a bill that already has a payment',
      { ...open, payments: [paymentRow({ amount: D('10.00') })] },
      'A bill with payments cannot be split',
    ],
    ['a guest bill', { ...open, parentBillId: 'root1' }, 'Split from the original bill'],
    [
      'a bill that is already split',
      { ...open, status: 'SPLIT' },
      'Only an open bill can be split',
    ],
  ])('refuses to split %s', async (_label, bill, message) => {
    const { service, context } = setup(bill);
    await expect(service.split(actor, 'b1', { mode: 'EQUAL', guests: 2 })).rejects.toThrow(message);
    expect(context.createChildren).not.toHaveBeenCalled();
  });

  it('refuses to split until the order is submitted', async () => {
    const { service, context } = setup(open, 'OPEN');
    await expect(service.split(actor, 'b1', { mode: 'EQUAL', guests: 2 })).rejects.toThrow(
      'Only a submitted order can be split',
    );
    expect(context.createChildren).not.toHaveBeenCalled();
  });
});

describe('BillsService.unsplit', () => {
  const open = { status: 'OPEN', subtotal: D('100.00'), totalAmount: D('118.00') };
  const split = {
    status: 'SPLIT',
    subtotal: D('100.00'),
    totalAmount: D('118.00'),
    children: [
      {
        id: 'c1',
        status: 'OPEN',
        billNumber: 'INV-2',
        splitLabel: 'Guest 1',
        totalAmount: D('59.00'),
        payments: [],
      },
      {
        id: 'c2',
        status: 'OPEN',
        billNumber: 'INV-3',
        splitLabel: 'Guest 2',
        totalAmount: D('59.00'),
        payments: [],
      },
    ],
  };

  it('cancels the guest bills and reopens the root when nobody has paid', async () => {
    const { service, context } = setup(split);
    context.updateRoot.mockResolvedValue(billRecord({ status: 'OPEN' }));

    const restored = await service.unsplit(actor, 'b1');

    expect(context.cancelChildren).toHaveBeenCalledWith('Unsplit');
    expect(context.updateRoot).toHaveBeenCalledWith({ status: 'OPEN' });
    expect(context.addEvent).toHaveBeenCalledWith(expect.objectContaining({ kind: 'UNSPLIT' }));
    expect(restored.status).toBe('OPEN');
  });

  it('refuses to unsplit once a guest has paid', async () => {
    const { service, context } = setup({
      ...split,
      children: [
        { ...split.children[0]!, payments: [paymentRow({ amount: D('59.00') })] },
        split.children[1]!,
      ],
    });
    await expect(service.unsplit(actor, 'b1')).rejects.toThrow(
      'A guest has already paid. This split can no longer be undone.',
    );
    expect(context.cancelChildren).not.toHaveBeenCalled();
  });

  it('refuses to unsplit a bill that is not split', async () => {
    const { service } = setup(open);
    await expect(service.unsplit(actor, 'b1')).rejects.toThrow('Only a split bill can be unsplit');
  });
});

describe('BillsService.recordFailedPayment', () => {
  const open = { status: 'OPEN', subtotal: D('100.00'), totalAmount: D('118.00') };
  const failedRow = (reason: string) => ({
    ...paymentRow({ amount: D('118.00') }),
    status: 'FAILED' as const,
    failureReason: reason,
    paidAt: null,
  });

  it('records the attempt as FAILED and logs it without changing the balance', async () => {
    const createPayment = jest.fn().mockResolvedValue(failedRow('Card declined'));
    const { service, context } = setup(open, 'SUBMITTED', createPayment);

    const response = await service.recordFailedPayment(actor, 'b1', {
      paymentMethod: 'CARD',
      amount: '118.00',
      failureReason: 'Card declined',
    });

    expect(createPayment).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'FAILED', paidAt: null, failureReason: 'Card declined' }),
    );
    expect(context.addEvent).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'PAYMENT_FAILED' }),
    );
    expect(response.payment.status).toBe('FAILED');
    expect(response.payment.failureReason).toBe('Card declined');
  });

  it('refuses an attempt on a split root', async () => {
    const { service, createPayment } = setup({ ...open, status: 'SPLIT' });
    await expect(
      service.recordFailedPayment(actor, 'b1', {
        paymentMethod: 'CARD',
        amount: '118.00',
        failureReason: 'Declined',
      }),
    ).rejects.toThrow('Payments can only be recorded against open bills');
    expect(createPayment).not.toHaveBeenCalled();
  });

  it('a retry after a failed attempt settles the full balance', async () => {
    const createPayment = jest
      .fn()
      .mockResolvedValueOnce(failedRow('Declined'))
      .mockResolvedValueOnce(paymentRow({ amount: D('118.00') }));
    const { service } = setup(open, 'SUBMITTED', createPayment);

    await service.recordFailedPayment(actor, 'b1', {
      paymentMethod: 'CARD',
      amount: '118.00',
      failureReason: 'Declined',
    });
    const retry = await service.recordPayment(actor, 'b1', {
      paymentMethod: 'CASH',
      amount: '118.00',
      waSendReceipt: false,
    });

    expect(retry.bill.status).toBe('PAID');
    expect(createPayment).toHaveBeenCalledTimes(2);
  });
});

describe('BillsService changes after a payment or a split', () => {
  const open = { status: 'OPEN', subtotal: D('100.00'), totalAmount: D('118.00') };

  it('cancel is refused once a guest has paid', async () => {
    const { service, context } = setup({
      ...open,
      payments: [paymentRow({ amount: D('50.00') })],
    });
    await expect(service.cancel(actor, 'b1', { reason: 'Mistake' })).rejects.toThrow(
      'A bill with payments cannot be changed',
    );
    expect(context.update).not.toHaveBeenCalled();
  });

  it('cancel is refused on a guest bill from a split', async () => {
    const { service } = setup({ ...open, parentBillId: 'root1' });
    await expect(service.cancel(actor, 'b1', { reason: 'Mistake' })).rejects.toThrow(
      'A guest bill from a split cannot be changed. Unsplit the bill first.',
    );
  });
});

describe('BillsService.settleQrSession', () => {
  // ₹250 + 5% GST = ₹262.50: the bill and the QR shares must agree to the paisa.
  const bill = {
    status: 'OPEN',
    subtotal: D('250.00'),
    totalAmount: D('262.50'),
    payments: [],
    parent: null,
  };
  const share = (id: string, amount: string) => ({
    id,
    paymentMethod: 'UPI',
    paidAmount: D(amount),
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
    expect(service.generate).toHaveBeenCalledWith(actor, 'o1', tx);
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
  it('treats the reference as optional for every method, Wallet included', () => {
    for (const paymentMethod of ['CASH', 'CARD', 'UPI', 'WALLET'])
      expect(recordPaymentRequestSchema.safeParse({ paymentMethod, amount: '1.00' }).success).toBe(
        true,
      );
  });

  it('rejects unknown methods', () => {
    expect(
      recordPaymentRequestSchema.safeParse({ paymentMethod: 'CHEQUE', amount: '1.00' }).success,
    ).toBe(false);
  });
});
