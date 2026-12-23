import { Injectable } from '@nestjs/common';
import { Prisma } from '@rms/db';

import { PrismaService } from '../common/database/prisma.service';
import { APPROVED_MANDATE_STATUSES, LIVE_MANDATE_STATUSES } from './mandate-status';

const mandateSelect = {
  id: true,
  restaurantId: true,
  status: true,
  pricePaise: true,
  totalPaise: true,
  provider: true,
  gatewaySubscriptionId: true,
  startAt: true,
  gatewayCancelledAt: true,
  createdByUserId: true,
  baseStatus: true,
  basePackageId: true,
  basePricePaise: true,
  basePeriodEnd: true,
  package: { select: { id: true, name: true, sortOrder: true } },
} satisfies Prisma.SubscriptionMandateSelect;

export type MandateRecord = Prisma.SubscriptionMandateGetPayload<{ select: typeof mandateSelect }>;

const BATCH = 100;

@Injectable()
export class MandatesRepository {
  constructor(private readonly prisma: PrismaService) {}

  create(data: Prisma.SubscriptionMandateUncheckedCreateInput): Promise<MandateRecord> {
    return this.prisma.subscriptionMandate.create({ data, select: mandateSelect });
  }

  /** An unapproved mandate for exactly the same offer, so reopening the dialog reuses it. */
  findOpen(
    match: Pick<
      Prisma.SubscriptionMandateUncheckedCreateInput,
      | 'restaurantId'
      | 'packageId'
      | 'totalPaise'
      | 'provider'
      | 'startAt'
      | 'baseStatus'
      | 'basePackageId'
      | 'basePricePaise'
      | 'basePeriodEnd'
    >,
    createdAfter: Date,
  ): Promise<MandateRecord | null> {
    return this.prisma.subscriptionMandate.findFirst({
      where: { ...match, status: 'CREATED', createdAt: { gt: createdAfter } },
      orderBy: { createdAt: 'desc' },
      select: mandateSelect,
    });
  }

  findForRestaurant(restaurantId: string, id: string): Promise<MandateRecord | null> {
    return this.prisma.subscriptionMandate.findFirst({
      where: { id, restaurantId },
      select: mandateSelect,
    });
  }

  findLive(restaurantId: string): Promise<MandateRecord | null> {
    return this.prisma.subscriptionMandate.findFirst({
      where: { restaurantId, status: { in: [...LIVE_MANDATE_STATUSES] } },
      select: mandateSelect,
    });
  }

  /** Not tenant-scoped: `sync` starts from an ID the webhook, reconciler or service looked up. */
  findById(id: string, tx: Prisma.TransactionClient = this.prisma): Promise<MandateRecord | null> {
    return tx.subscriptionMandate.findUnique({ where: { id }, select: mandateSelect });
  }

  /** Not tenant-scoped: the webhook only knows Razorpay's ID. */
  async findIdByGatewayId(gatewaySubscriptionId: string): Promise<string | null> {
    const row = await this.prisma.subscriptionMandate.findUnique({
      where: { gatewaySubscriptionId },
      select: { id: true },
    });
    return row?.id ?? null;
  }

  async update(
    id: string,
    data: Pick<Prisma.SubscriptionMandateUncheckedUpdateInput, 'status' | 'gatewayCancelledAt'>,
    tx: Prisma.TransactionClient = this.prisma,
  ): Promise<void> {
    await tx.subscriptionMandate.update({ where: { id }, data, select: { id: true } });
  }

  /** Marks approved mandates cancelled and says how many; Razorpay is told after the commit. */
  async cancelApproved(
    tx: Prisma.TransactionClient,
    restaurantId: string,
    filter: { exceptId?: string; packageId?: string } = {},
  ): Promise<number> {
    const { count } = await tx.subscriptionMandate.updateMany({
      where: {
        restaurantId,
        status: { in: [...APPROVED_MANDATE_STATUSES] },
        ...(filter.exceptId && { id: { not: filter.exceptId } }),
        ...(filter.packageId && { packageId: filter.packageId }),
      },
      data: { status: 'CANCELLED' },
    });
    return count;
  }

  /** Cancelled here, but Razorpay hasn't confirmed it yet. */
  findUnclosed(
    provider: string,
    restaurantId?: string,
  ): Promise<{ id: string; gatewaySubscriptionId: string }[]> {
    return this.prisma.subscriptionMandate.findMany({
      where: {
        provider,
        status: 'CANCELLED',
        gatewayCancelledAt: null,
        ...(restaurantId && { restaurantId }),
      },
      orderBy: { updatedAt: 'asc' },
      take: BATCH,
      select: { id: true, gatewaySubscriptionId: true },
    });
  }

  /** Recent offers that may have been approved, and live mandates whose renewal is due. */
  async findToSync(provider: string, now: Date, createdAfter: Date): Promise<string[]> {
    const rows = await this.prisma.subscriptionMandate.findMany({
      where: {
        provider,
        OR: [
          { status: 'CREATED', createdAt: { gt: createdAfter } },
          {
            status: { in: [...LIVE_MANDATE_STATUSES] },
            restaurant: { subscription: { is: { currentPeriodEnd: { lte: now } } } },
          },
        ],
      },
      orderBy: { updatedAt: 'asc' },
      take: BATCH,
      select: { id: true },
    });
    return rows.map((row) => row.id);
  }

  async findPlanId(packageId: string, keyId: string, totalPaise: number): Promise<string | null> {
    const row = await this.prisma.razorpayPlan.findUnique({
      where: { packageId_keyId_totalPaise: { packageId, keyId, totalPaise } },
      select: { gatewayPlanId: true },
    });
    return row?.gatewayPlanId ?? null;
  }

  /** Two requests may each create the same plan; either works, and the first one is kept. */
  async savePlan(data: Prisma.RazorpayPlanCreateManyInput): Promise<void> {
    await this.prisma.razorpayPlan.createMany({ data, skipDuplicates: true });
  }

  async hasPayment(mandateId: string): Promise<boolean> {
    return (await this.prisma.subscriptionPayment.count({ where: { mandateId } })) > 0;
  }

  async findRecordedPayments(
    tx: Prisma.TransactionClient,
    gatewayPaymentIds: string[],
  ): Promise<Set<string>> {
    const rows = await tx.subscriptionPayment.findMany({
      where: { gatewayPaymentId: { in: gatewayPaymentIds } },
      select: { gatewayPaymentId: true },
    });
    return new Set(rows.flatMap((row) => row.gatewayPaymentId ?? []));
  }

  async recordPayment(
    tx: Prisma.TransactionClient,
    data: Prisma.SubscriptionPaymentUncheckedCreateInput,
  ): Promise<void> {
    await tx.subscriptionPayment.create({ data, select: { id: true } });
  }

  async findOwnerIds(restaurantId: string): Promise<string[]> {
    const rows = await this.prisma.user.findMany({
      where: { restaurantId, status: 'ACTIVE', role: { isOwner: true } },
      select: { id: true },
    });
    return rows.map((row) => row.id);
  }
}
