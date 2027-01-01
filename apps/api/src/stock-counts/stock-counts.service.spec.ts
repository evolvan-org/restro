import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@rms/db';
import { Permission } from '@rms/permissions';

import type { Actor } from '../common/auth/authenticated-request';
import type { LossAnalysisService } from '../loss/loss-analysis.service';
import type { InventoryService } from '../stock/inventory.service';
import { toStockCountSheet } from './stock-counts.mapper';
import type {
  SheetItemRecord,
  StockCountLineRecord,
  StockCountRecord,
  StockCountsContext,
  StockCountsRepository,
} from './stock-counts.repository';
import { StockCountsService } from './stock-counts.service';

const D = (value: string | number) => new Prisma.Decimal(value);
const MANAGER = { id: 'u-manager', name: 'Meera' };

function actor(permissions: Permission[] = [Permission.STOCK_COUNT_WRITE]): Actor {
  return {
    userId: MANAGER.id,
    restaurantId: 'r1',
    roleId: 'role1',
    role: 'MANAGER',
    isOwner: false,
    permissions,
    emailVerifiedAt: null,
    features: [],
    subscription: null,
  };
}

function countRecord(overrides: Partial<StockCountRecord> = {}): StockCountRecord {
  return {
    id: 'c1',
    restaurantId: 'r1',
    number: 31,
    status: 'DRAFT',
    blind: true,
    stockItemIds: [],
    note: '',
    startedByUserId: MANAGER.id,
    submittedByUserId: null,
    submittedAt: null,
    appliedByUserId: null,
    appliedAt: null,
    cancelledAt: null,
    createdAt: new Date('2026-12-02T03:00:00Z'),
    updatedAt: new Date('2026-12-02T03:00:00Z'),
    startedBy: MANAGER,
    submittedBy: null,
    appliedBy: null,
    _count: { lines: 0 },
    ...overrides,
  };
}

function item(overrides: Partial<SheetItemRecord> = {}): SheetItemRecord {
  return {
    id: 'paneer',
    name: 'Paneer',
    baseUnit: 'G',
    unitVolumeMl: null,
    currentStock: D(7000),
    storageArea: 'Walk-in',
    spotCountUntil: null,
    recountFlaggedAt: null,
    ...overrides,
  };
}

function line(overrides: Partial<StockCountLineRecord> = {}): StockCountLineRecord {
  return {
    id: 'l1',
    countId: 'c1',
    stockItemId: 'paneer',
    countedQuantity: D(6500),
    enteredQuantity: D('6.5'),
    enteredUnit: 'KG',
    source: 'COUNTED',
    countedByUserId: MANAGER.id,
    countedAt: new Date('2026-12-02T04:00:00Z'),
    systemQuantity: null,
    createdAt: new Date('2026-12-02T04:00:00Z'),
    updatedAt: new Date('2026-12-02T04:00:00Z'),
    countedBy: MANAGER,
    ...overrides,
  };
}

function setup(
  count: StockCountRecord | null = countRecord(),
  items = [item()],
  lines: StockCountLineRecord[] = [],
) {
  const context = {
    restaurant: jest
      .fn()
      .mockResolvedValue({ timezone: 'Asia/Kolkata', stockCountBlindDefault: true }),
    list: jest.fn(),
    count: jest.fn().mockResolvedValue(count),
    draft: jest.fn().mockResolvedValue(null),
    nextNumber: jest.fn().mockResolvedValue(32),
    create: jest
      .fn()
      .mockImplementation(async (data: Partial<StockCountRecord>) =>
        countRecord({ ...data, id: 'c2' }),
      ),
    transition: jest.fn().mockResolvedValue(true),
    countableItems: jest.fn().mockResolvedValue(items),
    itemsByIds: jest.fn().mockResolvedValue(items),
    lines: jest.fn().mockResolvedValue(lines),
    upsertLine: jest.fn(),
    deleteLine: jest.fn().mockResolvedValue(true),
    movementsSinceCounted: jest.fn().mockResolvedValue([]),
    setSystemQuantity: jest.fn(),
    previouslyCounted: jest.fn().mockResolvedValue(new Set<string>()),
    insertAssumedLines: jest.fn().mockResolvedValue(1),
  } satisfies Record<keyof StockCountsContext, jest.Mock>;
  const tx = {} as Prisma.TransactionClient;
  const repository = {
    read: () => context,
    withWrite: (_restaurantId: string, fn: (c: typeof context, t: typeof tx) => unknown) =>
      fn(context, tx),
  } as unknown as StockCountsRepository;
  const inventory = { applyCountInTransaction: jest.fn() };
  const loss = {
    analyseCount: jest.fn().mockResolvedValue({ id: 'a1' }),
    queueCases: jest.fn().mockResolvedValue(0),
    startQueued: jest.fn(),
  };
  const service = new StockCountsService(
    repository,
    inventory as unknown as InventoryService,
    loss as unknown as LossAnalysisService,
  );
  return { service, context, inventory, loss, tx };
}

describe('StockCountsService', () => {
  describe('start', () => {
    it('follows the restaurant blind default and numbers the count', async () => {
      const { service, context } = setup();
      const sheet = await service.start(actor(), {});
      expect(context.create).toHaveBeenCalledWith(
        expect.objectContaining({ number: 32, blind: true, stockItemIds: [] }),
      );
      expect(sheet.areas[0]?.items[0]?.expectedQuantity).toBeNull();
    });

    it('refuses a second open count', async () => {
      const { service, context } = setup();
      context.draft.mockResolvedValue({ id: 'c1', number: 31 });
      await expect(service.start(actor(), {})).rejects.toThrow(
        new ConflictException('CS-0031 is still open; submit or cancel it first'),
      );
    });

    it('lets only Loss Detective users open a non-blind count', async () => {
      const { service, context } = setup();
      await expect(service.start(actor(), { blind: false })).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      await service.start(actor([Permission.STOCK_COUNT_WRITE, Permission.LOSS_READ]), {
        blind: false,
      });
      expect(context.create).toHaveBeenCalledWith(expect.objectContaining({ blind: false }));
    });

    it('rejects spot-count ingredients that cannot be counted', async () => {
      const { service } = setup();
      await expect(
        service.start(actor(), { stockItemIds: ['paneer', 'archived'] }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('saveLine', () => {
    it('stores the base quantity and who counted it', async () => {
      const { service, context } = setup();
      await service.saveLine(actor(), 'c1', 'paneer', { quantity: '6.5', unit: 'KG' });
      const [countId, stockItemId, data] = context.upsertLine.mock.calls[0] as [
        string,
        string,
        { countedQuantity: Prisma.Decimal; enteredQuantity: Prisma.Decimal },
      ];
      expect([countId, stockItemId]).toEqual(['c1', 'paneer']);
      expect(data.countedQuantity.toFixed()).toBe('6500');
      expect(data.enteredQuantity.toFixed()).toBe('6.5');
      expect(data).toMatchObject({ enteredUnit: 'KG', countedByUserId: MANAGER.id });
    });

    it('rejects a unit that does not fit the ingredient', async () => {
      const { service } = setup();
      await expect(
        service.saveLine(actor(), 'c1', 'paneer', { quantity: '2', unit: 'L' }),
      ).rejects.toThrow(new BadRequestException("“Paneer” can't be counted in L"));
    });

    it('keeps a spot count to its ingredients', async () => {
      const { service } = setup(countRecord({ stockItemIds: ['onion'] }));
      await expect(
        service.saveLine(actor(), 'c1', 'paneer', { quantity: '1', unit: 'KG' }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('refuses lines on a submitted count', async () => {
      const { service } = setup(countRecord({ status: 'SUBMITTED' }));
      await expect(
        service.saveLine(actor(), 'c1', 'paneer', { quantity: '1', unit: 'KG' }),
      ).rejects.toThrow(new ConflictException('This count is no longer open'));
    });
  });

  describe('submit', () => {
    it('snapshots stock as it was when each line was counted', async () => {
      const { service, context, loss, tx } = setup(
        countRecord({ _count: { lines: 1 } }),
        [item()],
        [line()],
      );
      // 400 g were sold after the count: today's 7000 g was 7400 g when counted.
      context.movementsSinceCounted.mockResolvedValue([{ lineId: 'l1', since: D(-400) }]);
      await service.submit(actor(), 'c1');
      expect(context.setSystemQuantity).toHaveBeenCalledWith('l1', D(7400));
      expect(context.transition).toHaveBeenCalledWith(
        'c1',
        'DRAFT',
        expect.objectContaining({ status: 'SUBMITTED', submittedByUserId: MANAGER.id }),
      );
      // Variances only: cases and AI summaries wait for Analyze.
      expect(loss.analyseCount).toHaveBeenCalledWith(tx, 'r1', 'c1');
      expect(loss.queueCases).not.toHaveBeenCalled();
      expect(loss.startQueued).not.toHaveBeenCalled();
    });

    it('needs at least one counted ingredient', async () => {
      const { service } = setup();
      await expect(service.submit(actor(), 'c1')).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('apply', () => {
    it('moves stock by counted minus snapshot, once', async () => {
      const submitted = countRecord({ status: 'SUBMITTED', _count: { lines: 2 } });
      const { service, context, inventory, tx } = setup(
        submitted,
        [item()],
        [
          line({ systemQuantity: D(7400) }),
          line({
            id: 'l2',
            stockItemId: 'onion',
            countedQuantity: D(3000),
            systemQuantity: D(3000),
          }),
        ],
      );
      await service.apply(actor(), 'c1');
      expect(inventory.applyCountInTransaction).toHaveBeenCalledWith(
        tx,
        'r1',
        MANAGER.id,
        [
          { stockItemId: 'paneer', delta: D(-900) },
          { stockItemId: 'onion', delta: D(0) },
        ],
        'Stock count CS-0031',
      );
      expect(context.transition).toHaveBeenCalledWith(
        'c1',
        'SUBMITTED',
        expect.objectContaining({ appliedByUserId: MANAGER.id }),
        { appliedAt: null },
      );
    });

    it('refuses an open or already applied count', async () => {
      await expect(setup().service.apply(actor(), 'c1')).rejects.toBeInstanceOf(ConflictException);
      const applied = countRecord({ status: 'SUBMITTED', appliedAt: new Date() });
      await expect(setup(applied).service.apply(actor(), 'c1')).rejects.toThrow(
        new ConflictException('This count was already applied to stock'),
      );
    });
  });

  describe('fillExpected', () => {
    const sheetItems = [
      item(),
      item({ id: 'rice', name: 'Rice', currentStock: D(12000) }),
      item({ id: 'oil', name: 'Oil', baseUnit: 'ML', currentStock: D(2500) }),
      item({ id: 'ghee', name: 'Ghee', currentStock: D(-200) }),
      item({ id: 'cream', name: 'Cream', recountFlaggedAt: new Date() }),
    ];

    it('fills only never-counted, uncounted, trusted ingredients at system stock', async () => {
      const { service, context } = setup(countRecord(), sheetItems, [line()]);
      context.previouslyCounted.mockResolvedValue(new Set(['rice']));
      await service.fillExpected(actor(), 'c1');
      expect(context.insertAssumedLines).toHaveBeenCalledWith(
        'c1',
        [{ stockItemId: 'oil', quantity: D(2500), unit: 'ML' }],
        MANAGER.id,
        expect.any(Date),
      );
    });

    it('works on a blind count without Loss Detective access', async () => {
      const { service, context } = setup(countRecord({ blind: true }), [item()]);
      await service.fillExpected(actor(), 'c1');
      expect(context.insertAssumedLines).toHaveBeenCalledTimes(1);
    });

    it('refuses when nothing can be filled', async () => {
      const { service, context } = setup(countRecord(), [item()]);
      context.previouslyCounted.mockResolvedValue(new Set(['paneer']));
      await expect(service.fillExpected(actor(), 'c1')).rejects.toBeInstanceOf(BadRequestException);
      expect(context.insertAssumedLines).not.toHaveBeenCalled();
    });

    it('refuses a count that is no longer open', async () => {
      const { service } = setup(countRecord({ status: 'SUBMITTED' }));
      await expect(service.fillExpected(actor(), 'c1')).rejects.toBeInstanceOf(ConflictException);
    });
  });

  it('cancels only an open count', async () => {
    const { service, context } = setup();
    await service.cancel(actor(), 'c1');
    expect(context.transition).toHaveBeenCalledWith(
      'c1',
      'DRAFT',
      expect.objectContaining({ status: 'CANCELLED' }),
    );
    await expect(
      setup(countRecord({ status: 'CANCELLED' })).service.cancel(actor(), 'c1'),
    ).rejects.toBeInstanceOf(ConflictException);
  });
});

describe('toStockCountSheet', () => {
  const items = [
    item(),
    item({ id: 'rice', name: 'Basmati rice', storageArea: 'Dry store' }),
    item({ id: 'oil', name: 'Oil', baseUnit: 'ML', storageArea: null }),
    item({
      id: 'butter',
      name: 'Butter',
      spotCountUntil: new Date('2026-12-05T00:00:00Z'),
    }),
  ];

  it('groups by area, named areas first, due-today items on top', () => {
    const sheet = toStockCountSheet(countRecord(), items, [], '2026-12-02');
    expect(sheet.areas.map((area) => area.name)).toEqual(['Dry store', 'Walk-in', null]);
    expect(sheet.areas[1]?.items.map((entry) => [entry.name, entry.dueToday])).toEqual([
      ['Butter', true],
      ['Paneer', false],
    ]);
    expect(sheet.totalItems).toBe(4);
  });

  it('hides expected quantities on an open blind count only', () => {
    const blind = toStockCountSheet(countRecord(), items, [], '2026-12-02');
    expect(blind.areas.flatMap((a) => a.items).every((e) => e.expectedQuantity === null)).toBe(
      true,
    );
    const open = toStockCountSheet(countRecord({ blind: false }), items, [], '2026-12-02');
    expect(open.areas[1]?.items[1]?.expectedQuantity).toBe('7000');
  });

  it('shows the snapshot and difference once submitted', () => {
    const sheet = toStockCountSheet(
      countRecord({ status: 'SUBMITTED' }),
      [item()],
      [line({ systemQuantity: D(7400) })],
      '2026-12-02',
    );
    const entry = sheet.areas[0]?.items[0];
    expect(entry?.expectedQuantity).toBe('7400');
    expect(entry?.line?.difference).toBe('-900');
  });

  it('marks first counts on an open count only', () => {
    const before = new Set(['paneer']);
    const open = toStockCountSheet(
      countRecord(),
      [item(), item({ id: 'rice', name: 'Rice' })],
      [],
      '2026-12-02',
      before,
    );
    expect(open.areas[0]?.items.map((entry) => [entry.name, entry.firstCount])).toEqual([
      ['Paneer', false],
      ['Rice', true],
    ]);
    const closed = toStockCountSheet(
      countRecord({ status: 'SUBMITTED' }),
      [item()],
      [line()],
      '2026-12-02',
    );
    expect(closed.areas[0]?.items[0]?.firstCount).toBe(false);
    expect(closed.areas[0]?.items[0]?.line?.source).toBe('COUNTED');
  });
});
