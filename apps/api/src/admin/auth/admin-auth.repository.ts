import { Injectable } from '@nestjs/common';
import { Prisma } from '@rms/db';

import { PrismaService } from '../../common/database/prisma.service';

const adminSelect = {
  id: true,
  name: true,
  email: true,
  role: true,
  status: true,
  authVersion: true,
} satisfies Prisma.PlatformAdminSelect;

const adminLoginSelect = {
  ...adminSelect,
  passwordHash: true,
} satisfies Prisma.PlatformAdminSelect;

export type AdminRecord = Prisma.PlatformAdminGetPayload<{ select: typeof adminSelect }>;
export type AdminLoginRecord = Prisma.PlatformAdminGetPayload<{ select: typeof adminLoginSelect }>;

@Injectable()
export class AdminAuthRepository {
  constructor(private readonly prisma: PrismaService) {}

  findById(id: string): Promise<AdminRecord | null> {
    return this.prisma.platformAdmin.findUnique({ where: { id }, select: adminSelect });
  }

  /** The only read that returns the password hash. */
  findForLogin(email: string): Promise<AdminLoginRecord | null> {
    return this.prisma.platformAdmin.findUnique({ where: { email }, select: adminLoginSelect });
  }

  async recordLogin(id: string, at: Date): Promise<void> {
    await this.prisma.platformAdmin.update({
      where: { id },
      data: { lastLoginAt: at },
      select: { id: true },
    });
  }
}
