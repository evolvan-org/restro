import {
  type LossAnalysisSummary,
  type LossCaseActionsState,
  type LossCaseEvent,
  type LossCaseSummary,
  type LossCriticalCaseSummary,
  type LossVarianceRow,
  stockCountLabel,
} from '@rms/api-contract';
import type { Prisma } from '@rms/db';

import type {
  AnalysisRecord,
  CaseEventRecord,
  CaseRecord,
  VarianceRecord,
} from './loss-read.repository';

const fixed = (value: Prisma.Decimal | null): string | null => value?.toFixed() ?? null;
const asObject = (value: Prisma.JsonValue): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value : {};

export function toLossAnalysisSummary(row: AnalysisRecord): LossAnalysisSummary {
  const stats = asObject(row.sourceStats);
  return {
    id: row.id,
    countId: row.countId,
    countLabel: stockCountLabel(row.count.number),
    status: row.status,
    computedAt: row.computedAt.toISOString(),
    analysedAt: row.analysedAt?.toISOString() ?? null,
    countedItems: row.countedItems,
    activeItems: row.activeItems,
    totalLoss: row.totalLoss.toFixed(2),
    statuses: asObject(
      (stats.statuses ?? {}) as Prisma.JsonValue,
    ) as LossAnalysisSummary['statuses'],
  };
}

export function toLossVarianceRow(row: VarianceRecord): LossVarianceRow {
  return {
    id: row.id,
    stockItemId: row.stockItemId,
    name: row.stockItem.name,
    baseUnit: row.stockItem.baseUnit ?? 'UNIT',
    status: row.status,
    windowStart: row.windowStart?.toISOString() ?? null,
    windowEnd: row.windowEnd.toISOString(),
    opening: fixed(row.opening),
    received: row.received.toFixed(),
    waste: row.waste.toFixed(),
    closing: row.closing.toFixed(),
    actual: fixed(row.actual),
    theoretical: row.theoretical.toFixed(),
    voidedCooked: row.voidedCooked.toFixed(),
    variance: fixed(row.variance),
    variancePct: fixed(row.variancePct),
    tolerancePct: row.tolerancePct.toFixed(),
    unitCost: fixed(row.unitCost),
    lossAmount: row.lossAmount?.toFixed(2) ?? null,
    caseId: row.case?.id ?? null,
    caseNumber: row.case?.number ?? null,
  };
}

/** The narrative's headline, only once it is READY. */
export function caseHeadline(
  row: Pick<CaseRecord, 'narrativeStatus' | 'narrative'>,
): string | null {
  if (row.narrativeStatus !== 'READY') return null;
  const headline = asObject(row.narrative).headline;
  return typeof headline === 'string' ? headline : null;
}

export function toLossCriticalCaseSummary(row: CaseRecord): LossCriticalCaseSummary {
  return {
    id: row.id,
    number: row.number,
    stockItemName: row.stockItem.name,
    status: row.status,
    lossAmount: row.variance.lossAmount?.toFixed(2) ?? null,
    narrativeStatus: row.narrativeStatus,
    headline: caseHeadline(row),
  };
}

export function toLossCaseSummary(row: CaseRecord): LossCaseSummary {
  return {
    id: row.id,
    number: row.number,
    status: row.status,
    confidence: row.confidence,
    stockItem: {
      id: row.stockItem.id,
      name: row.stockItem.name,
      baseUnit: row.stockItem.baseUnit ?? 'UNIT',
    },
    analysisId: row.analysisId,
    countLabel: stockCountLabel(row.analysis.count.number),
    gapQuantity: fixed(row.variance.variance),
    gapPct: fixed(row.variance.variancePct),
    lossAmount: row.variance.lossAmount?.toFixed(2) ?? null,
    narrativeStatus: row.narrativeStatus,
    headline: caseHeadline(row),
    assignee: row.assignee,
    previousCaseId: row.previousCaseId,
    createdAt: row.createdAt.toISOString(),
  };
}

export function toLossCaseActions(value: Prisma.JsonValue): LossCaseActionsState {
  return asObject(value) as LossCaseActionsState;
}

export function toLossCaseEvent(row: CaseEventRecord): LossCaseEvent {
  return {
    id: row.id,
    kind: row.kind,
    actor: row.actor,
    note: row.note,
    data: asObject(row.data),
    createdAt: row.createdAt.toISOString(),
  };
}
