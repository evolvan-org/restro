import { Injectable } from '@nestjs/common';
import { Prisma } from '@rms/db';

import { PrismaService } from '../../common/database/prisma.service';

const adminPackageSelect = {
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
  _count: { select: { subscriptions: true } },
} satisfies Prisma.PackageSelect;

export type AdminPackageRecord = Prisma.PackageGetPayload<{ select: typeof adminPackageSelect }>;

export interface PackageFields {
  name: string;
  description: string | null;
  monthlyPricePaise: number;
  annualPricePaise: number;
  isActive: boolean;
}

/** Writes only `packages` and `package_features`: restaurants keep the snapshot they bought. */
@Injectable()
export class AdminPackagesRepository {
  constructor(private readonly prisma: PrismaService) {}

  transaction<T>(work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(work);
  }

  findAll(): Promise<AdminPackageRecord[]> {
    return this.prisma.package.findMany({
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      select: adminPackageSelect,
    });
  }

  /** Locks the package row, so concurrent edits audit the right "before". */
  async findForUpdate(
    tx: Prisma.TransactionClient,
    id: string,
  ): Promise<AdminPackageRecord | null> {
    await tx.$queryRaw`SELECT id FROM packages WHERE id = ${id}::uuid FOR NO KEY UPDATE`;
    return tx.package.findUnique({ where: { id }, select: adminPackageSelect });
  }

  async keyExists(tx: Prisma.TransactionClient, key: string): Promise<boolean> {
    return (await tx.package.findUnique({ where: { key }, select: { id: true } })) !== null;
  }

  async nextSortOrder(tx: Prisma.TransactionClient): Promise<number> {
    const { _max } = await tx.package.aggregate({ _max: { sortOrder: true } });
    return (_max.sortOrder ?? 0) + 1;
  }

  create(
    tx: Prisma.TransactionClient,
    data: PackageFields & { key: string; sortOrder: number },
    features: readonly string[],
  ): Promise<AdminPackageRecord> {
    return tx.package.create({
      data: { ...data, features: { create: features.map((featureKey) => ({ featureKey })) } },
      select: adminPackageSelect,
    });
  }

  /** `features`, when given, replaces the whole list. */
  update(
    tx: Prisma.TransactionClient,
    id: string,
    data: Partial<PackageFields>,
    features: readonly string[] | undefined,
  ): Promise<AdminPackageRecord> {
    return tx.package.update({
      where: { id },
      data: {
        ...data,
        ...(features && {
          features: { deleteMany: {}, create: features.map((featureKey) => ({ featureKey })) },
        }),
      },
      select: adminPackageSelect,
    });
  }
}
