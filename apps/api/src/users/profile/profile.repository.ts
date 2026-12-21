import { Injectable } from '@nestjs/common';
import { Prisma } from '@rms/db';

import { roleAccessSelect } from '../../common/auth/role-access';
import { PrismaService } from '../../common/database/prisma.service';

const profileSelect = {
  id: true,
  restaurantId: true,
  name: true,
  email: true,
  phone: true,
  status: true,
  emailVerifiedAt: true,
  mustChangePassword: true,
  // Only checked for presence (`hasApprovalPin`); never returned.
  approvalPinHash: true,
  tourCompletedAt: true,
  restaurant: {
    select: {
      onboardingCompletedAt: true,
      subscription: {
        select: {
          status: true,
          interval: true,
          trialEndsAt: true,
          currentPeriodEnd: true,
          pendingChangeAt: true,
          package: { select: { id: true, key: true, name: true, isAllAccess: true } },
          pendingPackage: { select: { id: true, key: true, name: true } },
        },
      },
      entitlements: { select: { featureKey: true } },
    },
  },
  role: { select: roleAccessSelect },
} satisfies Prisma.UserSelect;

const passwordSelect = {
  passwordHash: true,
  status: true,
} satisfies Prisma.UserSelect;

export type ProfileRecord = Prisma.UserGetPayload<{ select: typeof profileSelect }>;
export type PasswordRecord = Prisma.UserGetPayload<{ select: typeof passwordSelect }>;

@Injectable()
export class ProfileRepository {
  constructor(private readonly prisma: PrismaService) {}

  findById(userId: string): Promise<ProfileRecord | null> {
    return this.prisma.user.findUnique({
      where: { id: userId },
      select: profileSelect,
    });
  }

  updateById(userId: string, data: { name: string; phone: string | null }): Promise<ProfileRecord> {
    return this.prisma.user.update({
      where: { id: userId },
      data,
      select: profileSelect,
    });
  }

  /** Idempotent: keeps the first completion time. */
  async markTourCompleted(userId: string): Promise<void> {
    await this.prisma.user.updateMany({
      where: { id: userId, tourCompletedAt: null },
      data: { tourCompletedAt: new Date() },
    });
  }

  findPasswordById(userId: string): Promise<PasswordRecord | null> {
    return this.prisma.user.findUnique({
      where: { id: userId },
      select: passwordSelect,
    });
  }

  /** Stores the bcrypt hash of the manager approval PIN (REST-133). */
  async setApprovalPinHash(userId: string, restaurantId: string, pinHash: string): Promise<void> {
    await this.prisma.user.update({
      where: { id: userId, restaurantId },
      data: { approvalPinHash: pinHash },
    });
  }

  /**
   * Also bumps authVersion so every existing session, including a stolen one, stops working, and
   * retires a one-time password.
   */
  async updatePasswordById(userId: string, passwordHash: string): Promise<void> {
    await this.prisma.user.update({
      where: { id: userId },
      data: { passwordHash, authVersion: { increment: 1 }, mustChangePassword: false },
    });
  }
}
