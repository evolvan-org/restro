import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { adminEntitlementChangeSchema, adminSubscriptionChangeSchema } from '@rms/api-contract';

import type { PrismaService } from '../../common/database/prisma.service';
import { EntitlementsRepository } from '../../entitlements/entitlements.repository';
import { AdminAuditRepository } from '../audit/admin-audit.repository';
import type { AdminActor } from '../auth/admin-request';
import type { AdminRestaurantsService } from '../restaurants/admin-restaurants.service';
import { AdminSubscriptionsRepository } from './admin-subscriptions.repository';
import { AdminSubscriptionsService } from './admin-subscriptions.service';

const admin: AdminActor = { id: 'admin-1', name: 'Asha', email: 'a@x.test', role: 'SUPER_ADMIN' };
const GOLD = {
  id: 'gold-id',
  key: 'gold',
  name: 'Gold',
  monthlyPricePaise: 149_900,
  annualPricePaise: 1_499_000,
};
const FUTURE = new Date('2099-01-01T00:00:00Z');
const CHOSEN = new Date('2026-12-01T00:00:00Z');
const reason = 'Demo for chain owner';

const trial = {
  status: 'TRIALING',
  interval: null,
  pricePaise: null,
  trialEndsAt: FUTURE,
  currentPeriodEnd: null,
  graceUntil: null as Date | null,
  planChosenAt: CHOSEN as Date | null,
  pendingChangeAt: null,
  package: { key: 'diamond', name: 'Diamond', isAllAccess: true },
  pendingPackage: null as { key: string; name: string } | null,
};
const onGold = {
  ...trial,
  status: 'ACTIVE',
  trialEndsAt: null,
  currentPeriodEnd: FUTURE,
  package: { key: 'gold', name: 'Gold', isAllAccess: false },
};

type Plan = { subscription: object | null; entitlements: object[] };

function setup(plan: Plan | null) {
  const tx = {
    $queryRaw: jest.fn().mockResolvedValue([]),
    restaurant: { findUnique: jest.fn().mockResolvedValue(plan) },
    package: { findUnique: jest.fn().mockResolvedValue(GOLD) },
    packageFeature: {
      findMany: jest.fn().mockResolvedValue([{ featureKey: 'waste' }, { featureKey: 'margins' }]),
    },
    restaurantSubscription: {
      upsert: jest.fn().mockResolvedValue({}),
      update: jest.fn().mockResolvedValue({}),
    },
    restaurantEntitlement: {
      deleteMany: jest.fn().mockResolvedValue({}),
      createMany: jest.fn().mockResolvedValue({}),
      upsert: jest.fn().mockResolvedValue({}),
      delete: jest.fn().mockResolvedValue({}),
    },
    subscriptionMandate: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    adminAuditLog: { create: jest.fn().mockResolvedValue({}) },
  };
  const prisma = {
    $transaction: (work: (client: typeof tx) => unknown) => work(tx),
  } as unknown as PrismaService;
  const restaurants = { get: jest.fn().mockResolvedValue({ id: 'r1' }) };
  const service = new AdminSubscriptionsService(
    new AdminSubscriptionsRepository(prisma),
    new EntitlementsRepository(prisma),
    new AdminAuditRepository(prisma),
    restaurants as unknown as AdminRestaurantsService,
  );
  const audited = () => tx.adminAuditLog.create.mock.calls.map(([call]) => call.data);
  return { tx, service, audited };
}

describe('changing the package', () => {
  const change = { packageId: 'gold-id', interval: 'ANNUAL' as const, reason };

  it('now: locks the price, snapshots the current modules and audits', async () => {
    const { service, tx, audited } = setup({ subscription: trial, entitlements: [] });
    await service.changeSubscription(admin, 'r1', change);

    expect(tx.restaurantSubscription.upsert.mock.calls[0][0].update).toMatchObject({
      packageId: 'gold-id',
      status: 'ACTIVE',
      interval: 'ANNUAL',
      pricePaise: 1_499_000,
      trialEndsAt: null,
      currentPeriodEnd: FUTURE,
      pendingPackageId: null,
    });
    // Only package rows are replaced: grants stay.
    expect(tx.restaurantEntitlement.deleteMany).toHaveBeenCalledWith({
      where: { restaurantId: 'r1', source: 'PACKAGE' },
    });
    expect(tx.restaurantEntitlement.createMany.mock.calls[0][0].data).toEqual([
      { restaurantId: 'r1', featureKey: 'waste', source: 'PACKAGE' },
      { restaurantId: 'r1', featureKey: 'margins', source: 'PACKAGE' },
    ]);
    expect(audited()).toEqual([
      expect.objectContaining({
        adminId: 'admin-1',
        restaurantId: 'r1',
        action: 'SUBSCRIPTION_CHANGED',
        reason,
        before: expect.objectContaining({ packageKey: 'diamond', status: 'TRIALING' }),
        after: expect.objectContaining({ packageKey: 'gold', pricePaise: 1_499_000 }),
      }),
    ]);
  });

  it.each(['NOW', 'TERM_END'] as const)('stops auto-debit (%s)', async (effective) => {
    const paying = { ...onGold, graceUntil: FUTURE };
    const { service, tx } = setup({ subscription: paying, entitlements: [] });
    await service.changeSubscription(admin, 'r1', { ...change, effective });
    expect(tx.subscriptionMandate.updateMany).toHaveBeenCalledWith({
      where: { restaurantId: 'r1', status: { in: expect.arrayContaining(['ACTIVE', 'PENDING']) } },
      data: { status: 'CANCELLED' },
    });
    const { upsert, update } = tx.restaurantSubscription;
    const saved = upsert.mock.calls[0]?.[0].update ?? update.mock.calls[0]?.[0].data;
    expect(saved).toMatchObject({ graceUntil: null });
  });

  it('at term end: only records the pending package', async () => {
    const { service, tx, audited } = setup({ subscription: onGold, entitlements: [] });
    await service.changeSubscription(admin, 'r1', { ...change, effective: 'TERM_END' });
    expect(tx.restaurantSubscription.update.mock.calls[0][0].data).toEqual({
      pendingPackageId: 'gold-id',
      pendingChangeAt: FUTURE,
      graceUntil: null,
      planChosenAt: CHOSEN,
    });
    expect(tx.restaurantSubscription.upsert).not.toHaveBeenCalled();
    expect(tx.restaurantEntitlement.deleteMany).not.toHaveBeenCalled();
    expect(audited()[0].after).toMatchObject({ effective: 'TERM_END', interval: 'ANNUAL' });
  });

  it.each([
    ['no plan yet', null],
    ['a trial it never picked', { ...trial, planChosenAt: null }],
  ])('counts as the plan choice for a restaurant in setup with %s', async (_name, subscription) => {
    const { service, tx } = setup({ subscription, entitlements: [] });
    await service.changeSubscription(admin, 'r1', change);
    const { create, update } = tx.restaurantSubscription.upsert.mock.calls[0][0];
    expect(create.planChosenAt).toEqual(expect.any(Date));
    expect(update.planChosenAt).toEqual(expect.any(Date));
  });

  it('keeps the date the restaurant picked its plan', async () => {
    const { service, tx } = setup({ subscription: trial, entitlements: [] });
    await service.changeSubscription(admin, 'r1', change);
    expect(tx.restaurantSubscription.upsert.mock.calls[0][0].update.planChosenAt).toBe(CHOSEN);
  });

  it('refuses term end without an end date, a past end date and unknown ids', async () => {
    const complimentary = { ...trial, status: 'COMPLIMENTARY', trialEndsAt: null };
    await expect(
      setup({ subscription: complimentary, entitlements: [] }).service.changeSubscription(
        admin,
        'r1',
        { ...change, effective: 'TERM_END' },
      ),
    ).rejects.toBeInstanceOf(ConflictException);

    const past = setup({ subscription: trial, entitlements: [] });
    await expect(
      past.service.changeSubscription(admin, 'r1', {
        ...change,
        currentPeriodEnd: '2020-01-01T00:00:00Z',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(past.tx.restaurantSubscription.upsert).not.toHaveBeenCalled();

    await expect(
      setup(null).service.changeSubscription(admin, 'r1', change),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('extending', () => {
  it('moves the trial end and a waiting package change with it', async () => {
    const { service, tx, audited } = setup({
      subscription: { ...trial, pendingPackage: { key: 'gold', name: 'Gold' } },
      entitlements: [],
    });
    await service.changeSubscription(admin, 'r1', { extendTrialDays: 7, reason });
    const end = new Date('2099-01-08T00:00:00Z');
    expect(tx.restaurantSubscription.update.mock.calls[0][0].data).toEqual({
      status: 'TRIALING',
      trialEndsAt: end,
      pendingChangeAt: end,
    });
    expect(audited()).toEqual([
      expect.objectContaining({
        action: 'TRIAL_EXTENDED',
        reason,
        after: { days: 7, status: 'TRIALING', endsAt: end.toISOString() },
      }),
    ]);
  });

  it('refuses a restaurant with nothing to extend', async () => {
    const { service, audited } = setup({ subscription: null, entitlements: [] });
    await expect(
      service.changeSubscription(admin, 'r1', { extendTrialDays: 7, reason }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(audited()).toEqual([]);
  });
});

describe('granting and revoking a module', () => {
  const withWaste = {
    subscription: onGold,
    entitlements: [{ featureKey: 'waste', source: 'PACKAGE' }],
  };

  it('grants as a GRANT row and audits', async () => {
    const { service, tx, audited } = setup(withWaste);
    await service.changeEntitlement(admin, 'r1', { featureKey: 'whatsapp', enabled: true, reason });
    expect(tx.restaurantEntitlement.upsert.mock.calls[0][0]).toMatchObject({
      create: { restaurantId: 'r1', featureKey: 'whatsapp', source: 'GRANT' },
      update: { source: 'GRANT' },
    });
    expect(audited()[0]).toMatchObject({ action: 'ENTITLEMENT_GRANTED', reason });
  });

  it('revokes by deleting the row and audits', async () => {
    const { service, tx, audited } = setup(withWaste);
    await service.changeEntitlement(admin, 'r1', { featureKey: 'waste', enabled: false, reason });
    expect(tx.restaurantEntitlement.delete.mock.calls[0][0].where).toEqual({
      restaurantId_featureKey: { restaurantId: 'r1', featureKey: 'waste' },
    });
    expect(audited()[0]).toMatchObject({
      action: 'ENTITLEMENT_REVOKED',
      before: { featureKey: 'waste', source: 'PACKAGE' },
    });
  });

  it.each([
    ['revoking on all-access', { ...withWaste, subscription: trial }, 'waste', false],
    ['revoking a module it does not have', withWaste, 'whatsapp', false],
    [
      'granting twice',
      { ...withWaste, entitlements: [{ featureKey: 'waste', source: 'GRANT' }] },
      'waste',
      true,
    ],
    ['no subscription', { subscription: null, entitlements: [] }, 'waste', true],
  ] as const)('refuses %s', async (_name, plan, featureKey, enabled) => {
    const { service, audited } = setup(plan as unknown as Plan);
    await expect(
      service.changeEntitlement(admin, 'r1', { featureKey, enabled, reason }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(audited()).toEqual([]);
  });
});

describe('override requests', () => {
  const packageId = '11111111-1111-4111-8111-111111111111';

  it.each([
    ['a package change', { packageId, interval: 'MONTHLY', reason }, true],
    ['an extension', { extendTrialDays: 7, reason }, true],
    ['no reason', { extendTrialDays: 7 }, false],
    ['a blank reason', { extendTrialDays: 7, reason: '     ' }, false],
    ['both at once', { packageId, interval: 'MONTHLY', extendTrialDays: 7, reason }, false],
    ['neither', { reason }, false],
    ['a package without a term', { packageId, reason }, false],
    ['too many days', { extendTrialDays: 91, reason }, false],
    ['an extension with an interval', { extendTrialDays: 7, interval: 'MONTHLY', reason }, false],
  ])('%s', (_name, body, valid) => {
    expect(adminSubscriptionChangeSchema.safeParse(body).success).toBe(valid);
  });

  it('needs a reason to grant or revoke', () => {
    const body = { featureKey: 'waste', enabled: true };
    expect(adminEntitlementChangeSchema.safeParse(body).success).toBe(false);
    expect(adminEntitlementChangeSchema.safeParse({ ...body, reason }).success).toBe(true);
  });
});
