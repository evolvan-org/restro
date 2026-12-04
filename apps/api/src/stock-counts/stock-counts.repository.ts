import { Injectable } from '@nestjs/common';
import { Prisma, type StockCountStatus } from '@rms/db';

import {
  INVENTORY_WRITE_TIMEOUT_MS,
  lockRestaurantInventory,
} from '../common/database/inventory-lock';
import { PrismaService } from '../common/database/prisma.service';

const user = { select: { id: true, name: true } } as const;

const countInclude = {
  startedBy: user,
  submittedBy: user,
  appliedBy: user,
  _count: { select: { lines: true } },
} satisfies Prisma.StockCountInclude;

const lineInclude = { countedBy: user } satisfies Prisma.StockCountLineInclude;

const sheetItemSelect = {
  id: true,
  name: true,
  baseUnit: true,
  unitVolumeMl: true,
  currentStock: true,
  storageArea: true,
  spotCountUntil: true,
  recountFlaggedAt: true,
} satisfies Prisma.StockItemSelect;

export type StockCountRecord = Prisma.StockCountGetPayload<{ include: typeof countInclude }>;
export type StockCountLineRecord = Prisma.StockCountLineGetPayload<{
  include: typeof lineInclude;
}>;
export type SheetItemRecord = Prisma.StockItemGetPayload<{ select: typeof sheetItemSelect }>;

/** Ingredients that can be counted: active, configured and with opening stock recorded. */
const countable = { isActive: true, baseUnit: { not: null }, openedAt: { not: null } } as const;

@Injectable()
export class StockCountsRepository {
  constructor(private readonly prisma: PrismaService) {}

  read(restaurantId: string): StockCountsContext {
    return new StockCountsContext(this.prisma, restaurantId);
  }

  /**
   * Count writes take the restaurant's inventory lock: submit snapshots stock and apply moves it,
   * so a line saved at the same moment can never slip in after the snapshot.
   */
  withWrite<T>(
    restaurantId: string,
    fn: (context: StockCountsContext, tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    return this.prisma.$transaction(
      async (tx) => {
        await lockRestaurantInventory(tx, restaurantId);
        return fn(new StockCountsContext(tx, restaurantId), tx);
      },
      { timeout: INVENTORY_WRITE_TIMEOUT_MS },
    );
  }
}

export class StockCountsContext {
  constructor(
    private readonly db: Prisma.TransactionClient,
    private readonly restaurantId: string,
  ) {}

  restaurant(): Promise<{ timezone: string; stockCountBlindDefault: boolean }> {
    return this.db.restaurant.findUniqueOrThrow({
      where: { id: this.restaurantId },
      select: { timezone: true, stockCountBlindDefault: true },
    });
  }

  list(query: {
    page: number;
    pageSize: number;
    status?: StockCountStatus;
  }): Promise<[StockCountRecord[], number]> {
    const where = {
      restaurantId: this.restaurantId,
      ...(query.status && { status: query.status }),
    };
    return Promise.all([
      this.db.stockCount.findMany({
        where,
        include: countInclude,
        orderBy: { number: 'desc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.db.stockCount.count({ where }),
    ]);
  }

  count(id: string): Promise<StockCountRecord | null> {
    return this.db.stockCount.findFirst({
      where: { id, restaurantId: this.restaurantId },
      include: countInclude,
    });
  }

  draft(): Promise<{ id: string; number: number } | null> {
    return this.db.stockCount.findFirst({
      where: { restaurantId: this.restaurantId, status: 'DRAFT' },
      select: { id: true, number: true },
    });
  }

  async nextNumber(): Promise<number> {
    const last = await this.db.stockCount.aggregate({
      where: { restaurantId: this.restaurantId },
      _max: { number: true },
    });
    return (last._max.number ?? 0) + 1;
  }

  create(data: {
    number: number;
    blind: boolean;
    stockItemIds: string[];
    note: string;
    startedByUserId: string;
  }): Promise<StockCountRecord> {
    return this.db.stockCount.create({
      data: { ...data, restaurantId: this.restaurantId },
      include: countInclude,
    });
  }

  /** Moves a count on only from `from`, so a stale write can't reopen or re-apply it. */
  async transition(
    id: string,
    from: StockCountStatus,
    data: Prisma.StockCountUncheckedUpdateManyInput,
    extra: Prisma.StockCountWhereInput = {},
  ): Promise<boolean> {
    const { count } = await this.db.stockCount.updateMany({
      where: { id, restaurantId: this.restaurantId, status: from, ...extra },
      data,
    });
    return count === 1;
  }

  /** Countable ingredients, optionally only some (a spot count). */
  countableItems(ids?: readonly string[]): Promise<SheetItemRecord[]> {
    return this.db.stockItem.findMany({
      where: {
        restaurantId: this.restaurantId,
        ...countable,
        ...(ids && { id: { in: [...ids] } }),
      },
      select: sheetItemSelect,
      orderBy: { name: 'asc' },
    });
  }

  /** Ingredients that already have a line, whatever their state now (archived ones included). */
  itemsByIds(ids: readonly string[]): Promise<SheetItemRecord[]> {
    return this.db.stockItem.findMany({
      where: { restaurantId: this.restaurantId, id: { in: [...ids] } },
      select: sheetItemSelect,
      orderBy: { name: 'asc' },
    });
  }

  lines(countId: string): Promise<StockCountLineRecord[]> {
    return this.db.stockCountLine.findMany({ where: { countId }, include: lineInclude });
  }

  upsertLine(
    countId: string,
    stockItemId: string,
    data: {
      countedQuantity: Prisma.Decimal;
      enteredQuantity: Prisma.Decimal;
      enteredUnit: 'G' | 'KG' | 'ML' | 'L' | 'UNIT';
      countedByUserId: string;
      countedAt: Date;
    },
  ): Promise<StockCountLineRecord> {
    // A hand count replaces an assumed line, so it is COUNTED either way.
    return this.db.stockCountLine.upsert({
      where: { countId_stockItemId: { countId, stockItemId } },
      create: { ...data, source: 'COUNTED', countId, stockItemId },
      update: { ...data, source: 'COUNTED' },
      include: lineInclude,
    });
  }

  /** Of these ingredients, the ones already counted in an earlier submitted count. */
  async previouslyCounted(countId: string, stockItemIds: readonly string[]): Promise<Set<string>> {
    if (!stockItemIds.length) return new Set();
    const rows = await this.db.stockCountLine.findMany({
      where: {
        stockItemId: { in: [...stockItemIds] },
        countId: { not: countId },
        count: { restaurantId: this.restaurantId, status: 'SUBMITTED' },
      },
      select: { stockItemId: true },
      distinct: ['stockItemId'],
    });
    return new Set(rows.map((row) => row.stockItemId));
  }

  /** Assumed lines; an ingredient that already has a line keeps it. Returns how many were added. */
  async insertAssumedLines(
    countId: string,
    rows: readonly {
      stockItemId: string;
      quantity: Prisma.Decimal;
      unit: 'G' | 'ML' | 'UNIT';
    }[],
    countedByUserId: string,
    countedAt: Date,
  ): Promise<number> {
    const { count } = await this.db.stockCountLine.createMany({
      data: rows.map((row) => ({
        countId,
        stockItemId: row.stockItemId,
        countedQuantity: row.quantity,
        enteredQuantity: row.quantity,
        enteredUnit: row.unit,
        countedByUserId,
        countedAt,
        source: 'ASSUMED' as const,
      })),
      skipDuplicates: true,
    });
    return count;
  }

  async deleteLine(countId: string, stockItemId: string): Promise<boolean> {
    const { count } = await this.db.stockCountLine.deleteMany({ where: { countId, stockItemId } });
    return count === 1;
  }

  /**
   * The system quantity of each line's ingredient at the moment it was counted: today's balance
   * minus every movement since (movements are signed). Sales between counting and submitting
   * then never show up as a gap.
   */
  movementsSinceCounted(countId: string): Promise<{ lineId: string; since: Prisma.Decimal }[]> {
    return this.db.$queryRaw<{ lineId: string; since: Prisma.Decimal }[]>`
      SELECT l."id" AS "lineId", COALESCE(SUM(m."quantity"), 0)::numeric(14, 3) AS "since"
      FROM "stock_count_lines" l
      LEFT JOIN "stock_movements" m
        ON m."stock_item_id" = l."stock_item_id"
       AND m."restaurant_id" = ${this.restaurantId}::uuid
       AND m."created_at" > l."counted_at"
      WHERE l."count_id" = ${countId}::uuid
      GROUP BY l."id"`;
  }

  setSystemQuantity(lineId: string, systemQuantity: Prisma.Decimal): Promise<unknown> {
    return this.db.stockCountLine.update({ where: { id: lineId }, data: { systemQuantity } });
  }
}
