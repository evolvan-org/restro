import { Injectable } from '@nestjs/common';
import { Prisma } from '@rms/db';

import { PrismaService } from '../../common/database/prisma.service';
import { APPROVED_MANDATE_STATUSES } from '../../subscriptions/mandate-status';

const planSelect = {
  subscription: {
    select: {
      status: true,
      interval: true,
      pricePaise: true,
      trialEndsAt: true,
      currentPeriodEnd: true,
      graceUntil: true,
      planChosenAt: true,
      pendingChangeAt: true,
      package: { select: { key: true, name: true, isAllAccess: true } },
      pendingPackage: { select: { key: true, name: true } },
    },
  },
  entitlements: { select: { featureKey: true, source: true } },
} satisfies Prisma.RestaurantSelect;

const planPackageSelect = {
  id: true,
  key: true,
  name: true,
  monthlyPricePaise: true,
  annualPricePaise: true,
} satisfies Prisma.PackageSelect;

export type RestaurantPlanRecord = Prisma.RestaurantGetPayload<{ select: typeof planSelect }>;
export type SubscriptionRecord = NonNullable<RestaurantPlanRecord['subscription']>;
export type PlanPackageRecord = Prisma.PackageGetPayload<{ select: typeof planPackageSelect }>;

@Injectable()
export class AdminSubscriptionsRepository {
  constructor(private readonly prisma: PrismaService) {}

  transaction<T>(work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(work);
  }

  /**
   * Locks the restaurant row, so two admins' overrides on one restaurant run one after the other.
   * NO KEY keeps the restaurant's own inserts (orders, bills) from waiting on it.
   */
  async findPlanForUpdate(
    tx: Prisma.TransactionClient,
    restaurantId: string,
  ): Promise<RestaurantPlanRecord | null> {
    await tx.$queryRaw`SELECT id FROM restaurants WHERE id = ${restaurantId}::uuid FOR NO KEY UPDATE`;
    return tx.restaurant.findUnique({ where: { id: restaurantId }, select: planSelect });
  }

  findPackage(tx: Prisma.TransactionClient, id: string): Promise<PlanPackageRecord | null> {
    return tx.package.findUnique({ where: { id }, select: planPackageSelect });
  }

  async replaceSubscription(
    tx: Prisma.TransactionClient,
    restaurantId: string,
    data: Omit<Prisma.RestaurantSubscriptionUncheckedCreateInput, 'restaurantId'>,
  ): Promise<void> {
    await tx.restaurantSubscription.upsert({
      where: { restaurantId },
      create: { ...data, restaurantId },
      update: data,
      select: { restaurantId: true },
    });
  }

  async updateSubscription(
    tx: Prisma.TransactionClient,
    restaurantId: string,
    data: Prisma.RestaurantSubscriptionUncheckedUpdateInput,
  ): Promise<void> {
    await tx.restaurantSubscription.update({
      where: { restaurantId },
      data,
      select: { restaurantId: true },
    });
  }

  /** Stops auto-debit. The payment reconciler tells Razorpay within five minutes. */
  async cancelMandates(tx: Prisma.TransactionClient, restaurantId: string): Promise<void> {
    await tx.subscriptionMandate.updateMany({
      where: { restaurantId, status: { in: [...APPROVED_MANDATE_STATUSES] } },
      data: { status: 'CANCELLED' },
    });
  }

  async grantFeature(
    tx: Prisma.TransactionClient,
    restaurantId: string,
    featureKey: string,
  ): Promise<void> {
    await tx.restaurantEntitlement.upsert({
      where: { restaurantId_featureKey: { restaurantId, featureKey } },
      create: { restaurantId, featureKey, source: 'GRANT' },
      update: { source: 'GRANT' },
      select: { featureKey: true },
    });
  }

  async revokeFeature(
    tx: Prisma.TransactionClient,
    restaurantId: string,
    featureKey: string,
  ): Promise<void> {
    await tx.restaurantEntitlement.delete({
      where: { restaurantId_featureKey: { restaurantId, featureKey } },
      select: { featureKey: true },
    });
  }
}
