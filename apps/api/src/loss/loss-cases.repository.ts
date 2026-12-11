import { Injectable } from '@nestjs/common';
import type { LossNarrative } from '@rms/api-contract';
import {
  type LossCaseConfidence,
  type LossCaseEventKind,
  type LossNarrativeStatus,
  Prisma,
} from '@rms/db';

import { lockRestaurantInventory } from '../common/database/inventory-lock';
import { PrismaService } from '../common/database/prisma.service';
import type { CaseFindings } from './engine/detection';

@Injectable()
export class LossCasesRepository {
  constructor(private readonly prisma: PrismaService) {}

  caseForVariance(varianceId: string): Promise<{
    id: string;
    number: number;
    narrativeStatus: LossNarrativeStatus;
    findings: Prisma.JsonValue;
    namedUserIds: string[];
    stockItem: { name: string };
  } | null> {
    return this.prisma.lossCase.findUnique({
      where: { varianceId },
      select: {
        id: true,
        number: true,
        narrativeStatus: true,
        findings: true,
        namedUserIds: true,
        stockItem: { select: { name: true } },
      },
    });
  }

  variance(
    restaurantId: string,
    varianceId: string,
  ): Promise<{ analysisId: string; stockItemId: string } | null> {
    return this.prisma.lossVariance.findFirst({
      where: { id: varianceId, restaurantId },
      select: { analysisId: true, stockItemId: true },
    });
  }

  /**
   * Creates the case, its evidence chain and the OPENED event. Numbering is serialised per
   * restaurant (cases of one count open in parallel jobs); a second run for the same variance
   * returns the existing case.
   */
  createCase(input: {
    restaurantId: string;
    varianceId: string;
    analysisId: string;
    stockItemId: string;
    aiJobId: string;
    findings: CaseFindings;
    confidence: LossCaseConfidence;
  }): Promise<{ id: string; number: number; created: boolean }> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`loss_cases:${input.restaurantId}`}))`;
      const existing = await tx.lossCase.findUnique({
        where: { varianceId: input.varianceId },
        select: { id: true, number: true },
      });
      if (existing) return { ...existing, created: false };
      const [last, previous] = await Promise.all([
        tx.lossCase.aggregate({
          where: { restaurantId: input.restaurantId },
          _max: { number: true },
        }),
        tx.lossCase.findFirst({
          where: { restaurantId: input.restaurantId, stockItemId: input.stockItemId },
          orderBy: { createdAt: 'desc' },
          select: { id: true },
        }),
      ]);
      const { findings } = input;
      const created = await tx.lossCase.create({
        data: {
          restaurantId: input.restaurantId,
          number: (last._max.number ?? 0) + 1,
          varianceId: input.varianceId,
          analysisId: input.analysisId,
          stockItemId: input.stockItemId,
          previousCaseId: previous?.id ?? null,
          confidence: input.confidence,
          estMonthlyFoodCost: findings.estimates.monthlyFoodCost,
          estMonthlyUnbilled: findings.estimates.monthlyUnbilled,
          findings: findings as unknown as Prisma.InputJsonObject,
          aiJobId: input.aiJobId,
          namedUserIds: findings.people.map((p) => p.id),
          evidence: {
            create: findings.steps.map((step) => ({
              step: step.step,
              findingType: step.type,
              numbers: step.numbers as Prisma.InputJsonObject,
              records: step.records as unknown as Prisma.InputJsonArray,
            })),
          },
          events: {
            create: {
              kind: 'OPENED',
              data: { varianceId: input.varianceId, confidence: input.confidence },
            },
          },
        },
        select: { id: true, number: true },
      });
      return { ...created, created: true };
    });
  }

  async saveNarrative(caseId: string, narrative: LossNarrative): Promise<void> {
    await this.prisma.$transaction([
      this.prisma.lossCase.update({
        where: { id: caseId },
        data: {
          narrativeStatus: 'READY',
          narrative: narrative as unknown as Prisma.InputJsonObject,
        },
      }),
      this.prisma.lossCaseEvent.create({
        data: { caseId, kind: 'NARRATIVE_READY', data: {} },
      }),
    ]);
  }

  async failNarrative(caseId: string, reason: string): Promise<void> {
    await this.prisma.$transaction([
      this.prisma.lossCase.update({
        where: { id: caseId },
        data: { narrativeStatus: 'FAILED' },
      }),
      this.prisma.lossCaseEvent.create({
        data: { caseId, kind: 'NARRATIVE_FAILED', data: { reason } },
      }),
    ]);
  }

  async requeueNarrative(input: {
    restaurantId: string;
    userId: string;
    caseId: string;
    varianceId: string;
  }): Promise<string> {
    return this.prisma.$transaction(async (tx) => {
      const job = await tx.aiJob.create({
        data: {
          restaurantId: input.restaurantId,
          createdByUserId: input.userId,
          kind: 'LOSS_CASE',
          context: 'POST_ONBOARDING',
          input: { varianceId: input.varianceId },
          pagesTotal: 1,
        },
        select: { id: true },
      });
      await tx.lossCase.update({
        where: { id: input.caseId },
        data: { narrativeStatus: 'PENDING', aiJobId: job.id },
      });
      return job.id;
    });
  }

  /** DONE once every critical variance of the analysis has its case. */
  async settleAnalysis(analysisId: string): Promise<void> {
    const [critical, cases] = await Promise.all([
      this.prisma.lossVariance.count({ where: { analysisId, status: 'CRITICAL' } }),
      this.prisma.lossCase.count({ where: { analysisId } }),
    ]);
    if (cases >= critical) {
      await this.prisma.lossAnalysis.updateMany({
        where: { id: analysisId, status: 'ANALYSING' },
        data: { status: 'DONE' },
      });
    }
  }

  async failAnalysis(analysisId: string): Promise<void> {
    await this.prisma.lossAnalysis.updateMany({
      where: { id: analysisId, status: 'ANALYSING' },
      data: { status: 'FAILED' },
    });
  }

  /**
   * Queues one `LOSS_COUNT_SUMMARY` job once every critical variance has a case and every case's
   * narrative is `READY`. Atomic on `summaryStatus: null` so concurrent case completions only
   * queue it once.
   */
  async maybeQueueCountSummary(analysisId: string, fallbackUserId: string): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      const [critical, cases, analysis] = await Promise.all([
        tx.lossVariance.count({ where: { analysisId, status: 'CRITICAL' } }),
        tx.lossCase.findMany({ where: { analysisId }, select: { narrativeStatus: true } }),
        tx.lossAnalysis.findUnique({
          where: { id: analysisId },
          select: { restaurantId: true, analysedByUserId: true, summaryStatus: true },
        }),
      ]);
      if (
        !analysis ||
        critical === 0 ||
        cases.length < critical ||
        cases.some((c) => c.narrativeStatus !== 'READY') ||
        analysis.summaryStatus !== null
      ) {
        return false;
      }
      const claimed = await tx.lossAnalysis.updateMany({
        where: { id: analysisId, summaryStatus: null },
        data: { summaryStatus: 'PENDING' },
      });
      if (claimed.count === 0) return false;
      const job = await tx.aiJob.create({
        data: {
          restaurantId: analysis.restaurantId,
          createdByUserId: analysis.analysedByUserId ?? fallbackUserId,
          kind: 'LOSS_COUNT_SUMMARY',
          context: 'POST_ONBOARDING',
          input: { analysisId },
          pagesTotal: 1,
        },
        select: { id: true },
      });
      await tx.lossAnalysis.update({
        where: { id: analysisId },
        data: { summaryAiJobId: job.id },
      });
      return true;
    });
  }

  async countSummaryContext(restaurantId: string, analysisId: string) {
    const [analysis, cases] = await Promise.all([
      this.prisma.lossAnalysis.findFirst({
        where: { id: analysisId, restaurantId },
        select: {
          id: true,
          summaryStatus: true,
          count: { select: { number: true } },
        },
      }),
      this.prisma.lossCase.findMany({
        where: { analysisId, restaurantId },
        select: {
          id: true,
          number: true,
          narrativeStatus: true,
          narrative: true,
          findings: true,
          stockItem: { select: { name: true } },
          variance: { select: { lossAmount: true } },
        },
        orderBy: [{ variance: { lossAmount: { sort: 'desc', nulls: 'last' } } }, { number: 'asc' }],
      }),
    ]);
    return analysis ? { analysis, cases } : null;
  }

  async saveCountSummary(analysisId: string, summary: string): Promise<void> {
    await this.prisma.lossAnalysis.update({
      where: { id: analysisId },
      data: { summaryStatus: 'READY', summary },
    });
  }

  async failCountSummary(analysisId: string): Promise<void> {
    await this.prisma.lossAnalysis.update({
      where: { id: analysisId },
      data: { summaryStatus: 'FAILED' },
    });
  }

  async requeueCountSummary(input: {
    restaurantId: string;
    userId: string;
    analysisId: string;
  }): Promise<string> {
    return this.prisma.$transaction(async (tx) => {
      const job = await tx.aiJob.create({
        data: {
          restaurantId: input.restaurantId,
          createdByUserId: input.userId,
          kind: 'LOSS_COUNT_SUMMARY',
          context: 'POST_ONBOARDING',
          input: { analysisId: input.analysisId },
          pagesTotal: 1,
        },
        select: { id: true },
      });
      await tx.lossAnalysis.update({
        where: { id: input.analysisId },
        data: { summaryStatus: 'PENDING', summaryAiJobId: job.id },
      });
      return job.id;
    });
  }

  // ---- Review and actions ----------------------------------------------------------

  async recordView(caseId: string, actorId: string): Promise<void> {
    const recent = await this.prisma.lossCaseEvent.findFirst({
      where: {
        caseId,
        actorId,
        kind: 'VIEWED',
        createdAt: { gte: new Date(Date.now() - 3_600_000) },
      },
      select: { id: true },
    });
    if (!recent) {
      await this.prisma.lossCaseEvent.create({ data: { caseId, actorId, kind: 'VIEWED' } });
    }
  }

  async caseState(restaurantId: string, id: string) {
    const row = await this.prisma.lossCase.findFirst({
      where: { id, restaurantId },
      select: {
        id: true,
        number: true,
        varianceId: true,
        status: true,
        narrativeStatus: true,
        actions: true,
        namedUserIds: true,
        stockItem: {
          select: {
            id: true,
            name: true,
            isActive: true,
            baseUnit: true,
            openedAt: true,
            spotCountUntil: true,
          },
        },
        restaurant: { select: { timezone: true, stockCountBlindDefault: true } },
        voidRestrictions: {
          where: { liftedAt: null, until: { gt: new Date() } },
          select: { id: true, userId: true },
        },
      },
    });
    return row && { ...row, restrictions: row.voidRestrictions };
  }

  /** Changes the case and appends its audit event together. */
  async update(
    caseId: string,
    data: Prisma.LossCaseUpdateInput,
    event: {
      actorId: string;
      kind: LossCaseEventKind;
      note?: string | null;
      data?: Prisma.InputJsonObject;
    },
  ): Promise<void> {
    await this.prisma.$transaction([
      this.prisma.lossCase.update({ where: { id: caseId }, data }),
      this.prisma.lossCaseEvent.create({
        data: {
          caseId,
          actorId: event.actorId,
          kind: event.kind,
          note: event.note ?? null,
          data: event.data ?? {},
        },
      }),
    ]);
  }

  /**
   * Puts the ingredient on the open count: adds it to an open spot count, leaves a full count as it
   * is, or starts a spot count for it. Takes the inventory lock like every count write.
   */
  recountDraft(input: {
    restaurantId: string;
    stockItemId: string;
    actorId: string;
    blind: boolean;
    note: string;
  }): Promise<{ countId: string; created: boolean }> {
    return this.prisma.$transaction(async (tx) => {
      await lockRestaurantInventory(tx, input.restaurantId);
      const draft = await tx.stockCount.findFirst({
        where: { restaurantId: input.restaurantId, status: 'DRAFT' },
        select: { id: true, stockItemIds: true },
      });
      if (draft) {
        if (draft.stockItemIds.length && !draft.stockItemIds.includes(input.stockItemId)) {
          await tx.stockCount.update({
            where: { id: draft.id },
            data: { stockItemIds: { push: input.stockItemId } },
          });
        }
        return { countId: draft.id, created: false };
      }
      const last = await tx.stockCount.aggregate({
        where: { restaurantId: input.restaurantId },
        _max: { number: true },
      });
      const created = await tx.stockCount.create({
        data: {
          restaurantId: input.restaurantId,
          number: (last._max.number ?? 0) + 1,
          blind: input.blind,
          stockItemIds: [input.stockItemId],
          note: input.note,
          startedByUserId: input.actorId,
        },
        select: { id: true },
      });
      return { countId: created.id, created: true };
    });
  }

  async setSpotCountUntil(stockItemId: string, until: Date): Promise<void> {
    await this.prisma.stockItem.update({
      where: { id: stockItemId },
      data: { spotCountUntil: until },
    });
  }
}
