import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { adminPackageCreateSchema, adminPackageWriteSchema } from '@rms/api-contract';
import type { Feature } from '@rms/entitlements';

import type { PrismaService } from '../../common/database/prisma.service';
import { AdminAuditRepository } from '../audit/admin-audit.repository';
import type { AdminActor } from '../auth/admin-request';
import { AdminPackagesRepository } from './admin-packages.repository';
import { AdminPackagesService } from './admin-packages.service';

const admin: AdminActor = { id: 'admin-1', name: 'Asha', email: 'a@x.test', role: 'SUPER_ADMIN' };

const gold = {
  id: 'gold-id',
  key: 'gold',
  name: 'Gold',
  description: null,
  sortOrder: 2,
  monthlyPricePaise: 149_900,
  annualPricePaise: 1_499_000,
  isAllAccess: false,
  isActive: true,
  features: [{ featureKey: 'waste' }],
  _count: { subscriptions: 2 },
};
const diamond = { ...gold, id: 'diamond-id', key: 'diamond', name: 'Diamond', isAllAccess: true };

/** Real repositories over a transaction that only knows the tables a package edit may touch. */
function setup(found: typeof gold | null, saved: typeof gold | null = found) {
  const tx = {
    $queryRaw: jest.fn().mockResolvedValue([]),
    package: {
      findUnique: jest.fn().mockResolvedValue(found),
      aggregate: jest.fn().mockResolvedValue({ _max: { sortOrder: 4 } }),
      create: jest.fn().mockResolvedValue(saved),
      update: jest.fn().mockResolvedValue(saved),
    },
    adminAuditLog: { create: jest.fn().mockResolvedValue({ id: 'audit-1' }) },
  };
  const prisma = {
    $transaction: (work: (client: typeof tx) => unknown) => work(tx),
  } as unknown as PrismaService;
  const service = new AdminPackagesService(
    new AdminPackagesRepository(prisma),
    new AdminAuditRepository(prisma),
  );
  return { tx, service };
}

describe('AdminPackagesService', () => {
  it('edits only the package and its features, and audits before and after', async () => {
    const updated = { ...gold, name: 'Gold+', features: [{ featureKey: 'margins' }] };
    // `tx` has no restaurantEntitlement or subscription table: touching one would throw.
    const { service, tx } = setup(gold, updated);

    const result = await service.update(admin, 'gold-id', { name: 'Gold+', features: ['margins'] });

    expect(result).toMatchObject({ name: 'Gold+', features: ['margins'], restaurantCount: 2 });
    expect(tx.package.update.mock.calls[0][0].data).toEqual({
      name: 'Gold+',
      features: { deleteMany: {}, create: [{ featureKey: 'margins' }] },
    });
    expect(tx.adminAuditLog.create.mock.calls[0][0].data).toMatchObject({
      adminId: 'admin-1',
      packageId: 'gold-id',
      action: 'PACKAGE_UPDATED',
      before: { name: 'Gold', features: ['waste'] },
      after: { name: 'Gold+', features: ['margins'] },
    });
  });

  it('does not audit a save that changes nothing', async () => {
    const { service, tx } = setup(gold);
    await service.update(admin, 'gold-id', { name: 'Gold' });
    expect(tx.adminAuditLog.create).not.toHaveBeenCalled();
  });

  it("keeps Diamond all-access: prices can change, modules can't", async () => {
    const { service, tx } = setup(diamond, { ...diamond, monthlyPricePaise: 1 });
    await expect(
      service.update(admin, 'diamond-id', { features: ['waste'] }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(tx.package.update).not.toHaveBeenCalled();

    await expect(
      service.update(admin, 'diamond-id', { monthlyPricePaise: 1 }),
    ).resolves.toMatchObject({ monthlyPricePaise: 1, isAllAccess: true });
    expect(adminPackageWriteSchema.safeParse({ isAllAccess: false }).success).toBe(false);
  });

  it('returns 404 for an unknown package', async () => {
    const { service } = setup(null);
    await expect(service.update(admin, 'nope', { name: 'X' })).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  describe('create', () => {
    const input = {
      name: 'Café Starter!',
      monthlyPricePaise: 100,
      annualPricePaise: 1000,
      features: ['waste' as Feature],
      isActive: false,
    };

    it('makes a non-all-access package with a key from its name, last in the list', async () => {
      const { service, tx } = setup(null, gold);
      await service.create(admin, input);
      const { data } = tx.package.create.mock.calls[0][0];
      expect(data).toMatchObject({ key: 'caf-starter', sortOrder: 5, isActive: false });
      expect(data).not.toHaveProperty('isAllAccess');
      expect(tx.adminAuditLog.create.mock.calls[0][0].data.action).toBe('PACKAGE_CREATED');
    });

    it('refuses a taken key, an unusable name and an unknown feature', async () => {
      await expect(
        setup(gold).service.create(admin, { ...input, key: 'gold' }),
      ).rejects.toBeInstanceOf(ConflictException);
      await expect(
        setup(null).service.create(admin, { ...input, name: 'गोल्ड' }),
      ).rejects.toBeInstanceOf(BadRequestException);
      await expect(
        setup(null).service.create(admin, { ...input, features: ['teleport' as Feature] }),
      ).rejects.toThrow('Unknown features: teleport');
      expect(adminPackageCreateSchema.safeParse({ ...input, features: ['teleport'] }).success).toBe(
        false,
      );
    });
  });
});
