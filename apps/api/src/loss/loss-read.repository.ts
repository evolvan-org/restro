import { Injectable } from '@nestjs/common';
import { type LossCaseStatus, Prisma } from '@rms/db';

import { PrismaService } from '../common/database/prisma.service';
import { pendingWasteEntries, type PendingWasteEntry } from './loss-analysis.repository';

const person = { select: { id: true, name: true } } as const;

const analysisInclude = {
  count: { select: { number: true, submittedBy: person } },
} satisfies Prisma.LossAnalysisInclude;

export const varianceInclude = {
  stockItem: { select: { id: true, name: true, baseUnit: true } },
  case: { select: { id: true, number: true } },
} satisfies Prisma.LossVarianceInclude;

export const caseInclude = {
  stockItem: { select: { id: true, name: true, baseUnit: true } },
  variance: {
    select: {
      variance: true,
      variancePct: true,
      lossAmount: true,
      windowStart: true,
      windowEnd: true,
    },
  },
  analysis: { select: { count: { select: { number: true } } } },
  assignee: person,
} satisfies Prisma.LossCaseInclude;

export type AnalysisRecord = Prisma.LossAnalysisGetPayload<{ include: typeof analysisInclude }>;
export type VarianceRecord = Prisma.LossVarianceGetPayload<{ include: typeof varianceInclude }>;
export type CaseRecord = Prisma.LossCaseGetPayload<{ include: typeof caseInclude }>;
export type CaseEventRecord = Prisma.LossCaseEventGetPayload<{ include: { actor: typeof person } }>;
export type CaseRestrictionRecord = {
  id: string;
  days: number;
  until: Date;
  liftedAt: Date | null;
  createdAt: Date;
  user: { id: string; name: string };
  createdBy: { id: string; name: string };
};
export type CaseEvidenceRecord = Prisma.LossCaseEvidenceGetPayload<object>;

@Injectable()
export class LossReadRepository {
  constructor(private readonly prisma: PrismaService) {}

  pendingWaste(restaurantId: string, countId: string): Promise<PendingWasteEntry[]> {
    return pendingWasteEntries(this.prisma, restaurantId, countId);
  }

  analyses(
    restaurantId: string,
    page: number,
    pageSize: number,
  ): Promise<[AnalysisRecord[], number]> {
    return Promise.all([
      this.prisma.lossAnalysis.findMany({
        where: { restaurantId },
        include: analysisInclude,
        orderBy: { computedAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.lossAnalysis.count({ where: { restaurantId } }),
    ]);
  }

  analysis(restaurantId: string, id: string): Promise<AnalysisRecord | null> {
    return this.prisma.lossAnalysis.findFirst({
      where: { id, restaurantId },
      include: analysisInclude,
    });
  }

  variances(analysisId: string): Promise<VarianceRecord[]> {
    return this.prisma.lossVariance.findMany({
      where: { analysisId },
      include: varianceInclude,
      orderBy: [{ lossAmount: { sort: 'desc', nulls: 'last' } }, { stockItem: { name: 'asc' } }],
    });
  }

  variance(analysisId: string, stockItemId: string): Promise<VarianceRecord | null> {
    return this.prisma.lossVariance.findUnique({
      where: { analysisId_stockItemId: { analysisId, stockItemId } },
      include: varianceInclude,
    });
  }

  /** Up to six analyses up to and including `computedAt`, newest first. */
  trend(restaurantId: string, computedAt: Date): Promise<AnalysisRecord[]> {
    return this.prisma.lossAnalysis.findMany({
      where: { restaurantId, computedAt: { lte: computedAt } },
      include: analysisInclude,
      orderBy: { computedAt: 'desc' },
      take: 6,
    });
  }

  criticalCases(analysisId: string): Promise<CaseRecord[]> {
    return this.prisma.lossCase.findMany({
      where: { analysisId },
      include: caseInclude,
      orderBy: [{ variance: { lossAmount: { sort: 'desc', nulls: 'last' } } }, { number: 'asc' }],
    });
  }

  topCase(analysisId: string): Promise<CaseRecord | null> {
    return this.prisma.lossCase.findFirst({
      where: { analysisId },
      include: caseInclude,
      orderBy: [{ variance: { lossAmount: { sort: 'desc', nulls: 'last' } } }, { number: 'asc' }],
    });
  }

  cases(
    restaurantId: string,
    query: { page: number; pageSize: number; status?: LossCaseStatus; stockItemId?: string },
  ): Promise<[CaseRecord[], number]> {
    const where = {
      restaurantId,
      ...(query.status && { status: query.status }),
      ...(query.stockItemId && { stockItemId: query.stockItemId }),
    };
    return Promise.all([
      this.prisma.lossCase.findMany({
        where,
        include: caseInclude,
        orderBy: { number: 'desc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.lossCase.count({ where }),
    ]);
  }

  case(restaurantId: string, id: string): Promise<CaseRecord | null> {
    return this.prisma.lossCase.findFirst({ where: { id, restaurantId }, include: caseInclude });
  }

  caseEvidence(caseId: string): Promise<CaseEvidenceRecord[]> {
    return this.prisma.lossCaseEvidence.findMany({ where: { caseId }, orderBy: { step: 'asc' } });
  }

  caseRestrictions(caseId: string): Promise<CaseRestrictionRecord[]> {
    return this.prisma.voidRestriction.findMany({
      where: { lossCaseId: caseId },
      select: {
        id: true,
        days: true,
        until: true,
        liftedAt: true,
        createdAt: true,
        user: person,
        createdBy: person,
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  /** Users whose voids are restricted right now (any case). */
  async restrictedUserIds(restaurantId: string, userIds: readonly string[]): Promise<string[]> {
    if (!userIds.length) return [];
    const rows = await this.prisma.voidRestriction.findMany({
      where: {
        restaurantId,
        userId: { in: [...userIds] },
        liftedAt: null,
        until: { gt: new Date() },
      },
      select: { userId: true },
      distinct: ['userId'],
    });
    return rows.map((row) => row.userId);
  }

  caseEvents(caseId: string): Promise<CaseEventRecord[]> {
    return this.prisma.lossCaseEvent.findMany({
      where: { caseId },
      include: { actor: person },
      orderBy: { createdAt: 'asc' },
    });
  }
}
