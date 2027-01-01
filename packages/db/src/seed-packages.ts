import type { Prisma, PrismaClient } from '@prisma/client';
import { SEED_PACKAGES } from '@rms/entitlements';

type Db = PrismaClient | Prisma.TransactionClient;

/**
 * Idempotently upserts the seed packages and their features (dev/test databases; production
 * gets them from the `packages_and_entitlements` migration). Existing prices are not overwritten.
 */
export async function seedPackages(prisma: Db): Promise<void> {
  for (const seed of SEED_PACKAGES) {
    const pkg = await prisma.package.upsert({
      where: { key: seed.key },
      create: {
        key: seed.key,
        name: seed.name,
        description: seed.description,
        sortOrder: seed.sortOrder,
        monthlyPricePaise: seed.monthlyPricePaise,
        annualPricePaise: seed.annualPricePaise,
        isAllAccess: seed.isAllAccess,
      },
      update: {},
      select: { id: true },
    });
    await prisma.packageFeature.createMany({
      data: seed.features.map((featureKey) => ({ packageId: pkg.id, featureKey })),
      skipDuplicates: true,
    });
  }
}

/** Gives a restaurant a complimentary Diamond subscription unless it already has one. */
export async function ensureComplimentaryDiamond(prisma: Db, restaurantId: string): Promise<void> {
  const diamond = await prisma.package.findUniqueOrThrow({
    where: { key: 'diamond' },
    select: { id: true },
  });
  await prisma.restaurantSubscription.upsert({
    where: { restaurantId },
    create: { restaurantId, packageId: diamond.id, status: 'COMPLIMENTARY' },
    update: {},
  });
}
