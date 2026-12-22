import { randomUUID } from 'node:crypto';

import { ForbiddenException } from '@nestjs/common';
import { API_ERROR_CODES } from '@rms/api-contract';
import { ALL_FEATURES, Feature } from '@rms/entitlements';

import { PrismaService } from '../common/database/prisma.service';
import { EntitlementsRepository, type RestaurantFeaturesRecord } from './entitlements.repository';
import { EntitlementsService } from './entitlements.service';

function serviceFor(record: RestaurantFeaturesRecord | null): EntitlementsService {
  const repository = { findRestaurantFeatures: jest.fn().mockResolvedValue(record) };
  return new EntitlementsService(repository as unknown as EntitlementsRepository);
}

function restaurant(
  pkg: { name: string; isAllAccess: boolean } | null,
  keys: string[],
): RestaurantFeaturesRecord {
  return {
    subscription: pkg ? { package: pkg } : null,
    entitlements: keys.map((featureKey) => ({ featureKey })),
  };
}

describe('EntitlementsService', () => {
  it('resolves the whole catalog for an all-access package, whatever rows exist', async () => {
    const service = serviceFor(restaurant({ name: 'Diamond', isAllAccess: true }, []));
    expect(await service.getFeatures('r1')).toEqual([...ALL_FEATURES]);
  });

  it("resolves the restaurant's entitlement rows, ignoring keys not in the catalog", async () => {
    const service = serviceFor(
      restaurant({ name: 'Gold', isAllAccess: false }, ['inventory', 'waste', 'retired-module']),
    );
    expect(await service.getFeatures('r1')).toEqual([Feature.INVENTORY, Feature.WASTE]);
  });

  it('resolves nothing without a subscription or restaurant', async () => {
    expect(await serviceFor(restaurant(null, ['inventory'])).getFeatures('r1')).toEqual([]);
    expect(await serviceFor(null).getFeatures('r1')).toEqual([]);
  });

  it('asserts a feature with the same 403 as FeatureGuard', async () => {
    const service = serviceFor(restaurant({ name: 'Silver', isAllAccess: false }, []));
    await expect(service.assertFeature('r1', Feature.QR_ORDERING)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    const error = (await service
      .assertFeature('r1', Feature.QR_ORDERING)
      .catch((caught: unknown) => caught)) as ForbiddenException;
    expect(error.getResponse()).toMatchObject({
      code: API_ERROR_CODES.FEATURE_NOT_IN_PLAN,
      message: "QR ordering isn't in your Silver plan.",
    });
    await expect(
      serviceFor(restaurant({ name: 'Gold', isAllAccess: false }, ['qr-ordering'])).assertFeature(
        'r1',
        Feature.QR_ORDERING,
      ),
    ).resolves.toBeUndefined();
  });
});

describe('EntitlementsService.listPackages', () => {
  it('maps active packages to summaries, resolving all-access to the whole catalog', async () => {
    const base = {
      description: null,
      monthlyPricePaise: 79_900,
      annualPricePaise: 799_000,
      isActive: true,
    };
    const findActivePackages = jest.fn().mockResolvedValue([
      {
        ...base,
        id: 'p1',
        key: 'silver',
        name: 'Silver',
        sortOrder: 1,
        isAllAccess: false,
        features: [{ featureKey: 'inventory' }, { featureKey: 'retired-module' }],
      },
      {
        ...base,
        id: 'p4',
        key: 'diamond',
        name: 'Diamond',
        sortOrder: 4,
        isAllAccess: true,
        features: [],
      },
    ]);
    const service = new EntitlementsService({
      findActivePackages,
    } as unknown as EntitlementsRepository);

    const { data } = await service.listPackages();

    expect(data.map((pkg) => pkg.key)).toEqual(['silver', 'diamond']);
    expect(data[0]).toEqual({
      ...base,
      id: 'p1',
      key: 'silver',
      name: 'Silver',
      sortOrder: 1,
      isAllAccess: false,
      features: [Feature.INVENTORY],
    });
    expect(data[1]?.features).toEqual([...ALL_FEATURES]);
  });
});

const databaseUrl = process.env.RESERVATION_TEST_DATABASE_URL;
const describeWithPostgres = databaseUrl ? describe : describe.skip;

describeWithPostgres('Entitlement snapshots in PostgreSQL', () => {
  const prisma = new PrismaService({ datasourceUrl: databaseUrl });
  const repository = new EntitlementsRepository(prisma);
  const service = new EntitlementsService(repository);
  const restaurantIds: string[] = [];
  const packageIds: string[] = [];

  async function seedPackage(features: Feature[]): Promise<string> {
    const { id } = await prisma.package.create({
      data: {
        key: `rest-166-${randomUUID()}`,
        name: 'Gold',
        monthlyPricePaise: 149_900,
        annualPricePaise: 1_499_000,
        features: { create: features.map((featureKey) => ({ featureKey })) },
      },
    });
    packageIds.push(id);
    return id;
  }

  async function seedRestaurant(packageId: string): Promise<string> {
    const { id } = await prisma.restaurant.create({ data: { name: 'REST-166', timezone: 'UTC' } });
    restaurantIds.push(id);
    await prisma.restaurantSubscription.create({
      data: { restaurantId: id, packageId, status: 'ACTIVE' },
    });
    await prisma.$transaction((tx) => repository.applyPackageSnapshot(tx, id, packageId));
    return id;
  }

  afterAll(async () => {
    await prisma.restaurant.deleteMany({ where: { id: { in: restaurantIds } } });
    await prisma.package.deleteMany({ where: { id: { in: packageIds } } });
    await prisma.$disconnect();
  });

  it('replaces PACKAGE rows with the new package and keeps GRANT rows', async () => {
    const gold = await seedPackage([Feature.INVENTORY, Feature.WASTE]);
    const restaurantId = await seedRestaurant(gold);
    await prisma.restaurantEntitlement.create({
      data: { restaurantId, featureKey: Feature.WHATSAPP, source: 'GRANT' },
    });

    const silver = await seedPackage([Feature.THERMAL_PRINTING]);
    await prisma.$transaction((tx) => repository.applyPackageSnapshot(tx, restaurantId, silver));

    const rows = await prisma.restaurantEntitlement.findMany({
      where: { restaurantId },
      select: { featureKey: true, source: true },
      orderBy: { featureKey: 'asc' },
    });
    expect(rows).toEqual([
      { featureKey: Feature.THERMAL_PRINTING, source: 'PACKAGE' },
      { featureKey: Feature.WHATSAPP, source: 'GRANT' },
    ]);
  });

  it('grandfathers earlier snapshots when the package template changes', async () => {
    const gold = await seedPackage([Feature.INVENTORY, Feature.MARGINS]);
    const existing = await seedRestaurant(gold);

    // MARGINS moves up a tier: removed from the Gold template.
    await prisma.packageFeature.delete({
      where: { packageId_featureKey: { packageId: gold, featureKey: Feature.MARGINS } },
    });

    expect(await service.getFeatures(existing)).toEqual(
      expect.arrayContaining([Feature.INVENTORY, Feature.MARGINS]),
    );
    const newcomer = await seedRestaurant(gold);
    expect(await service.getFeatures(newcomer)).toEqual([Feature.INVENTORY]);
  });
});
