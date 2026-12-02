import { Injectable } from '@nestjs/common';
import type { LossVarianceStatus, Prisma } from '@rms/db';

import { ZERO } from '../stock/stock-ledger';
import { computeVariance, totalLoss } from './engine/variance';
import { LossAnalysisRepository } from './loss-analysis.repository';

export type CountAnalysis = {
  id: string;
  totalLoss: Prisma.Decimal;
  statuses: Partial<Record<LossVarianceStatus, number>>;
  /** Ingredients that need a case (step 12 queues one job each). */
  critical: { lineId: string; stockItemId: string }[];
};

/**
 * Runs the variance engine over a submitted count and stores `loss_analyses` / `loss_variances`
 * (REST-94 plan §4.1). Called inside the submit transaction, after the system quantities are
 * snapshotted, so a count and its analysis are saved together.
 */
@Injectable()
export class LossAnalysisService {
  constructor(private readonly repository: LossAnalysisRepository) {}

  async analyseCount(
    tx: Prisma.TransactionClient,
    restaurantId: string,
    countId: string,
    now = new Date(),
  ): Promise<CountAnalysis> {
    const data = this.repository.context(tx, restaurantId);
    const [thresholds, activeItems, lines, totals, sales] = await Promise.all([
      data.thresholds(),
      data.activeItems(),
      data.lines(countId),
      data.windowTotals(countId),
      data.windowSales(countId),
    ]);

    const variances = lines.map((line) => {
      const window = totals.get(line.id);
      return {
        lineId: line.id,
        stockItemId: line.stockItemId,
        ...computeVariance({
          closing: line.countedQuantity,
          countedAt: line.countedAt,
          previous: line.previous,
          received: window?.received ?? ZERO,
          waste: window?.waste ?? ZERO,
          sales: sales.get(line.id) ?? [],
          unitCost: line.averageUnitCost,
          tolerancePct: line.lossTolerancePct ?? thresholds.lossTolerancePct,
          criticalPct: thresholds.lossCriticalPct,
          criticalMinAmount: thresholds.lossCriticalMinAmount,
        }),
      };
    });

    const loss = totalLoss(variances);
    const statuses: Partial<Record<LossVarianceStatus, number>> = {};
    for (const variance of variances) {
      statuses[variance.status] = (statuses[variance.status] ?? 0) + 1;
    }
    const saleRows = [...sales.values()].flat();
    const analysis = await data.replaceAnalysis(
      countId,
      {
        countedItems: lines.length,
        activeItems,
        totalLoss: loss,
        computedAt: now,
        sourceStats: {
          windows: lines.filter((line) => line.previous).length,
          kotLines: new Set(saleRows.map((sale) => sale.kotItemId)).size,
          voids: saleRows.reduce((sum, sale) => sum + sale.voids.length, 0),
          statuses,
        },
      },
      variances,
    );
    return {
      id: analysis.id,
      totalLoss: loss,
      statuses,
      critical: variances
        .filter((variance) => variance.status === 'CRITICAL')
        .map(({ lineId, stockItemId }) => ({ lineId, stockItemId })),
    };
  }
}
