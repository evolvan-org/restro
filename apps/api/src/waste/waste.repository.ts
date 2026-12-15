import { Injectable } from '@nestjs/common';
import type { WasteEntryListQuery } from '@rms/api-contract';
import { Prisma } from '@rms/db';

import {
  INVENTORY_WRITE_TIMEOUT_MS,
  lockRestaurantInventory,
} from '../common/database/inventory-lock';
import { PrismaService } from '../common/database/prisma.service';
import { InventoryWriteContext } from '../stock/inventory.repository';
import { type SaleShare, saleShares } from '../stock/sale-reversal';

const person = { select: { id: true, name: true } } as const;

export const wasteEntryInclude = {
  loggedBy: person,
  reviewedBy: person,
  lines: {
    include: { stockItem: { select: { id: true, name: true, baseUnit: true } } },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  },
} satisfies Prisma.WasteEntryInclude;

export type WasteEntryRecord = Prisma.WasteEntryGetPayload<{ include: typeof wasteEntryInclude }>;

export const dishSelect = {
  id: true,
  name: true,
  itemType: true,
  isActive: true,
  recipeRequired: true,
  variants: {
    where: { isActive: true },
    select: { id: true, name: true, portionFactor: true },
    orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
  },
  recipeItems: {
    where: { isActive: true },
    select: {
      quantity: true,
      unit: true,
      // REST-151: set on a portion's own recipe line; null on the base recipe.
      variantId: true,
      stockItem: {
        select: { id: true, name: true, baseUnit: true, averageUnitCost: true, isActive: true },
      },
    },
    orderBy: { createdAt: 'asc' },
  },
} satisfies Prisma.MenuItemSelect;

export type DishRecord = Prisma.MenuItemGetPayload<{ select: typeof dishSelect }>;

/** The restaurant's local day and its policy, read in the database clock. */
export type DayContext = {
  /** YYYY-MM-DD in the restaurant's timezone. */
  day: string;
  dayStart: Date;
  dayEnd: Date;
  timezone: string;
  thresholdPct: Prisma.Decimal;
  singleEntryLimit: Prisma.Decimal;
};

/** Bound to one write transaction that already holds the restaurant's inventory lock. */
export class WasteWriteContext {
  readonly inventory: InventoryWriteContext;

  constructor(
    readonly tx: Prisma.TransactionClient,
    private readonly restaurantId: string,
  ) {
    this.inventory = new InventoryWriteContext(tx, restaurantId);
  }

  reason(id: string) {
    return this.tx.wasteReason.findFirst({ where: { id, restaurantId: this.restaurantId } });
  }

  /** A void being logged as waste; locked when writing so two phones can't both resolve it. */
  async voidForWaste(id: string, lock: boolean) {
    if (lock) {
      await this.tx
        .$queryRaw`SELECT id FROM kot_item_voids WHERE id = ${id}::uuid AND restaurant_id = ${this.restaurantId}::uuid FOR UPDATE`;
    }
    return this.tx.kotItemVoid.findFirst({
      where: { id, restaurantId: this.restaurantId },
      select: {
        id: true,
        resolutionStatus: true,
        quantity: true,
        kotItemId: true,
        kotItem: {
          select: {
            quantity: true,
            nameSnapshot: true,
            componentMenuItemId: true,
            kot: { select: { kotNumber: true, destination: true } },
          },
        },
        orderItem: {
          select: {
            menuItemId: true,
            variantId: true,
            variantName: true,
            nameSnapshot: true,
            menuItem: { select: { name: true } },
          },
        },
      },
    });
  }

  voidShares(kotItemId: string, voided: number, lineQuantity: number): Promise<SaleShare[]> {
    return saleShares(this.tx, this.restaurantId, kotItemId, voided, lineQuantity);
  }

  /** First to confirm wins: false when a teammate resolved the void meanwhile. */
  async markVoidWasted(id: string, wasteEntryId: string, userId: string): Promise<boolean> {
    const { count } = await this.tx.kotItemVoid.updateMany({
      where: { id, restaurantId: this.restaurantId, resolutionStatus: 'PENDING_RESOLUTION' },
      data: {
        resolutionStatus: 'LOGGED_AS_WASTE',
        wasteEntryId,
        resolvedByUserId: userId,
        resolvedAt: new Date(),
      },
    });
    return count > 0;
  }

  dish(id: string): Promise<DishRecord | null> {
    return this.tx.menuItem.findFirst({
      where: { id, restaurantId: this.restaurantId },
      select: dishSelect,
    });
  }

  stockItem(id: string) {
    return this.inventory.item(id);
  }

  batch(id: string) {
    return this.inventory.batch(id);
  }

  onHandBatches(stockItemId: string) {
    return this.inventory.onHandBatches(stockItemId);
  }

  latestBatchCost(stockItemId: string) {
    return this.inventory.latestBatchCost(stockItemId);
  }

  /** The type of the dishes an ingredient goes into, to tell Kitchen from Bar waste. */
  async ingredientDishTypes(stockItemId: string): Promise<('FOOD' | 'BAR')[]> {
    const rows = await this.tx.menuItem.findMany({
      where: {
        restaurantId: this.restaurantId,
        isActive: true,
        recipeItems: { some: { stockItemId } },
      },
      select: { itemType: true },
      distinct: ['itemType'],
    });
    return rows.map((row) => row.itemType);
  }

  async dayContext(): Promise<DayContext> {
    return readDayContext(this.tx, this.restaurantId);
  }

  /** Cost of today's sales deductions, net of voided dishes given back or moved to waste. */
  async foodCost(day: DayContext): Promise<Prisma.Decimal> {
    const [row] = await this.tx.$queryRaw<{ total: Prisma.Decimal | null }[]>`
      SELECT SUM(-quantity * COALESCE(unit_cost, 0)) AS total
      FROM stock_movements
      WHERE restaurant_id = ${this.restaurantId}::uuid AND kind IN ('SALE', 'SALE_REVERSAL')
        AND created_at >= ${day.dayStart} AND created_at < ${day.dayEnd}`;
    return new Prisma.Decimal(row?.total ?? 0);
  }

  async countedOn(day: DayContext): Promise<Prisma.Decimal> {
    const result = await this.tx.wasteEntry.aggregate({
      where: { restaurantId: this.restaurantId, localDay: new Date(`${day.day}T00:00:00Z`) },
      _sum: { countedCost: true },
    });
    return new Prisma.Decimal(result._sum.countedCost ?? 0);
  }

  /** Today's prep-waste allowance per ingredient, earned by sales (reversals give theirs back). */
  async allowances(day: DayContext, stockItemIds: string[]): Promise<Map<string, Prisma.Decimal>> {
    const rows = await this.tx.stockMovement.groupBy({
      by: ['stockItemId'],
      where: {
        restaurantId: this.restaurantId,
        kind: { in: ['SALE', 'SALE_REVERSAL'] },
        stockItemId: { in: stockItemIds },
        createdAt: { gte: day.dayStart, lt: day.dayEnd },
      },
      _sum: { bufferQuantity: true },
    });
    return new Map(
      rows.map((row) => [row.stockItemId, new Prisma.Decimal(row._sum?.bufferQuantity ?? 0)]),
    );
  }

  /** Allowance already used today per ingredient. */
  async coveredToday(
    day: DayContext,
    stockItemIds: string[],
  ): Promise<Map<string, Prisma.Decimal>> {
    const rows = await this.tx.wasteEntryLine.groupBy({
      by: ['stockItemId'],
      where: {
        stockItemId: { in: stockItemIds },
        entry: {
          restaurantId: this.restaurantId,
          localDay: new Date(`${day.day}T00:00:00Z`),
        },
      },
      _sum: { coveredQuantity: true },
    });
    return new Map(
      rows.map((row) => [row.stockItemId, new Prisma.Decimal(row._sum.coveredQuantity ?? 0)]),
    );
  }

  createEntry(data: Omit<Prisma.WasteEntryUncheckedCreateInput, 'restaurantId'>) {
    return this.tx.wasteEntry.create({ data: { ...data, restaurantId: this.restaurantId } });
  }

  createLine(data: Prisma.WasteEntryLineUncheckedCreateInput) {
    return this.tx.wasteEntryLine.create({ data });
  }

  updateEntry(id: string, data: Prisma.WasteEntryUncheckedUpdateInput) {
    return this.tx.wasteEntry.update({ where: { id, restaurantId: this.restaurantId }, data });
  }

  entry(id: string): Promise<WasteEntryRecord | null> {
    return this.tx.wasteEntry.findFirst({
      where: { id, restaurantId: this.restaurantId },
      include: wasteEntryInclude,
    });
  }
}

async function readDayContext(
  client: Prisma.TransactionClient | PrismaService,
  restaurantId: string,
): Promise<DayContext> {
  const [row] = await client.$queryRaw<
    {
      day: string;
      dayStart: Date;
      dayEnd: Date;
      timezone: string;
      thresholdPct: Prisma.Decimal;
      singleEntryLimit: Prisma.Decimal;
    }[]
  >`
    SELECT
      to_char(CURRENT_TIMESTAMP AT TIME ZONE r.timezone, 'YYYY-MM-DD') AS "day",
      date_trunc('day', CURRENT_TIMESTAMP AT TIME ZONE r.timezone) AT TIME ZONE r.timezone AS "dayStart",
      (date_trunc('day', CURRENT_TIMESTAMP AT TIME ZONE r.timezone) + INTERVAL '1 day')
        AT TIME ZONE r.timezone AS "dayEnd",
      r.timezone AS "timezone",
      r.waste_daily_threshold_pct AS "thresholdPct",
      r.waste_single_entry_limit AS "singleEntryLimit"
    FROM restaurants r
    WHERE r.id = ${restaurantId}::uuid`;
  if (!row) throw new Error('Restaurant not found');
  return row;
}

@Injectable()
export class WasteRepository {
  constructor(private readonly prisma: PrismaService) {}

  withWrite<T>(restaurantId: string, fn: (context: WasteWriteContext) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(
      async (tx) => {
        await lockRestaurantInventory(tx, restaurantId);
        return fn(new WasteWriteContext(tx, restaurantId));
      },
      { timeout: INVENTORY_WRITE_TIMEOUT_MS },
    );
  }

  /** Read-only work on a consistent snapshot (estimate, overview). */
  withRead<T>(restaurantId: string, fn: (context: WasteWriteContext) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(async (tx) => fn(new WasteWriteContext(tx, restaurantId)), {
      isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
    });
  }

  dayContext(restaurantId: string): Promise<DayContext> {
    return readDayContext(this.prisma, restaurantId);
  }

  // ---- Policy and reasons ------------------------------------------------

  policy(restaurantId: string) {
    return this.prisma.restaurant.findUniqueOrThrow({
      where: { id: restaurantId },
      select: { wasteDailyThresholdPct: true, wasteSingleEntryLimit: true },
    });
  }

  updatePolicy(restaurantId: string, thresholdPct: string, singleEntryLimit: string) {
    return this.prisma.restaurant.update({
      where: { id: restaurantId },
      data: { wasteDailyThresholdPct: thresholdPct, wasteSingleEntryLimit: singleEntryLimit },
      select: { wasteDailyThresholdPct: true, wasteSingleEntryLimit: true },
    });
  }

  reasons(restaurantId: string, activeOnly: boolean) {
    return this.prisma.wasteReason.findMany({
      where: { restaurantId, ...(activeOnly && { isActive: true }) },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }, { id: 'asc' }],
    });
  }

  reason(restaurantId: string, id: string) {
    return this.prisma.wasteReason.findFirst({ where: { id, restaurantId } });
  }

  reasonByName(restaurantId: string, name: string) {
    return this.prisma.wasteReason.findFirst({
      where: { restaurantId, name: { equals: name, mode: 'insensitive' } },
      select: { id: true },
    });
  }

  async createReason(restaurantId: string, data: { name: string; coveredByBuffer: boolean }) {
    const last = await this.prisma.wasteReason.aggregate({
      where: { restaurantId },
      _max: { sortOrder: true },
    });
    return this.prisma.wasteReason.create({
      data: { ...data, restaurantId, sortOrder: (last._max.sortOrder ?? -1) + 1 },
    });
  }

  updateReason(
    restaurantId: string,
    id: string,
    data: { name?: string; coveredByBuffer?: boolean; isActive?: boolean },
  ) {
    return this.prisma.wasteReason.update({ where: { id, restaurantId }, data });
  }

  activeReasonCount(restaurantId: string) {
    return this.prisma.wasteReason.count({ where: { restaurantId, isActive: true } });
  }

  // ---- Picking items -------------------------------------------------------

  dishes(restaurantId: string) {
    return this.prisma.menuItem.findMany({
      where: { restaurantId, isActive: true },
      select: dishSelect,
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    });
  }

  ingredients(restaurantId: string) {
    return this.prisma.stockItem.findMany({
      where: { restaurantId, isActive: true, baseUnit: { not: null } },
      select: {
        id: true,
        name: true,
        baseUnit: true,
        unitVolumeMl: true,
        averageUnitCost: true,
        currentStock: true,
      },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    });
  }

  /** Entries per dish and per ingredient in the last 7 days ("Frequent"). */
  async recentCounts(restaurantId: string) {
    const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    const [dishes, ingredients] = await Promise.all([
      this.prisma.wasteEntry.groupBy({
        by: ['menuItemId'],
        where: { restaurantId, createdAt: { gte: since }, menuItemId: { not: null } },
        _count: { _all: true },
      }),
      this.prisma.wasteEntry.groupBy({
        by: ['stockItemId'],
        where: { restaurantId, createdAt: { gte: since }, stockItemId: { not: null } },
        _count: { _all: true },
      }),
    ]);
    return {
      dishes: new Map(dishes.map((row) => [row.menuItemId!, row._count._all])),
      ingredients: new Map(ingredients.map((row) => [row.stockItemId!, row._count._all])),
    };
  }

  // ---- Entries -------------------------------------------------------------

  entry(restaurantId: string, id: string): Promise<WasteEntryRecord | null> {
    return this.prisma.wasteEntry.findFirst({
      where: { id, restaurantId },
      include: wasteEntryInclude,
    });
  }

  /** Sets the photo of an entry that had none; false when someone added it first. */
  async setPhoto(restaurantId: string, id: string, type: string): Promise<boolean> {
    const result = await this.prisma.wasteEntry.updateMany({
      where: { id, restaurantId, photoMimeType: null },
      data: { photoMimeType: type },
    });
    return result.count === 1;
  }

  /**
   * Entries from a restaurant-local day that has ended and still without a photo, not yet in or past
   * review: moves them to NEEDS_REVIEW and returns them (REST-151).
   */
  async moveOverdueWithoutPhotoToReview(): Promise<
    {
      id: string;
      restaurantId: string;
      itemName: string;
      reasonName: string;
      loggedBy: { name: string };
    }[]
  > {
    const ids = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT w."id"::text AS "id"
      FROM "waste_entries" w
      JOIN "restaurants" r ON r."id" = w."restaurant_id"
      WHERE w."photo_mime_type" IS NULL
        AND w."status" IN ('LOGGED', 'IN_BUFFER')
        AND w."local_day" < (CURRENT_TIMESTAMP AT TIME ZONE r."timezone")::date`;
    if (!ids.length) return [];
    const list = ids.map((row) => row.id);
    await this.prisma.wasteEntry.updateMany({
      where: { id: { in: list }, photoMimeType: null, status: { in: ['LOGGED', 'IN_BUFFER'] } },
      data: { status: 'NEEDS_REVIEW' },
    });
    return this.prisma.wasteEntry.findMany({
      where: { id: { in: list }, status: 'NEEDS_REVIEW' },
      select: {
        id: true,
        restaurantId: true,
        itemName: true,
        reasonName: true,
        loggedBy: { select: { name: true } },
      },
    });
  }

  async entries(
    restaurantId: string,
    query: WasteEntryListQuery,
    loggedById: string | null,
  ): Promise<[WasteEntryRecord[], number]> {
    const where: Prisma.WasteEntryWhereInput = {
      restaurantId,
      ...(loggedById && { loggedById }),
      ...(query.photoMissing && { photoMimeType: null }),
      ...(query.status && { status: query.status }),
      ...(query.reasonId && { reasonId: query.reasonId }),
      ...(query.station && { station: query.station }),
      ...((query.from || query.to) && {
        localDay: {
          ...(query.from && { gte: new Date(`${query.from}T00:00:00Z`) }),
          ...(query.to && { lte: new Date(`${query.to}T00:00:00Z`) }),
        },
      }),
      ...(query.q && {
        OR: [
          { itemName: { contains: query.q, mode: 'insensitive' } },
          { loggedBy: { name: { contains: query.q, mode: 'insensitive' } } },
        ],
      }),
    };
    return this.prisma.$transaction(
      [
        this.prisma.wasteEntry.findMany({
          where,
          include: wasteEntryInclude,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
        }),
        this.prisma.wasteEntry.count({ where }),
      ],
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }

  /** Moves a NEEDS_REVIEW entry on; false when someone else got there first. */
  async review(
    restaurantId: string,
    id: string,
    data: Pick<
      Prisma.WasteEntryUncheckedUpdateInput,
      'status' | 'reviewedById' | 'reviewedAt' | 'disputeReason' | 'reviewNote'
    >,
    recountStockItemIds: string[],
  ): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      const { count } = await tx.wasteEntry.updateMany({
        where: { id, restaurantId, status: 'NEEDS_REVIEW' },
        data,
      });
      if (count === 0) return false;
      if (recountStockItemIds.length) {
        await tx.stockItem.updateMany({
          where: { restaurantId, id: { in: recountStockItemIds } },
          data: { recountFlaggedAt: new Date() },
        });
      }
      return true;
    });
  }

  // ---- Overview ------------------------------------------------------------

  todayEntries(restaurantId: string, day: string, station?: 'KITCHEN' | 'BAR') {
    return this.prisma.wasteEntry.findMany({
      where: {
        restaurantId,
        localDay: new Date(`${day}T00:00:00Z`),
        ...(station && { station }),
      },
      select: {
        status: true,
        station: true,
        cost: true,
        countedCost: true,
        reasonName: true,
        itemName: true,
      },
    });
  }

  /** Food cost per restaurant-local day since `from` (inclusive). */
  foodCostByDay(restaurantId: string, timezone: string, from: Date) {
    return this.prisma.$queryRaw<{ day: string; total: Prisma.Decimal }[]>`
      SELECT to_char(created_at AT TIME ZONE ${timezone}, 'YYYY-MM-DD') AS "day",
             SUM(-quantity * COALESCE(unit_cost, 0)) AS "total"
      FROM stock_movements
      WHERE restaurant_id = ${restaurantId}::uuid AND kind IN ('SALE', 'SALE_REVERSAL') AND created_at >= ${from}
      GROUP BY 1`;
  }

  countedByDay(restaurantId: string, fromDay: string, station?: 'KITCHEN' | 'BAR') {
    return this.prisma.wasteEntry.groupBy({
      by: ['localDay'],
      where: {
        restaurantId,
        localDay: { gte: new Date(`${fromDay}T00:00:00Z`) },
        ...(station && { station }),
      },
      _sum: { countedCost: true },
    });
  }

  loggerName(restaurantId: string, userId: string) {
    return this.prisma.user.findFirst({
      where: { id: userId, restaurantId },
      select: { name: true, role: { select: { name: true } } },
    });
  }
}
