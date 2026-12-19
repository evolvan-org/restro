import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { API_ERROR_CODES, recordPaymentRequestSchema } from '@rms/api-contract';
import { Prisma } from '@rms/db';

import type { Actor } from '../common/auth/authenticated-request';
import type { RateLimitService } from '../common/rate-limit/rate-limit.service';
import type { EmailService } from '../email/email.service';
import type { LossFlagService } from '../loss/loss-flag.service';
import type { QrRealtimePublisher } from '../notifications/qr-realtime.publisher';
import type { WhatsAppSettingsRepository } from '../restaurant/whatsapp-settings.repository';
import type { WhatsAppService } from '../whatsapp/whatsapp.service';
import type { BillApprovalService } from './bill-approval.service';
import {
  type BillsRepository,
  LIVE_SPLIT_CHILDREN,
  PaymentConflictError,
} from './bills.repository';
import { BillsService } from './bills.service';

const stubApproval = { approve: jest.fn() } as unknown as BillApprovalService;
const stubLimits = { consume: jest.fn() } as unknown as RateLimitService;
const stubEmail = { send: jest.fn() } as unknown as EmailService;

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

const orderItem = {
  id: 'i1',
  quantity: 1,
  voidedQuantity: 0,
  chargedVoidQuantity: 0,
  compedQuantity: 0,
  taxClassSnapshot: 'GST' as const,
  sentQuantity: 1,
  unitPrice: D('100.00'),
  nameSnapshot: 'Thali',
  variantName: null,
  menuItem: { name: 'Thali', category: { taxClass: 'GST' as const } },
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
    businessDate: new Date('2026-12-13T00:00:00.000Z'),
    updatedAt: new Date('2026-12-01T10:00:00Z'),
    status: 'OPEN',
    subtotal: D('100.00'),
    discountAmount: D('0.00'),
    gstRate: D('18.00'),
    gstAmount: D('18.00'),
    compAmount: D('0.00'),
    gstTaxableAmount: D('100.00'),
    vatRate: D('0.00'),
    vatTaxableAmount: D('0.00'),
    vatAmount: D('0.00'),
    serviceChargeRate: D('0.00'),
    serviceChargeAmount: D('0.00'),
    serviceChargeRemoved: false,
    discountApprovedById: null,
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
    hasSeatedParty: jest.fn().mockResolvedValue(false),
    getTableStatus: jest.fn().mockResolvedValue(null),
    updateTableStatus: jest.fn().mockResolvedValue(true),
    releaseMergedTables: jest.fn().mockResolvedValue([]),
    withTableStatusSavepoint: jest.fn().mockResolvedValue(null),
    closeQrSessions: jest.fn().mockResolvedValue([]),
    ...dayStubs,
  };
  const repository = {
    linkOrderParty: jest.fn().mockResolvedValue(undefined),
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
    service: new BillsService(
      repository,
      qrRealtime,
      flags,
      stubWa,
      stubWaRepo,
      stubApproval,
      stubLimits,
      stubEmail,
    ),
    context,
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
            payments: [],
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
      stubLimits,
      stubEmail,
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

describe('BillsService split, unsplit and split again', () => {
  type StoredBill = ReturnType<typeof billRecord> & { id: string; parentBillId: string | null };

  /**
   * An in-memory order with its bills, served the way `withLockedOrder` serves them: a root sees
   * its live children, a child sees its root's subtotal. Cancelled guest bills stay linked to the
   * root, as they do in the database, and are dropped by the same filter the repository applies.
   */
  function store() {
    const bills = new Map<string, StoredBill>([['b1', billRecord() as StoredBill]]);
    const isLive = (bill: StoredBill): boolean => bill.status !== LIVE_SPLIT_CHILDREN.status.not;
    const childrenOf = (rootId: string): StoredBill[] =>
      [...bills.values()].filter((bill) => bill.parentBillId === rootId && isLive(bill));
    const view = (bill: StoredBill): StoredBill => {
      const rootId = bill.parentBillId ?? bill.id;
      return {
        ...bill,
        parent: bill.parentBillId ? { subtotal: bills.get(rootId)!.subtotal } : null,
        children: bill.parentBillId ? [] : childrenOf(bill.id),
      };
    };
    const completeOrder = jest.fn().mockResolvedValue(true);
    let numbers = 1;
    let payments = 0;
    const repository = {
      linkOrderParty: jest.fn().mockResolvedValue(undefined),
      withLockedOrder: jest.fn(
        async (_r: string, target: { billId: string }, run: (c: unknown) => unknown) => {
          const bill = bills.get(target.billId)!;
          const rootId = bill.parentBillId ?? bill.id;
          const save = (id: string, data: Record<string, unknown>): StoredBill => {
            bills.set(id, { ...bills.get(id)!, ...data } as StoredBill);
            return view(bills.get(id)!);
          };
          return run({
            ...dayStubs,
            bill: view(bill),
            order: {
              id: 'o1',
              status: 'SUBMITTED',
              reservationId: null,
              table: { id: 't1', tableNumber: 'T1', captainUserId: null },
              items: [orderItem],
              kots: [{ status: 'COMPLETED' }],
            },
            paidQrShares: jest.fn().mockResolvedValue([]),
            restaurant: jest.fn().mockResolvedValue({ timezone: 'Asia/Kolkata' }),
            nextNumber: jest.fn(async () => `INV-2026-${String(++numbers).padStart(6, '0')}`),
            createChildren: jest.fn(async (rows: Record<string, unknown>[]) =>
              rows.map((row) => {
                const id = `c-${String(row.billNumber)}`;
                bills.set(id, billRecord({ ...row, id, parentBillId: rootId }) as StoredBill);
                return view(bills.get(id)!);
              }),
            ),
            cancelChildren: jest.fn(async (reason: string) => {
              const open = childrenOf(rootId).filter((child) => child.status === 'OPEN');
              open.forEach((child) =>
                save(child.id, { status: 'CANCELLED', cancellationReason: reason }),
              );
              return open.length;
            }),
            updateRoot: jest.fn(async (data: Record<string, unknown>) => save(rootId, data)),
            update: jest.fn(async (data: Record<string, unknown>) => save(bill.id, data)),
            children: jest.fn(async () => childrenOf(rootId)),
            createPayment: jest.fn(async (data: { amount: Prisma.Decimal }) => {
              const row = {
                ...paymentRow({ amount: data.amount }),
                id: `8b6f2a3c-1111-4111-8111-${String(++payments).padStart(12, '0')}`,
                billId: bill.id,
              };
              save(bill.id, { payments: [...bill.payments, row] });
              return row;
            }),
            addEvent: jest.fn().mockResolvedValue(undefined),
            completeOrder,
            completeReservation: jest.fn(),
            releaseMergedTables: jest.fn().mockResolvedValue([]),
            withTableStatusSavepoint: jest.fn(async (change: () => Promise<void>) => {
              await change();
              return null;
            }),
            hasSeatedParty: jest.fn().mockResolvedValue(false),
            getTableStatus: jest.fn().mockResolvedValue(null),
            closeQrSessions: jest.fn().mockResolvedValue([]),
          });
        },
      ),
    } as unknown as BillsRepository;
    const service = new BillsService(
      repository,
      { publish: jest.fn() } as unknown as QrRealtimePublisher,
      { onBillCancelled: jest.fn(), onDiscount: jest.fn() } as unknown as LossFlagService,
      stubWa,
      stubWaRepo,
      stubApproval,
      stubLimits,
      stubEmail,
    );
    return { service, bills, completeOrder };
  }

  it('completes the order once every guest of the latest split has paid', async () => {
    const { service, bills, completeOrder } = store();

    await service.split(actor, 'b1', { mode: 'EQUAL', guests: 2 });
    await service.unsplit(actor, 'b1');
    await service.split(actor, 'b1', { mode: 'EQUAL', guests: 3 });
    // The guests of the first split are cancelled and must not block undoing the second one.
    await expect(service.unsplit(actor, 'b1')).resolves.toMatchObject({ status: 'OPEN' });
    const { parent, children } = await service.split(actor, 'b1', {
      mode: 'EQUAL',
      guests: 2,
    });

    expect(parent.children.map((child) => child.id)).toEqual(children.map((child) => child.id));
    for (const child of children) {
      await service.recordPayment(actor, child.id, {
        paymentMethod: 'CASH',
        amount: child.totalAmount,
        waSendReceipt: false,
      });
    }

    expect(completeOrder).toHaveBeenCalledTimes(1);
    const cancelled = [...bills.values()].filter((bill) => bill.status === 'CANCELLED');
    expect(cancelled).toHaveLength(5);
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
      stubLimits,
      stubEmail,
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
      stubLimits,
      stubEmail,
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
      stubLimits,
      stubEmail,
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
      parentBillId: null,
      splitLabel: null,
      claimedItems: null,
      payments: [],
      children: [],
      parent: null,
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
      stubLimits,
      stubEmail,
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
  it('treats the reference as optional for every method, Wallet included', () => {
    for (const paymentMethod of ['CASH', 'CARD', 'UPI', 'WALLET'])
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

describe('BillsService.recordPayment · whose bill is it (REST-157)', () => {
  const PARTY = '3f1c2b4a-5d6e-4f70-8a9b-0c1d2e3f4a5b';
  const seatedParty = {
    reservationId: PARTY,
    guestName: 'Ravi',
    phoneNumber: '+919800000001',
    partySize: 2,
  };
  const input = { paymentMethod: 'CASH' as const, amount: '118.00' };

  /** Runs only the party decision; `withLockedOrder` stops the payment right after it. */
  function partySetup(recovered: string | null) {
    const chosen: (string | null)[] = [];
    const repository = {
      linkOrderParty: jest.fn(
        async (_r: string, _t: unknown, choose: (state: unknown) => unknown) => {
          chosen.push(
            (await choose({
              seatedIds: [PARTY],
              recovered,
              seatedParties: () => Promise.resolve([seatedParty]),
            })) as string | null,
          );
        },
      ),
      withLockedOrder: jest.fn(() => Promise.reject(new Error('stop after the party check'))),
    } as unknown as BillsRepository;
    const service = new BillsService(
      repository,
      { publish: jest.fn() } as unknown as QrRealtimePublisher,
      {} as LossFlagService,
      stubWa,
      stubWaRepo,
      stubApproval,
      stubLimits,
      stubEmail,
    );
    return { service, chosen };
  }

  it('asks staff when nothing on record says whose bill it is', async () => {
    const { service } = partySetup(null);
    const error = await service.recordPayment(actor, 'b1', input).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).getResponse()).toMatchObject({
      code: API_ERROR_CODES.BILL_PARTY_UNCONFIRMED,
      seatedParties: [seatedParty],
    });
  });

  it("uses the party the order's QR visit is explicitly linked to", async () => {
    const { service, chosen } = partySetup(PARTY);
    await expect(service.recordPayment(actor, 'b1', input)).rejects.toThrow('stop after');
    expect(chosen).toEqual([PARTY]);
  });

  it('links the party staff confirmed, or none when it is another party', async () => {
    const confirmed = partySetup(null);
    await expect(
      confirmed.service.recordPayment(actor, 'b1', { ...input, billPartyReservationId: PARTY }),
    ).rejects.toThrow('stop after');
    expect(confirmed.chosen).toEqual([PARTY]);

    const other = partySetup(null);
    await expect(
      other.service.recordPayment(actor, 'b1', { ...input, billPartyReservationId: null }),
    ).rejects.toThrow('stop after');
    expect(other.chosen).toEqual([null]);
  });

  it('never asks on the QR share path', async () => {
    const { service, chosen } = partySetup(null);
    await service.linkQrOrderParty(actor, 'o1');
    expect(chosen).toEqual([null]);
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
    parentBillId: null,
    splitLabel: null,
    claimedItems: null,
    payments: [],
    children: [],
    parent: null,
    order,
  };

  function build(context: Record<string, unknown>) {
    const repository = {
      linkOrderParty: jest.fn().mockResolvedValue(undefined),
      withLockedOrder: (_r: string, _t: unknown, run: (c: unknown) => unknown) => run(context),
    } as unknown as BillsRepository;
    return new BillsService(
      repository,
      { publish: jest.fn() } as unknown as QrRealtimePublisher,
      { onBillCancelled: jest.fn(), onDiscount: jest.fn() } as unknown as LossFlagService,
      stubWa,
      stubWaRepo,
      stubApproval,
      stubLimits,
      stubEmail,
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
