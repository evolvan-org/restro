import { NotFoundException } from '@nestjs/common';
import { adminRestaurantDetailSchema, adminRestaurantListResponseSchema } from '@rms/api-contract';
import { ALL_FEATURES } from '@rms/entitlements';

import type { PrismaService } from '../../common/database/prisma.service';
import type { AdminAuditRepository } from '../audit/admin-audit.repository';
import { AdminRestaurantsRepository } from './admin-restaurants.repository';
import { AdminRestaurantsService } from './admin-restaurants.service';

const ID = '11111111-1111-4111-8111-111111111111';
const PACKAGE_ID = '22222222-2222-4222-8222-222222222222';
const FUTURE = new Date('2099-01-01T00:00:00Z');

function setup() {
  const prisma = {
    restaurant: {
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
      findUnique: jest.fn().mockResolvedValue(null),
    },
  };
  const audit = { listForRestaurant: jest.fn().mockResolvedValue([]) };
  const service = new AdminRestaurantsService(
    new AdminRestaurantsRepository(prisma as unknown as PrismaService),
    audit as unknown as AdminAuditRepository,
  );
  return { prisma, audit, service };
}

const row = {
  id: ID,
  name: 'Bistro',
  createdAt: new Date('2026-01-01T00:00:00Z'),
  lastActiveAt: null,
  users: [{ name: 'John', email: 'john@x.test', phone: null }],
  _count: { users: 4 },
  subscription: {
    status: 'TRIALING',
    interval: null,
    trialEndsAt: FUTURE,
    currentPeriodEnd: null,
    graceUntil: null,
    pricePaise: null,
    currentPeriodStart: null,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    pendingChangeAt: null,
    pendingPackage: null,
    package: { id: PACKAGE_ID, key: 'diamond', name: 'Diamond', isAllAccess: true },
  },
  entitlements: [{ featureKey: 'waste', source: 'GRANT' }],
};

describe('AdminRestaurants privacy', () => {
  const packageRef = { select: { id: true, key: true, name: true } };
  const base = {
    id: true,
    name: true,
    createdAt: true,
    lastActiveAt: true,
    users: {
      where: { role: { isOwner: true } },
      orderBy: { createdAt: 'asc' },
      take: 1,
      select: { name: true, email: true, phone: true },
    },
    _count: { select: { users: { where: { status: 'ACTIVE' } } } },
  };
  const subscription = {
    status: true,
    interval: true,
    trialEndsAt: true,
    currentPeriodEnd: true,
    graceUntil: true,
  };

  // Widening either select exposes tenant data to the Restro team: a decision, not a refactor.
  it('selects exactly the agreed list fields', async () => {
    const { service, prisma } = setup();
    await service.list({ page: 1, pageSize: 20 });
    const query = prisma.restaurant.findMany.mock.calls[0][0];
    expect(query.include).toBeUndefined();
    expect(query.select).toEqual({
      ...base,
      subscription: { select: { ...subscription, package: packageRef } },
    });
  });

  it('selects exactly the agreed detail fields', async () => {
    const { service, prisma } = setup();
    await expect(service.get(ID)).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.restaurant.findUnique.mock.calls[0][0]).toEqual({
      where: { id: ID },
      select: {
        ...base,
        subscription: {
          select: {
            ...subscription,
            pricePaise: true,
            currentPeriodStart: true,
            createdAt: true,
            pendingChangeAt: true,
            package: { select: { ...packageRef.select, isAllAccess: true } },
            pendingPackage: packageRef,
          },
        },
        entitlements: { select: { featureKey: true, source: true } },
      },
    });
  });
});

describe('AdminRestaurantsService', () => {
  it('returns a contract-valid page whose total follows the state filter', async () => {
    const { service, prisma } = setup();
    prisma.restaurant.findMany.mockResolvedValue([row, { ...row, users: [], subscription: null }]);
    // all, trial, active, lapsed, complimentary
    for (const count of [10, 4, 3, 2, 1]) prisma.restaurant.count.mockResolvedValueOnce(count);

    const result = await service.list({ state: 'TRIAL', page: 2, pageSize: 3 });

    expect(adminRestaurantListResponseSchema.parse(result)).toEqual(result);
    expect(result).toMatchObject({
      total: 4,
      counts: { all: 10, trial: 4, active: 3, lapsed: 2, complimentary: 1 },
      data: [
        { state: 'TRIAL', staffCount: 4, owner: { name: 'John' } },
        { state: null, package: null, owner: null },
      ],
    });
    expect(prisma.restaurant.findMany.mock.calls[0][0]).toMatchObject({ skip: 3, take: 3 });
  });

  it('lists every module for an all-access package, marking grants', async () => {
    const { service, prisma } = setup();
    prisma.restaurant.findUnique.mockResolvedValue(row);
    const detail = await service.get(ID);
    expect(adminRestaurantDetailSchema.parse(detail)).toEqual(detail);
    expect(detail.entitlements).toHaveLength(ALL_FEATURES.length);
    expect(detail.entitlements.filter((entry) => entry.source === 'GRANT')).toEqual([
      { featureKey: 'waste', source: 'GRANT' },
    ]);
  });
});
