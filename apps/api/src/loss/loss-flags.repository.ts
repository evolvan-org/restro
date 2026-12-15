import { Injectable } from '@nestjs/common';
import type { LossFlag, LossFlagListQuery, LossRecordRef } from '@rms/api-contract';
import { type KotStatus, type LossFlagKind, type LossFlagStatus, Prisma } from '@rms/db';

import { PrismaService } from '../common/database/prisma.service';

const COOKED_STATUSES: KotStatus[] = ['PREPARING', 'READY', 'COMPLETED'];

export type NewLossFlag = {
  restaurantId: string;
  kind: LossFlagKind;
  title: string;
  summary: string;
  subjectUserIds: string[];
  occurredAt: Date;
  localDay: Date;
  servicePeriodName: string | null;
  records: LossRecordRef[];
  dedupeKey: string;
};

const flagSelect = {
  id: true,
  kind: true,
  title: true,
  summary: true,
  subjectUserIds: true,
  occurredAt: true,
  localDay: true,
  servicePeriodName: true,
  records: true,
  status: true,
  caseId: true,
  case: { select: { number: true } },
  seenAt: true,
  createdAt: true,
} satisfies Prisma.LossFlagSelect;

type FlagRecord = Prisma.LossFlagGetPayload<{ select: typeof flagSelect }>;

@Injectable()
export class LossFlagsRepository {
  constructor(private readonly prisma: PrismaService) {}

  async restaurantFlagConfig(restaurantId: string) {
    return this.prisma.restaurant.findUnique({
      where: { id: restaurantId },
      select: {
        timezone: true,
        flagRepeatedVoids: true,
        flagLargeDiscountPct: true,
        servicePeriods: {
          select: { name: true, startMinute: true, endMinute: true },
          orderBy: { sortOrder: 'asc' },
        },
      },
    });
  }

  cookedVoidsByIds(restaurantId: string, voidIds: readonly string[]) {
    if (!voidIds.length) return Promise.resolve([]);
    return this.prisma.kotItemVoid.findMany({
      where: {
        restaurantId,
        id: { in: [...voidIds] },
        kotStatusAtVoid: { in: COOKED_STATUSES },
        // The guest still paid for it (REST-151): not a loss signal.
        chargedToGuest: false,
      },
      select: {
        id: true,
        kotId: true,
        kotStatusAtVoid: true,
        quantity: true,
        reasonName: true,
        voidedAt: true,
        voidedByUserId: true,
        orderCaptainUserId: true,
        kot: { select: { kotNumber: true } },
        kotItem: { select: { componentMenuItem: { select: { name: true } } } },
        orderItem: { select: { nameSnapshot: true, menuItem: { select: { name: true } } } },
        voidedBy: { select: { id: true, name: true } },
        orderCaptain: { select: { id: true, name: true } },
      },
    });
  }

  cookedVoidsAround(restaurantId: string, center: Date) {
    const windowMs = 36 * 3_600_000;
    return this.prisma.kotItemVoid.findMany({
      where: {
        restaurantId,
        kotStatusAtVoid: { in: COOKED_STATUSES },
        chargedToGuest: false,
        voidedAt: {
          gte: new Date(center.getTime() - windowMs),
          lte: new Date(center.getTime() + windowMs),
        },
      },
      select: {
        id: true,
        voidedAt: true,
        voidedByUserId: true,
        orderCaptainUserId: true,
        kot: { select: { kotNumber: true } },
      },
      orderBy: { voidedAt: 'desc' },
    });
  }

  billForCancelFlag(restaurantId: string, billId: string) {
    return this.prisma.bill.findFirst({
      where: { id: billId, restaurantId },
      select: {
        id: true,
        billNumber: true,
        totalAmount: true,
        cancellationReason: true,
        order: {
          select: {
            items: {
              select: {
                kotItems: {
                  where: { stockDeductedAt: { not: null } },
                  select: { kotId: true, kot: { select: { kotNumber: true } } },
                },
              },
            },
          },
        },
      },
    });
  }

  billForDiscountFlag(restaurantId: string, billId: string) {
    return this.prisma.bill.findFirst({
      where: { id: billId, restaurantId },
      select: {
        id: true,
        billNumber: true,
        subtotal: true,
        discountAmount: true,
      },
    });
  }

  async upsertFlag(input: NewLossFlag): Promise<{ id: string; created: boolean }> {
    const existing = await this.prisma.lossFlag.findUnique({
      where: {
        restaurantId_dedupeKey: { restaurantId: input.restaurantId, dedupeKey: input.dedupeKey },
      },
      select: { id: true },
    });
    if (existing) {
      await this.prisma.lossFlag.update({
        where: { id: existing.id },
        data: {
          title: input.title,
          summary: input.summary,
          subjectUserIds: input.subjectUserIds,
          occurredAt: input.occurredAt,
          servicePeriodName: input.servicePeriodName,
          records: input.records as unknown as Prisma.InputJsonArray,
        },
      });
      return { id: existing.id, created: false };
    }
    try {
      const created = await this.prisma.lossFlag.create({
        data: {
          restaurantId: input.restaurantId,
          kind: input.kind,
          title: input.title,
          summary: input.summary,
          subjectUserIds: input.subjectUserIds,
          occurredAt: input.occurredAt,
          localDay: input.localDay,
          servicePeriodName: input.servicePeriodName,
          records: input.records as unknown as Prisma.InputJsonArray,
          dedupeKey: input.dedupeKey,
        },
        select: { id: true },
      });
      return { id: created.id, created: true };
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const raced = await this.prisma.lossFlag.findUniqueOrThrow({
          where: {
            restaurantId_dedupeKey: {
              restaurantId: input.restaurantId,
              dedupeKey: input.dedupeKey,
            },
          },
          select: { id: true },
        });
        return { id: raced.id, created: false };
      }
      throw error;
    }
  }

  async linkToCase(
    restaurantId: string,
    caseId: string,
    refs: readonly LossRecordRef[],
  ): Promise<number> {
    const keys = new Set(refs.map((ref) => `${ref.type}:${ref.id}`));
    if (!keys.size) return 0;
    const unlinked = await this.prisma.lossFlag.findMany({
      where: { restaurantId, caseId: null },
      select: { id: true, records: true },
    });
    const matchedIds = unlinked
      .filter((flag) => {
        const records = Array.isArray(flag.records) ? (flag.records as LossRecordRef[]) : [];
        return records.some((record) => keys.has(`${record.type}:${record.id}`));
      })
      .map((flag) => flag.id);
    if (!matchedIds.length) return 0;
    const { count } = await this.prisma.lossFlag.updateMany({
      where: { id: { in: matchedIds }, caseId: null },
      data: { caseId },
    });
    return count;
  }

  async list(
    restaurantId: string,
    query: LossFlagListQuery,
  ): Promise<{ data: LossFlag[]; total: number; newCount: number }> {
    const where: Prisma.LossFlagWhereInput = {
      restaurantId,
      ...(query.status && { status: query.status }),
    };
    const [rows, total, newCount] = await Promise.all([
      this.prisma.lossFlag.findMany({
        where,
        select: flagSelect,
        orderBy: [{ occurredAt: 'desc' }, { createdAt: 'desc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.lossFlag.count({ where }),
      this.prisma.lossFlag.count({ where: { restaurantId, status: 'NEW' } }),
    ]);
    return { data: await this.hydrate(restaurantId, rows), total, newCount };
  }

  async updateStatus(
    restaurantId: string,
    id: string,
    status: Extract<LossFlagStatus, 'SEEN' | 'DISMISSED'>,
    actorId: string,
  ): Promise<LossFlag | null> {
    const existing = await this.prisma.lossFlag.findFirst({
      where: { id, restaurantId },
      select: { id: true, seenAt: true },
    });
    if (!existing) return null;
    const updated = await this.prisma.lossFlag.update({
      where: { id: existing.id },
      data: {
        status,
        seenByUserId: actorId,
        seenAt: existing.seenAt ?? new Date(),
      },
      select: flagSelect,
    });
    const [flag] = await this.hydrate(restaurantId, [updated]);
    return flag ?? null;
  }

  private async hydrate(restaurantId: string, rows: readonly FlagRecord[]): Promise<LossFlag[]> {
    const userIds = [...new Set(rows.flatMap((row) => row.subjectUserIds))];
    const users = userIds.length
      ? await this.prisma.user.findMany({
          where: { restaurantId, id: { in: userIds } },
          select: { id: true, name: true },
        })
      : [];
    const byId = new Map(users.map((u) => [u.id, u]));

    return rows.map((row) => ({
      id: row.id,
      kind: row.kind,
      title: row.title,
      summary: row.summary,
      subjectUsers: row.subjectUserIds.flatMap((userId) => {
        const user = byId.get(userId);
        return user ? [{ id: user.id, name: user.name }] : [];
      }),
      occurredAt: row.occurredAt.toISOString(),
      localDay: row.localDay.toISOString().slice(0, 10),
      servicePeriodName: row.servicePeriodName,
      records: Array.isArray(row.records) ? (row.records as LossRecordRef[]) : [],
      status: row.status,
      caseId: row.caseId,
      caseNumber: row.case?.number ?? null,
      seenAt: row.seenAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
    }));
  }
}
