import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import type { DayClosingTotals } from '@rms/api-contract';
import { Prisma } from '@rms/db';

import type { Actor } from '../common/auth/authenticated-request';
import { EMPTY_ATTENTION, EMPTY_TOTALS } from './day-closing.mapper';
import type { DayClosingNotifier } from './day-closing.notifier';
import type { DayClosingRepository, DayClosingRow } from './day-closing.repository';
import { DayClosingService } from './day-closing.service';

const owner = {
  userId: 'u-owner',
  restaurantId: 'r1',
  isOwner: true,
  permissions: [],
} as unknown as Actor;
const manager = {
  userId: 'u-mgr',
  restaurantId: 'r1',
  isOwner: false,
  permissions: ['day-closing:manage'],
} as unknown as Actor;

const DAY = '2026-12-13';
const restaurant = {
  name: 'Spice Garden',
  timezone: 'Asia/Kolkata',
  currency: 'INR',
  cutoffMinute: 240,
  varianceAlert: new Prisma.Decimal(100),
  whatsAppSummaryEnabled: false,
};

const totals: DayClosingTotals = {
  ...EMPTY_TOTALS,
  bills: {
    ...EMPTY_TOTALS.bills,
    paidCount: 3,
    subtotal: '1000.00',
    discount: '100.00',
    taxableValue: '900.00',
    gst: '45.00',
    total: '945.00',
    cancelledCount: 2,
  },
  tips: '20.00',
  // Split tender: 400 of a 600 bill in cash, the rest by UPI; plus a card bill.
  methods: { CASH: '500.00', CARD: '200.00', UPI: '265.00' },
  payments: 3,
};

const openOrder = {
  id: 'o1',
  tableNumber: 'T1',
  status: 'SUBMITTED',
  openedAt: '2026-12-13T18:00:00.000Z',
};
const noBlockers = { openOrders: [], openBills: [] };
const counts = {
  lossFlags: {
    total: 3,
    byKind: {
      VOID_AFTER_COOKING: 2,
      REPEATED_VOIDS: 0,
      BILL_CANCELLED_AFTER_COOKING: 0,
      LARGE_DISCOUNT: 1,
    },
  },
  openLossCases: 1,
  wasteNeedsReview: 2,
  openFoodIncidents: 0,
};

function rowFrom(data: Record<string, unknown>, status: 'OPEN' | 'CLOSED' = 'CLOSED') {
  return {
    id: 'dc1',
    restaurantId: 'r1',
    businessDate: new Date(`${DAY}T00:00:00.000Z`),
    status,
    openedAt: new Date('2026-12-12T22:30:00.000Z'),
    closedAt: new Date('2026-12-13T23:00:00.000Z'),
    lockedAt: null,
    expectedTotals: totals,
    attention: EMPTY_ATTENTION,
    expectedCash: new Prisma.Decimal('500.00'),
    countedCash: new Prisma.Decimal('500.00'),
    cashVariance: new Prisma.Decimal('0.00'),
    notes: null,
    forceClosed: false,
    overrideReason: null,
    carriedOrders: 0,
    carriedBills: 0,
    legacy: false,
    reopenedAt: null,
    reopenReason: null,
    closedBy: { id: 'u-owner', name: 'Owner' },
    reopenedBy: null,
    ...data,
  } as unknown as DayClosingRow;
}

type Overrides = Partial<{
  existing: DayClosingRow | null;
  blockers: { openOrders: unknown[]; openBills: unknown[] };
  latestClosed: string | null;
  now: string;
}>;

function setup(overrides: Overrides = {}) {
  const { existing = null, blockers = noBlockers, latestClosed = null } = overrides;
  const db = {
    restaurant: {
      findUnique: jest
        .fn()
        .mockResolvedValue({ timezone: restaurant.timezone, dayClosingCutoffMinute: 240 }),
    },
    dayClosing: { findFirst: jest.fn().mockResolvedValue(null) },
  };
  const calls: string[] = [];
  const repository = {
    read: jest.fn((run: (d: unknown) => unknown) => run(db)),
    locked: jest.fn((_id: string, run: (d: unknown) => unknown) => run(db)),
    restaurant: jest.fn().mockResolvedValue(restaurant),
    findByDate: jest.fn().mockResolvedValue(existing),
    list: jest.fn().mockResolvedValue([rowFrom({})]),
    latestClosedDate: jest.fn().mockResolvedValue(latestClosed),
    totals: jest.fn().mockResolvedValue(totals),
    blockers: jest.fn().mockResolvedValue(blockers),
    earlierUnclosed: jest.fn().mockResolvedValue(['2026-12-11']),
    attention: jest.fn().mockResolvedValue(counts),
    carryForward: jest.fn().mockImplementation(async () => {
      calls.push('carryForward');
      return { orders: 1, bills: 0 };
    }),
    upsertClosed: jest
      .fn()
      .mockImplementation(async (_db: unknown, data: Record<string, unknown>) => {
        calls.push('upsert');
        return rowFrom({
          expectedTotals: data.expectedTotals,
          attention: data.attention,
          expectedCash: new Prisma.Decimal(data.expectedCash as string),
          countedCash: new Prisma.Decimal(data.countedCash as string),
          cashVariance: new Prisma.Decimal(data.cashVariance as string),
          notes: data.notes,
          forceClosed: data.forceClosed,
          overrideReason: data.overrideReason,
          carriedOrders: data.carriedOrders,
          carriedBills: data.carriedBills,
        });
      }),
    markReopened: jest
      .fn()
      .mockImplementation(async (_db: unknown, _id: string, data: Record<string, unknown>) =>
        rowFrom({ ...data, lockedAt: null }, 'OPEN'),
      ),
    addEvent: jest.fn().mockResolvedValue(undefined),
  };
  const notifier = { closed: jest.fn().mockResolvedValue(undefined) };
  const service = new DayClosingService(
    repository as unknown as DayClosingRepository,
    notifier as unknown as DayClosingNotifier,
  );
  return { service, repository, notifier, calls };
}

const close = { date: DAY, countedCash: '500.00' };

describe('DayClosingService.preview', () => {
  it('returns the reconciliation with split tenders counted per leg and tips on their own', async () => {
    const { service } = setup();
    const preview = await service.preview(owner, { date: DAY });
    expect(preview.totals.methods).toEqual({ CASH: '500.00', CARD: '200.00', UPI: '265.00' });
    expect(preview.totals.tips).toBe('20.00');
    expect(preview.totals.bills).toMatchObject({ taxableValue: '900.00', gst: '45.00' });
    expect(preview.attention).toMatchObject({
      cancelledBills: 2,
      wasteNeedsReview: 2,
      openLossCases: 1,
    });
    expect(preview.attention.lossFlags.byKind.VOID_AFTER_COOKING).toBe(2);
    expect(preview.earlierUnclosed).toEqual(['2026-12-11']);
    expect(preview).toMatchObject({ status: 'OPEN', canClose: true, closing: null });
  });

  it('blocks closing while orders or bills are open, and only the owner can override', async () => {
    const { service } = setup({ blockers: { openOrders: [openOrder], openBills: [] } });
    await expect(service.preview(manager, { date: DAY })).resolves.toMatchObject({
      canClose: false,
      canOverride: false,
    });
    await expect(service.preview(owner, { date: DAY })).resolves.toMatchObject({
      canClose: false,
      canOverride: true,
    });
  });

  it('shows the stored snapshot of a closed day instead of recomputing it', async () => {
    const { service, repository } = setup({ existing: rowFrom({}) });
    const preview = await service.preview(manager, { date: DAY });
    expect(preview).toMatchObject({ status: 'CLOSED', canClose: false });
    expect(preview.closing?.closedBy).toEqual({ id: 'u-owner', name: 'Owner' });
    expect(repository.totals).not.toHaveBeenCalled();
  });

  it('rejects a date after the current business day', async () => {
    await expect(setup().service.preview(owner, { date: '2999-01-01' })).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });
});

describe('DayClosingService.close', () => {
  it('closes a clean day, stores the variance and audits it', async () => {
    const { service, repository, notifier } = setup();
    const record = await service.close(manager, {
      ...close,
      countedCash: '480.00',
      notes: 'Short by 20',
    });
    expect(repository.upsertClosed).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        businessDate: DAY,
        expectedCash: '500.00',
        countedCash: '480.00',
        cashVariance: '-20.00',
        forceClosed: false,
        closedByUserId: 'u-mgr',
      }),
    );
    expect(repository.addEvent).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ kind: 'CLOSED', actorId: 'u-mgr' }),
    );
    expect(repository.carryForward).not.toHaveBeenCalled();
    expect(record.status).toBe('CLOSED');
    expect(notifier.closed).toHaveBeenCalledWith(manager, record, restaurant);
  });

  it('stores the Needs attention counts with the snapshot', async () => {
    const { service, repository } = setup();
    await service.close(manager, close);
    const stored = repository.upsertClosed.mock.calls[0]?.[1];
    expect(stored.attention).toMatchObject({
      lossFlags: { total: 3 },
      openLossCases: 1,
      wasteNeedsReview: 2,
      cancelledBills: 2,
      cashVarianceAlert: false,
    });
  });

  it('returns 409 and writes nothing when open orders remain', async () => {
    const { service, repository, notifier } = setup({
      blockers: { openOrders: [openOrder], openBills: [] },
    });
    await expect(service.close(manager, close)).rejects.toBeInstanceOf(ConflictException);
    expect(repository.upsertClosed).not.toHaveBeenCalled();
    expect(notifier.closed).not.toHaveBeenCalled();
  });

  it('refuses an override from anyone but the owner', async () => {
    const { service, repository } = setup({ blockers: { openOrders: [openOrder], openBills: [] } });
    await expect(
      service.close(manager, { ...close, override: { reason: 'Guests left' } }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(repository.upsertClosed).not.toHaveBeenCalled();
  });

  it('lets the owner override: carries open items forward and audits a force close', async () => {
    const { service, repository, calls } = setup({
      blockers: { openOrders: [openOrder], openBills: [] },
    });
    const record = await service.close(owner, { ...close, override: { reason: 'Guests left' } });
    expect(repository.carryForward).toHaveBeenCalledWith(
      expect.anything(),
      'r1',
      DAY,
      '2026-12-14',
    );
    expect(calls).toEqual(['carryForward', 'upsert']);
    expect(repository.upsertClosed).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        forceClosed: true,
        overrideReason: 'Guests left',
        carriedOrders: 1,
        carriedBills: 0,
      }),
    );
    expect(repository.addEvent).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        kind: 'FORCE_CLOSED',
        reason: 'Guests left',
        data: expect.objectContaining({ carriedOrders: 1 }),
      }),
    );
    expect(record.attention.carriedOrders).toBe(1);
  });

  it('allows a variance but requires a note above the alert level', async () => {
    const { service, repository } = setup();
    // 500 expected, 350 counted: ₹150 short, above the ₹100 alert.
    await expect(service.close(manager, { ...close, countedCash: '350.00' })).rejects.toThrow(
      'Add a note explaining the cash variance',
    );
    expect(repository.upsertClosed).not.toHaveBeenCalled();
    await expect(
      service.close(manager, { ...close, countedCash: '350.00', notes: '  Float to the bank  ' }),
    ).resolves.toMatchObject({ cashVariance: '-150.00', notes: 'Float to the bank' });
    expect(repository.upsertClosed.mock.calls[0]?.[1].attention.cashVarianceAlert).toBe(true);
  });

  it('does not need a note at exactly the alert level', async () => {
    await expect(
      setup().service.close(manager, { ...close, countedCash: '600.00' }),
    ).resolves.toMatchObject({
      cashVariance: '100.00',
    });
  });

  it('returns 409 for a day that is already closed', async () => {
    const { service, repository } = setup({ existing: rowFrom({}) });
    await expect(service.close(manager, close)).rejects.toBeInstanceOf(ConflictException);
    expect(repository.upsertClosed).not.toHaveBeenCalled();
  });

  it('can close a reopened day again', async () => {
    const { service, notifier } = setup({ existing: rowFrom({}, 'OPEN') });
    await expect(service.close(manager, close)).resolves.toMatchObject({ status: 'CLOSED' });
    expect(notifier.closed).toHaveBeenCalledTimes(1);
  });

  it('rejects a date after the current business day', async () => {
    await expect(
      setup().service.close(manager, { ...close, date: '2999-01-01' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('does not notify when the close fails', async () => {
    const { service, repository, notifier } = setup();
    repository.upsertClosed.mockRejectedValueOnce(new Error('db down'));
    await expect(service.close(manager, close)).rejects.toThrow('db down');
    expect(notifier.closed).not.toHaveBeenCalled();
  });
});

describe('DayClosingService.reopen', () => {
  const reopen = { reason: 'Wrong cash count' };

  it('is owner only', async () => {
    const { service, repository } = setup({ existing: rowFrom({}), latestClosed: DAY });
    await expect(service.reopen(manager, DAY, reopen)).rejects.toBeInstanceOf(ForbiddenException);
    expect(repository.markReopened).not.toHaveBeenCalled();
  });

  it('unlocks the latest closed day and writes the audit event', async () => {
    const { service, repository } = setup({ existing: rowFrom({}), latestClosed: DAY });
    const record = await service.reopen(owner, DAY, reopen);
    expect(record.status).toBe('OPEN');
    expect(repository.markReopened).toHaveBeenCalledWith(
      expect.anything(),
      'dc1',
      expect.objectContaining({ reopenedByUserId: 'u-owner', reopenReason: 'Wrong cash count' }),
    );
    expect(repository.addEvent).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ kind: 'REOPENED', actorId: 'u-owner', reason: 'Wrong cash count' }),
    );
  });

  it('only reopens the most recent closed day', async () => {
    const { service } = setup({ existing: rowFrom({}), latestClosed: '2026-12-14' });
    await expect(service.reopen(owner, DAY, reopen)).rejects.toThrow(
      'Only the most recent closed day can be reopened',
    );
  });

  it('refuses a day that is not closed', async () => {
    const { service } = setup({ existing: rowFrom({}, 'OPEN'), latestClosed: DAY });
    await expect(service.reopen(owner, DAY, reopen)).rejects.toBeInstanceOf(ConflictException);
  });
});
