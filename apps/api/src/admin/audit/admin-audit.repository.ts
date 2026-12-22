import { Injectable } from '@nestjs/common';
import { type AdminAuditAction, Prisma } from '@rms/db';

import { PrismaService } from '../../common/database/prisma.service';

const auditSelect = {
  id: true,
  action: true,
  reason: true,
  before: true,
  after: true,
  createdAt: true,
  admin: { select: { name: true } },
} satisfies Prisma.AdminAuditLogSelect;

export type AdminAuditRecord = Prisma.AdminAuditLogGetPayload<{ select: typeof auditSelect }>;

export interface AdminAuditInput {
  adminId: string;
  action: AdminAuditAction;
  restaurantId?: string;
  packageId?: string;
  reason?: string;
  before?: Prisma.InputJsonObject;
  after: Prisma.InputJsonObject;
}

/** Append-only: there is deliberately no update or delete. */
@Injectable()
export class AdminAuditRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** Takes the change's transaction, so a change is never saved without its audit row. */
  async append(tx: Prisma.TransactionClient, entry: AdminAuditInput): Promise<void> {
    await tx.adminAuditLog.create({ data: entry, select: { id: true } });
  }

  listForRestaurant(restaurantId: string, take: number): Promise<AdminAuditRecord[]> {
    return this.prisma.adminAuditLog.findMany({
      where: { restaurantId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take,
      select: auditSelect,
    });
  }
}
