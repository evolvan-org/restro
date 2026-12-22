import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  type AdminPackage,
  type AdminPackageCreate,
  adminPackageKeySchema,
  type AdminPackageListResponse,
  type AdminPackageWrite,
} from '@rms/api-contract';
import { isFeature, resolveFeatures } from '@rms/entitlements';

import { AdminAuditRepository } from '../audit/admin-audit.repository';
import type { AdminActor } from '../auth/admin-request';
import { type AdminPackageRecord, AdminPackagesRepository } from './admin-packages.repository';

@Injectable()
export class AdminPackagesService {
  constructor(
    private readonly repository: AdminPackagesRepository,
    private readonly audit: AdminAuditRepository,
  ) {}

  /** Every package, including inactive ones. */
  async list(): Promise<AdminPackageListResponse> {
    return { data: (await this.repository.findAll()).map(toAdminPackage) };
  }

  /** Admin-made packages are never all-access; only the seeded Diamond is. */
  async create(admin: AdminActor, input: AdminPackageCreate): Promise<AdminPackage> {
    const { key: requestedKey, features, description, ...fields } = input;
    assertKnownFeatures(features);
    const key = requestedKey ?? keyFromName(input.name);

    return this.repository.transaction(async (tx) => {
      if (await this.repository.keyExists(tx, key)) {
        throw new ConflictException(`A package with the key "${key}" already exists`);
      }
      const created = await this.repository.create(
        tx,
        {
          ...fields,
          description: description || null,
          key,
          sortOrder: await this.repository.nextSortOrder(tx),
        },
        features,
      );
      await this.audit.append(tx, {
        adminId: admin.id,
        packageId: created.id,
        action: 'PACKAGE_CREATED',
        after: auditSnapshot(created),
      });
      return toAdminPackage(created);
    });
  }

  /** Changes the template for new subscribers; existing restaurants keep their snapshot. */
  async update(admin: AdminActor, id: string, input: AdminPackageWrite): Promise<AdminPackage> {
    const { features, description, ...fields } = input;
    if (features) assertKnownFeatures(features);

    return this.repository.transaction(async (tx) => {
      const current = await this.repository.findForUpdate(tx, id);
      if (!current) throw new NotFoundException('Package not found');
      if (current.isAllAccess && features) {
        throw new ConflictException(
          `${current.name} includes every module, so its modules can't be edited`,
        );
      }

      const updated = await this.repository.update(
        tx,
        id,
        { ...fields, ...(description !== undefined && { description: description || null }) },
        features,
      );
      const before = auditSnapshot(current);
      const after = auditSnapshot(updated);
      // Saving the editor without changes leaves no trace in the audit log.
      if (JSON.stringify(before) !== JSON.stringify(after)) {
        await this.audit.append(tx, {
          adminId: admin.id,
          packageId: id,
          action: 'PACKAGE_UPDATED',
          before,
          after,
        });
      }
      return toAdminPackage(updated);
    });
  }
}

/** The request schema checks this too; the service doesn't rely on its callers for it. */
function assertKnownFeatures(features: readonly string[]): void {
  const unknown = features.filter((key) => !isFeature(key));
  if (unknown.length) throw new BadRequestException(`Unknown features: ${unknown.join(', ')}`);
}

function keyFromName(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 30)
    .replace(/^-+|-+$/g, '');
  const parsed = adminPackageKeySchema.safeParse(slug);
  if (!parsed.success) {
    throw new BadRequestException("Couldn't make a key from this name. Send a `key` as well.");
  }
  return parsed.data;
}

function auditSnapshot(record: AdminPackageRecord): {
  name: string;
  description: string | null;
  monthlyPricePaise: number;
  annualPricePaise: number;
  isActive: boolean;
  features: string[];
} {
  return {
    name: record.name,
    description: record.description,
    monthlyPricePaise: record.monthlyPricePaise,
    annualPricePaise: record.annualPricePaise,
    isActive: record.isActive,
    features: record.features.map((feature) => feature.featureKey).sort(),
  };
}

function toAdminPackage({ features, _count, ...pkg }: AdminPackageRecord): AdminPackage {
  return {
    ...pkg,
    features: resolveFeatures({
      isAllAccess: pkg.isAllAccess,
      keys: features.map((feature) => feature.featureKey),
    }),
    restaurantCount: _count.subscriptions,
  };
}
