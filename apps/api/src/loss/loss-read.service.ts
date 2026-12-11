import { Injectable, NotFoundException } from '@nestjs/common';
import {
  type LossAnalysisDetail,
  type LossAnalysisListQuery,
  type LossAnalysisListResponse,
  type LossCaseDetail,
  type LossCaseListQuery,
  type LossCaseListResponse,
  type LossIngredientDetail,
  type LossNarrative,
  type LossRecordRef,
  stockCountLabel,
} from '@rms/api-contract';
import type { Prisma } from '@rms/db';
import { buildPageMeta } from '@rms/shared';

import type { Actor } from '../common/auth/authenticated-request';
import { Decimal, ZERO } from '../stock/stock-ledger';
import { buildBriefing } from './engine/briefing';
import {
  type CaseFindings,
  isSuspicious,
  receiptMatch,
  shiftOf,
  windowDays,
} from './engine/detection';
import type { DishUsage, VoidOutcomes } from './engine/variance';
import {
  caseHeadline,
  toLossAnalysisSummary,
  toLossCaseActions,
  toLossCaseEvent,
  toLossCaseSummary,
  toLossCriticalCaseSummary,
  toLossVarianceRow,
} from './loss.mapper';
import { LossCasesRepository } from './loss-cases.repository';
import { LossEvidenceRepository } from './loss-evidence.repository';
import { LossReadRepository } from './loss-read.repository';

const EMPTY_OUTCOMES: VoidOutcomes = {
  unresolved: '0',
  servedElsewhere: '0',
  loggedAsWaste: '0',
  returned: '0',
};

/** Loss Detective reads (`loss:read`): analyses, the ingredient drill-down and case files. */
@Injectable()
export class LossReadService {
  constructor(
    private readonly read: LossReadRepository,
    private readonly evidence: LossEvidenceRepository,
    private readonly cases: LossCasesRepository,
  ) {}

  async analyses(actor: Actor, query: LossAnalysisListQuery): Promise<LossAnalysisListResponse> {
    const [rows, total] = await this.read.analyses(actor.restaurantId, query.page, query.pageSize);
    return {
      data: rows.map(toLossAnalysisSummary),
      meta: buildPageMeta(query.page, query.pageSize, total),
    };
  }

  async analysis(actor: Actor, id: string): Promise<LossAnalysisDetail> {
    const analysis = await this.read.analysis(actor.restaurantId, id);
    if (!analysis) throw new NotFoundException('Analysis not found');
    const [variances, trend, criticalCaseRows, pendingWaste] = await Promise.all([
      this.read.variances(analysis.id),
      this.read.trend(actor.restaurantId, analysis.computedAt),
      this.read.criticalCases(analysis.id),
      this.read.pendingWaste(actor.restaurantId, analysis.countId),
    ]);
    const count = (status: string) => variances.filter((v) => v.status === status).length;
    const criticalCases = criticalCaseRows.map(toLossCriticalCaseSummary);
    const top = criticalCaseRows[0] ?? null;
    return {
      ...toLossAnalysisSummary(analysis),
      countedBy: analysis.count.submittedBy?.name ?? null,
      pendingWaste: pendingWaste.map((entry) => ({
        id: entry.id,
        itemName: entry.itemName,
        reasonName: entry.reasonName,
        localDay: entry.localDay,
      })),
      kpis: {
        totalLoss: analysis.totalLoss.toFixed(2),
        critical: count('CRITICAL'),
        watch: count('WATCH'),
        check: count('CHECK'),
        needsCost: count('NEEDS_COST'),
        coveragePct: analysis.activeItems
          ? Math.round((analysis.countedItems / analysis.activeItems) * 1000) / 10
          : 0,
      },
      variances: variances.map(toLossVarianceRow),
      trend: [...trend].reverse().map((row) => ({
        analysisId: row.id,
        countLabel: stockCountLabel(row.count.number),
        computedAt: row.computedAt.toISOString(),
        totalLoss: row.totalLoss.toFixed(2),
      })),
      summaryStatus: analysis.summaryStatus ?? null,
      summary: analysis.summaryStatus === 'READY' ? analysis.summary : null,
      criticalCases,
      topCase: top
        ? {
            id: top.id,
            number: top.number,
            stockItemName: top.stockItem.name,
            lossAmount: top.variance.lossAmount?.toFixed(2) ?? null,
            narrativeStatus: top.narrativeStatus,
            headline: caseHeadline(top),
          }
        : null,
    };
  }

  async ingredient(
    actor: Actor,
    analysisId: string,
    stockItemId: string,
  ): Promise<LossIngredientDetail> {
    const analysis = await this.read.analysis(actor.restaurantId, analysisId);
    const variance = analysis ? await this.read.variance(analysis.id, stockItemId) : null;
    if (!analysis || !variance) throw new NotFoundException('This ingredient was not counted here');
    const evidence = await this.evidence.caseEvidence(actor.restaurantId, variance.id);

    const cells = new Map<
      string,
      {
        day: string;
        weekday: string;
        period: string;
        served: Prisma.Decimal;
        voided: Prisma.Decimal;
      }
    >();
    const cell = (at: Date) => {
      const shift = shiftOf(at, evidence?.timeZone ?? 'UTC', evidence?.servicePeriods ?? []);
      const key = `${shift.day}|${shift.period}`;
      const found = cells.get(key) ?? { ...shift, served: ZERO, voided: ZERO };
      cells.set(key, found);
      return found;
    };
    for (const sale of evidence?.sales ?? []) {
      const found = cell(sale.at);
      found.served = found.served.plus(sale.usage);
    }
    for (const entry of evidence?.voids ?? []) {
      if (!isSuspicious(entry)) continue;
      const found = cell(entry.voidedAt);
      found.voided = found.voided.plus(entry.usage);
    }
    const q3 = (value: Prisma.Decimal) => value.toDecimalPlaces(3, Decimal.ROUND_HALF_UP).toFixed();

    return {
      analysisId: analysis.id,
      variance: toLossVarianceRow(variance),
      voidOutcomes: { ...EMPTY_OUTCOMES, ...(variance.voidOutcomes as Partial<VoidOutcomes>) },
      dishes: variance.dishBreakdown as DishUsage[],
      heatmap: {
        periods: [...(evidence?.servicePeriods.map((p) => p.name) ?? []), 'Other'],
        cells: [...cells.values()]
          .sort((a, b) => a.day.localeCompare(b.day) || a.period.localeCompare(b.period))
          .map((c) => ({ ...c, served: q3(c.served), voided: q3(c.voided) })),
      },
      receipts: (evidence?.receipts ?? []).map((receipt) => ({
        receiptId: receipt.receiptId,
        label: receipt.label,
        receivedAt: receipt.receivedAt.toISOString(),
        quantity: receipt.quantity.toFixed(),
        match: receiptMatch(receipt),
      })),
    };
  }

  async caseList(actor: Actor, query: LossCaseListQuery): Promise<LossCaseListResponse> {
    const [rows, total] = await this.read.cases(actor.restaurantId, query);
    return {
      data: rows.map(toLossCaseSummary),
      meta: buildPageMeta(query.page, query.pageSize, total),
    };
  }

  /** Records a VIEWED event (at most once per person per hour). */
  async caseFile(actor: Actor, id: string, recordView = true): Promise<LossCaseDetail> {
    const row = await this.read.case(actor.restaurantId, id);
    if (!row) throw new NotFoundException('Case not found');
    if (recordView) await this.cases.recordView(row.id, actor.userId);
    const ready = row.narrativeStatus === 'READY';
    const [evidence, events, restrictions, restricted] = await Promise.all([
      ready ? this.read.caseEvidence(row.id) : Promise.resolve([]),
      this.read.caseEvents(row.id),
      this.read.caseRestrictions(row.id),
      this.read.restrictedUserIds(actor.restaurantId, row.namedUserIds),
    ]);
    const actions = toLossCaseActions(row.actions);
    const findings = row.findings as unknown as CaseFindings;
    const now = Date.now();
    const start = row.variance.windowStart ?? row.variance.windowEnd;
    return {
      ...toLossCaseSummary(row),
      window: {
        start: start.toISOString(),
        end: row.variance.windowEnd.toISOString(),
        days: windowDays({ start, end: row.variance.windowEnd }),
      },
      estMonthlyFoodCost: row.estMonthlyFoodCost?.toFixed(2) ?? null,
      estMonthlyUnbilled: row.estMonthlyUnbilled?.toFixed(2) ?? null,
      actions,
      findings: ready ? (row.findings as Record<string, unknown>) : null,
      evidence: evidence.map((step) => ({
        step: step.step,
        findingType: step.findingType,
        numbers: step.numbers as Record<string, unknown>,
        records: step.records as LossRecordRef[],
      })),
      narrative: ready ? (row.narrative as LossNarrative | null) : null,
      events: events.map(toLossCaseEvent),
      cause: row.resolutionCause,
      briefing: ready
        ? buildBriefing({
            ingredient: { name: row.stockItem.name, baseUnit: row.stockItem.baseUnit ?? 'UNIT' },
            steps: findings.steps,
            actions,
            restrictedUserIds: restricted,
            people: findings.people,
          })
        : null,
      voidRestrictions: restrictions.map((r) => ({
        id: r.id,
        user: r.user,
        days: r.days,
        until: r.until.toISOString(),
        active: !r.liftedAt && r.until.getTime() > now,
        createdBy: r.createdBy,
        createdAt: r.createdAt.toISOString(),
        liftedAt: r.liftedAt?.toISOString() ?? null,
      })),
    };
  }
}
