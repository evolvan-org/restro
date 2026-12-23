import { Injectable } from '@nestjs/common';
import { Prisma } from '@rms/db';

import { PrismaService } from '../common/database/prisma.service';

const restaurantFeaturesSelect = {
  subscription: { select: { package: { select: { name: true, isAllAccess: true } } } },
  entitlements: { select: { featureKey: true } },
} satisfies Prisma.RestaurantSelect;

export type RestaurantFeaturesRecord = Prisma.RestaurantGetPayload<{
  select: typeof restaurantFeaturesSelect;
}>;

const subscriptionTermsSelect = {
  status: true,
  trialEndsAt: true,
  currentPeriodEnd: true,
  graceUntil: true,
} satisfies Prisma.RestaurantSubscriptionSelect;

export type SubscriptionTermsRecord = Prisma.RestaurantSubscriptionGetPayload<{
  select: typeof subscriptionTermsSelect;
}>;

const packageSelect = {
  id: true,
  key: true,
  name: true,
  description: true,
  sortOrder: true,
  monthlyPricePaise: true,
  annualPricePaise: true,
  isAllAccess: true,
  isActive: true,
  features: { select: { featureKey: true } },
} satisfies Prisma.PackageSelect;

export type PackageRecord = Prisma.PackageGetPayload<{ select: typeof packageSelect }>;

@Injectable()
export class EntitlementsRepository {
  constructor(private readonly prisma: PrismaService) {}

  findRestaurantFeatures(restaurantId: string): Promise<RestaurantFeaturesRecord | null> {
    return this.prisma.restaurant.findUnique({
      where: { id: restaurantId },
      select: restaurantFeaturesSelect,
    });
  }

  findSubscriptionTerms(restaurantId: string): Promise<SubscriptionTermsRecord | null> {
    return this.prisma.restaurantSubscription.findUnique({
      where: { restaurantId },
      select: subscriptionTermsSelect,
    });
  }

  /** The platform-wide package catalog (not tenant data): active packages, by `sortOrder`. */
  findActivePackages(): Promise<PackageRecord[]> {
    return this.prisma.package.findMany({
      where: { isActive: true },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      select: packageSelect,
    });
  }

  /**
   * Snapshots the package's current features onto the restaurant: replaces its `PACKAGE` rows and
   * leaves `GRANT` rows alone (a granted key that the package also has stays a grant). Later edits
   * to the package template don't reach restaurants already snapshotted.
   */
  async applyPackageSnapshot(
    tx: Prisma.TransactionClient,
    restaurantId: string,
    packageId: string,
  ): Promise<void> {
    await tx.restaurantEntitlement.deleteMany({ where: { restaurantId, source: 'PACKAGE' } });
    const features = await tx.packageFeature.findMany({
      where: { packageId },
      select: { featureKey: true },
    });
    if (!features.length) return;
    await tx.restaurantEntitlement.createMany({
      data: features.map(({ featureKey }) => ({ restaurantId, featureKey, source: 'PACKAGE' })),
      skipDuplicates: true,
    });
  }
}
