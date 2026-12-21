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

@Injectable()
export class EntitlementsRepository {
  constructor(private readonly prisma: PrismaService) {}

  findRestaurantFeatures(restaurantId: string): Promise<RestaurantFeaturesRecord | null> {
    return this.prisma.restaurant.findUnique({
      where: { id: restaurantId },
      select: restaurantFeaturesSelect,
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
