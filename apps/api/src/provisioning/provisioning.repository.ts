import { Injectable } from '@nestjs/common';
import {
  BILL_CANCELLATION_REASONS,
  Prisma,
  SERVICE_PERIODS,
  SYSTEM_TABLE_STATUSES,
  VOID_REASONS,
  WASTE_REASONS,
} from '@rms/db';
import { TRIAL_DAYS } from '@rms/entitlements';
import { ALL_ROLES, Role, ROLE_DESCRIPTIONS, ROLE_PERMISSIONS } from '@rms/permissions';

import { PrismaService } from '../common/database/prisma.service';

/** Everything needed to stand up a brand-new tenant and its owner. */
export type ProvisionOwnerInput = {
  restaurantName: string;
  owner: {
    name: string;
    email: string;
    phone: string;
    passwordHash: string;
    /** Consent to WhatsApp updates at `phone`. */
    waOptIn: boolean;
  };
  /** Runs first inside the transaction; returns when the owner's phone was verified. */
  verifyPhone: (tx: Prisma.TransactionClient) => Promise<Date>;
};

export type ProvisionOwnerResult = {
  restaurantId: string;
  userId: string;
  roleId: string;
};

@Injectable()
export class ProvisioningRepository {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Case-insensitive global lookup — email uniqueness for owner signup is
   * enforced across all tenants at the application layer (the DB constraint is
   * only per-tenant, `@@unique([restaurantId, email])`).
   */
  async emailExists(email: string): Promise<boolean> {
    const existing = await this.prisma.user.findFirst({
      where: { email: { equals: email, mode: 'insensitive' } },
      select: { id: true },
    });

    return existing !== null;
  }

  /**
   * Provisions a restaurant, seeds the system roles (with their permissions)
   * from `@rms/permissions`, the system table statuses and cancellation reasons
   * the floor and billing code depend on, an empty onboarding draft, and creates
   * the signing-up user with the OWNER role, plus a 14-day Diamond trial — all in a single transaction so a
   * failure part-way leaves nothing behind (AC4).
   */
  provisionOwner(input: ProvisionOwnerInput): Promise<ProvisionOwnerResult> {
    return this.prisma.$transaction(async (tx) => {
      const phoneVerifiedAt = await input.verifyPhone(tx);
      const restaurant = await tx.restaurant.create({
        data: { name: input.restaurantName },
        select: { id: true },
      });

      // New signups start on a Diamond trial, created atomically with the restaurant.
      const diamond = await tx.package.findUniqueOrThrow({
        where: { key: 'diamond' },
        select: { id: true },
      });
      await tx.restaurantSubscription.create({
        data: {
          restaurantId: restaurant.id,
          packageId: diamond.id,
          status: 'TRIALING',
          trialEndsAt: new Date(Date.now() + TRIAL_DAYS * 24 * 60 * 60 * 1000),
        },
      });

      let ownerRoleId: string | undefined;

      for (const role of ALL_ROLES) {
        const created = await tx.role.create({
          data: {
            restaurantId: restaurant.id,
            name: role,
            description: ROLE_DESCRIPTIONS[role],
            isSystem: true,
            isOwner: role === Role.OWNER,
          },
          select: { id: true },
        });

        // The Owner role bypasses permission checks via its flag and carries no rows.
        const permissions = role === Role.OWNER ? [] : ROLE_PERMISSIONS[role];
        if (permissions.length > 0) {
          await tx.rolePermission.createMany({
            data: permissions.map((permissionKey): Prisma.RolePermissionCreateManyInput => ({
              roleId: created.id,
              permissionKey,
            })),
          });
        }

        if (role === Role.OWNER) {
          ownerRoleId = created.id;
        }
      }

      await tx.tableStatus.createMany({
        data: SYSTEM_TABLE_STATUSES.map((status, sortOrder) => ({
          ...status,
          restaurantId: restaurant.id,
          sortOrder,
          isSystem: true,
        })),
      });
      await tx.billCancellationReason.createMany({
        data: BILL_CANCELLATION_REASONS.map((reason, sortOrder) => ({
          ...reason,
          restaurantId: restaurant.id,
          sortOrder,
        })),
      });
      await tx.wasteReason.createMany({
        data: WASTE_REASONS.map((reason, sortOrder) => ({
          ...reason,
          restaurantId: restaurant.id,
          sortOrder,
          isSystem: true,
        })),
      });
      await tx.voidReason.createMany({
        data: VOID_REASONS.map((reason) => ({
          ...reason,
          restaurantId: restaurant.id,
          isSystem: true,
        })),
      });
      await tx.servicePeriod.createMany({
        data: SERVICE_PERIODS.map((period) => ({ ...period, restaurantId: restaurant.id })),
      });
      await tx.onboardingDraft.create({ data: { restaurantId: restaurant.id } });

      // ALL_ROLES always contains OWNER; this guards against a policy regression.
      if (!ownerRoleId) {
        throw new Error('OWNER role is missing from @rms/permissions role definitions');
      }

      const user = await tx.user.create({
        data: {
          restaurantId: restaurant.id,
          roleId: ownerRoleId,
          name: input.owner.name,
          email: input.owner.email,
          phone: input.owner.phone,
          phoneVerifiedAt,
          // The phone verified at sign-up is also the owner's WhatsApp number (welcome message,
          // Profile), so onboarding doesn't ask for it again.
          waPhone: input.owner.phone,
          waPhoneVerifiedAt: phoneVerifiedAt,
          waOptIn: input.owner.waOptIn,
          passwordHash: input.owner.passwordHash,
        },
        select: { id: true },
      });

      return {
        restaurantId: restaurant.id,
        userId: user.id,
        roleId: ownerRoleId,
      };
    });
  }
}
