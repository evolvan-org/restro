import { Injectable } from '@nestjs/common';
import { type LossVarianceStatus, Prisma } from '@rms/db';

import { PrismaService } from '../common/database/prisma.service';
import type { VarianceResult, VarianceSale } from './engine/variance';

/** A counted line with what the engine needs about its ingredient and its previous count. */
export type AnalysisLine = {
  id: string;
  stockItemId: string;
  countedQuantity: Prisma.Decimal;
  countedAt: Date;
  averageUnitCost: Prisma.Decimal | null;
  lossTolerancePct: Prisma.Decimal | null;
  previous: { lineId: string; countedQuantity: Prisma.Decimal; countedAt: Date } | null;
};

export type WindowTotals = { received: Prisma.Decimal; waste: Prisma.Decimal };

/**
 * Each line's window: from the latest earlier line for the same ingredient on another submitted
 * count (exclusive) to this line's own counted_at (inclusive). Lines without one have no row.
 */
function windows(restaurantId: string, countId: string): Prisma.Sql {
  return Prisma.sql`
    SELECT l."id" AS line_id, l."stock_item_id", l."counted_at" AS window_end,
           p."id" AS previous_line_id, p."counted_quantity" AS previous_quantity,
           p."counted_at" AS window_start
    FROM "stock_count_lines" l
    JOIN LATERAL (
      SELECT pl."id", pl."counted_quantity", pl."counted_at"
      FROM "stock_count_lines" pl
      JOIN "stock_counts" pc ON pc."id" = pl."count_id"
      WHERE pl."stock_item_id" = l."stock_item_id"
        AND pc."restaurant_id" = ${restaurantId}::uuid
        AND pc."status" = 'SUBMITTED'
        AND pl."count_id" <> l."count_id"
        AND pl."counted_at" < l."counted_at"
      ORDER BY pl."counted_at" DESC, pl."id" DESC
      LIMIT 1
    ) p ON true
    WHERE l."count_id" = ${countId}::uuid`;
}

export type PendingWasteEntry = {
  id: string;
  itemName: string;
  reasonName: string;
  localDay: string;
};

/**
 * Waste still waiting for a manager's review (NEEDS_REVIEW) inside a count's windows. Analyse is
 * blocked until these are acknowledged or disputed.
 */
export function pendingWasteEntries(
  db: Prisma.TransactionClient,
  restaurantId: string,
  countId: string,
): Promise<PendingWasteEntry[]> {
  return db.$queryRaw<PendingWasteEntry[]>`
    WITH w AS (${windows(restaurantId, countId)})
    SELECT DISTINCT we."id", we."item_name" AS "itemName", we."reason_name" AS "reasonName",
           we."local_day"::text AS "localDay"
    FROM w
    JOIN "stock_movements" m
      ON m."restaurant_id" = ${restaurantId}::uuid
     AND m."stock_item_id" = w."stock_item_id"
     AND m."kind" = 'WASTE'
     AND m."created_at" > w.window_start
     AND m."created_at" <= w.window_end
    JOIN "waste_entries" we ON we."id" = m."waste_entry_id" AND we."status" = 'NEEDS_REVIEW'
    ORDER BY "localDay", "itemName"`;
}

@Injectable()
export class LossAnalysisRepository {
  constructor(private readonly prisma: PrismaService) {}

  transaction<T>(work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(work);
  }

  context(db: Prisma.TransactionClient, restaurantId: string): LossAnalysisContext {
    return new LossAnalysisContext(db, restaurantId);
  }
}

export class LossAnalysisContext {
  constructor(
    private readonly db: Prisma.TransactionClient,
    private readonly restaurantId: string,
  ) {}

  thresholds(): Promise<{
    lossTolerancePct: Prisma.Decimal;
    lossCriticalPct: Prisma.Decimal;
    lossCriticalMinAmount: Prisma.Decimal;
  }> {
    return this.db.restaurant.findUniqueOrThrow({
      where: { id: this.restaurantId },
      select: { lossTolerancePct: true, lossCriticalPct: true, lossCriticalMinAmount: true },
    });
  }

  /** Ingredients that could have been counted (coverage). */
  activeItems(): Promise<number> {
    return this.db.stockItem.count({
      where: {
        restaurantId: this.restaurantId,
        isActive: true,
        baseUnit: { not: null },
        openedAt: { not: null },
      },
    });
  }

  async lines(countId: string): Promise<AnalysisLine[]> {
    const [lines, previous] = await Promise.all([
      this.db.stockCountLine.findMany({
        where: { countId, count: { restaurantId: this.restaurantId } },
        select: {
          id: true,
          stockItemId: true,
          countedQuantity: true,
          countedAt: true,
          stockItem: { select: { averageUnitCost: true, lossTolerancePct: true } },
        },
        orderBy: { stockItemId: 'asc' },
      }),
      this.db.$queryRaw<
        {
          line_id: string;
          previous_line_id: string;
          previous_quantity: Prisma.Decimal;
          window_start: Date;
        }[]
      >(windows(this.restaurantId, countId)),
    ]);
    const byLine = new Map(previous.map((row) => [row.line_id, row]));
    return lines.map((line) => {
      const prior = byLine.get(line.id);
      return {
        id: line.id,
        stockItemId: line.stockItemId,
        countedQuantity: line.countedQuantity,
        countedAt: line.countedAt,
        averageUnitCost: line.stockItem.averageUnitCost,
        lossTolerancePct: line.stockItem.lossTolerancePct,
        previous: prior
          ? {
              lineId: prior.previous_line_id,
              countedQuantity: new Prisma.Decimal(prior.previous_quantity),
              countedAt: prior.window_start,
            }
          : null,
      };
    });
  }

  /**
   * Receipts in and waste out (both positive) in each line's window. Waste logged as DISPUTED is
   * left out: the manager has rejected it, so it does not explain the gap (it stays in the log).
   */
  async windowTotals(countId: string): Promise<Map<string, WindowTotals>> {
    const rows = await this.db.$queryRaw<
      { line_id: string; received: Prisma.Decimal; waste: Prisma.Decimal }[]
    >`
      WITH w AS (${windows(this.restaurantId, countId)})
      SELECT w.line_id,
             COALESCE(SUM(m."quantity") FILTER (WHERE m."kind" = 'RECEIPT'), 0)::numeric(14, 3) AS received,
             COALESCE(-SUM(m."quantity") FILTER (
               WHERE m."kind" = 'WASTE' AND (we."status" IS NULL OR we."status" <> 'DISPUTED')
             ), 0)::numeric(14, 3) AS waste
      FROM w
      LEFT JOIN "stock_movements" m
        ON m."restaurant_id" = ${this.restaurantId}::uuid
       AND m."stock_item_id" = w."stock_item_id"
       AND m."kind" IN ('RECEIPT', 'WASTE')
       AND m."created_at" > w.window_start
       AND m."created_at" <= w.window_end
      LEFT JOIN "waste_entries" we ON we."id" = m."waste_entry_id"
      GROUP BY w.line_id`;
    return new Map(
      rows.map((row) => [
        row.line_id,
        { received: new Prisma.Decimal(row.received), waste: new Prisma.Decimal(row.waste) },
      ]),
    );
  }

  /** SALE deductions in each line's window, one per KOT line, with the dish and its voids. */
  async windowSales(countId: string): Promise<Map<string, VarianceSale[]>> {
    const rows = await this.db.$queryRaw<
      { line_id: string; kot_item_id: string | null; quantity: Prisma.Decimal }[]
    >`
      WITH w AS (${windows(this.restaurantId, countId)})
      SELECT w.line_id, m."kot_item_id", (-SUM(m."quantity"))::numeric(14, 3) AS quantity
      FROM w
      JOIN "stock_movements" m
        ON m."restaurant_id" = ${this.restaurantId}::uuid
       AND m."stock_item_id" = w."stock_item_id"
       AND m."kind" = 'SALE'
       AND m."created_at" > w.window_start
       AND m."created_at" <= w.window_end
      GROUP BY w.line_id, m."kot_item_id"`;
    const kotItemIds = [...new Set(rows.flatMap((row) => row.kot_item_id ?? []))];
    const kotItems = kotItemIds.length
      ? await this.db.kotItem.findMany({
          where: { id: { in: kotItemIds } },
          select: {
            id: true,
            quantity: true,
            nameSnapshot: true,
            componentMenuItem: { select: { id: true, name: true } },
            orderItem: {
              select: {
                menuItemId: true,
                nameSnapshot: true,
                variantName: true,
                menuItem: { select: { name: true } },
              },
            },
            voids: {
              select: {
                quantity: true,
                kotStatusAtVoid: true,
                resolutionStatus: true,
                chargedToGuest: true,
                servedToKotItemId: true,
              },
              orderBy: { voidedAt: 'asc' },
            },
          },
        })
      : [];
    const byId = new Map(kotItems.map((item) => [item.id, item]));

    const sales = new Map<string, VarianceSale[]>();
    for (const row of rows) {
      const item = row.kot_item_id ? byId.get(row.kot_item_id) : undefined;
      const component = item?.componentMenuItem;
      const sale: VarianceSale = item
        ? {
            kotItemId: item.id,
            menuItemId: component?.id ?? item.orderItem.menuItemId,
            dishName:
              component?.name ?? item.orderItem.nameSnapshot ?? item.orderItem.menuItem.name,
            variantName: component ? null : item.orderItem.variantName,
            kotQuantity: item.quantity,
            quantity: new Prisma.Decimal(row.quantity),
            voids: item.voids,
          }
        : {
            kotItemId: null,
            menuItemId: null,
            dishName: 'Removed ticket line',
            variantName: null,
            kotQuantity: 1,
            quantity: new Prisma.Decimal(row.quantity),
            voids: [],
          };
      sales.set(row.line_id, [...(sales.get(row.line_id) ?? []), sale]);
    }
    return sales;
  }

  /** Re-running a count replaces its analysis (one per count). */
  async replaceAnalysis(
    countId: string,
    data: {
      countedItems: number;
      activeItems: number;
      totalLoss: Prisma.Decimal;
      computedAt: Date;
      sourceStats: Prisma.InputJsonObject;
    },
    variances: (VarianceResult & { lineId: string; stockItemId: string })[],
  ): Promise<{ id: string }> {
    await this.db.lossAnalysis.deleteMany({ where: { countId, restaurantId: this.restaurantId } });
    const analysis = await this.db.lossAnalysis.create({
      data: { ...data, countId, restaurantId: this.restaurantId },
      select: { id: true },
    });
    if (variances.length) {
      await this.db.lossVariance.createMany({
        data: variances.map((v) => ({
          restaurantId: this.restaurantId,
          analysisId: analysis.id,
          stockItemId: v.stockItemId,
          lineId: v.lineId,
          previousLineId: v.previousLineId,
          windowStart: v.windowStart,
          windowEnd: v.windowEnd,
          opening: v.opening,
          received: v.received,
          waste: v.waste,
          closing: v.closing,
          actual: v.actual,
          theoretical: v.theoretical,
          voidedCooked: v.voidedCooked,
          variance: v.variance,
          variancePct: v.variancePct,
          tolerancePct: v.tolerancePct,
          unitCost: v.unitCost,
          lossAmount: v.lossAmount,
          status: v.status satisfies LossVarianceStatus,
          voidOutcomes: v.voidOutcomes,
          dishBreakdown: v.dishBreakdown,
        })),
      });
    }
    return analysis;
  }
}
