import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { API_ERROR_CODES, recordPaymentRequestSchema } from '@rms/api-contract';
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
    service: new BillsService(repository, qrRealtime, flags, stubWa, stubWaRepo),
    createPayment,
    flags,
  };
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

describe('BillsService.settleQrSession', () => {
  // ₹250 + 5% GST = ₹262.50: the bill and the QR shares must agree to the paisa.
  const bill = { status: 'OPEN', subtotal: D('250.00'), totalAmount: D('262.50') };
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
          ...dayStubs,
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
  it('treats the reference as optional for every method', () => {
    for (const paymentMethod of ['CASH', 'CARD', 'UPI'])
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
    maxDiscountPercent: D('20.00'),
    timezone: 'Asia/Kolkata',
  };
  const bill = {
    status: 'OPEN',
    subtotal: D('100.00'),
    totalAmount: D('105.00'),
    discountAmount: D('0.00'),
    gstRate: D('5.00'),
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
