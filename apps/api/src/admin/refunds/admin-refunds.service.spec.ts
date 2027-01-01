import type { ExecutionContext } from '@nestjs/common';
import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';

import type { PrismaService } from '../../common/database/prisma.service';
import { AdminAuditRepository } from '../audit/admin-audit.repository';
import type { AdminActor } from '../auth/admin-request';
import { AdminRoleGuard } from '../auth/admin-role.guard';
import { AdminRefundsController } from './admin-refunds.controller';
import { AdminRefundsRepository } from './admin-refunds.repository';
import { AdminRefundsService } from './admin-refunds.service';

const admin: AdminActor = { id: 'admin-1', name: 'Asha', email: 'a@x.test', role: 'SUPER_ADMIN' };
const AT = new Date('2026-12-23T06:00:00Z');
const payment = {
  id: 'payment-1',
  restaurantId: 'r1',
  totalPaise: 94_282,
  gatewayPaymentId: 'pay_1',
  createdAt: AT,
  capturedAt: AT,
  refundDueAt: AT as Date | null,
  refundedAt: null as Date | null,
  restaurant: { name: 'Spice Hub' },
  package: { name: 'Silver' },
};

function setup(row: typeof payment | null) {
  const due = () => Boolean(row?.refundDueAt && !row.refundedAt);
  const findMany = jest.fn(() => Promise.resolve(due() ? [row] : []));
  const audit = jest.fn().mockResolvedValue({ id: 'audit-1' });
  const tx = {
    subscriptionPayment: {
      findMany,
      findUnique: () => Promise.resolve(row),
      updateMany: ({ data }: { data: { refundedAt: Date } }) => {
        if (!due()) return Promise.resolve({ count: 0 });
        Object.assign(row ?? {}, data);
        return Promise.resolve({ count: 1 });
      },
    },
    adminAuditLog: { create: audit },
  };
  const prisma = {
    ...tx,
    $transaction: (work: (client: typeof tx) => unknown) => work(tx),
  } as unknown as PrismaService;
  const service = new AdminRefundsService(
    new AdminRefundsRepository(prisma),
    new AdminAuditRepository(prisma),
  );
  return { service, findMany, audit };
}

it('lists payments that are still due a refund, oldest first', async () => {
  const { service, findMany } = setup({ ...payment });
  await expect(service.list()).resolves.toEqual({
    data: [
      {
        id: 'payment-1',
        restaurantId: 'r1',
        restaurantName: 'Spice Hub',
        packageName: 'Silver',
        totalPaise: 94_282,
        gatewayPaymentId: 'pay_1',
        paidAt: AT.toISOString(),
        refundDueAt: AT.toISOString(),
      },
    ],
  });
  expect(findMany).toHaveBeenCalledWith(
    expect.objectContaining({
      where: { refundDueAt: { not: null }, refundedAt: null },
      orderBy: { refundDueAt: 'asc' },
    }),
  );
});

it('marks a payment once and audits it', async () => {
  const { service, audit } = setup({ ...payment });
  await expect(service.markRefunded(admin, 'payment-1')).resolves.toEqual({ data: [] });
  await expect(service.markRefunded(admin, 'payment-1')).rejects.toBeInstanceOf(ConflictException);
  expect(audit.mock.calls.map(([call]) => call.data)).toEqual([
    expect.objectContaining({
      adminId: 'admin-1',
      restaurantId: 'r1',
      action: 'PAYMENT_REFUNDED',
      after: expect.objectContaining({ gatewayPaymentId: 'pay_1', totalPaise: 94_282 }),
    }),
  ]);
});

it('refuses payments that are unknown or not due a refund', async () => {
  await expect(setup(null).service.markRefunded(admin, 'x')).rejects.toBeInstanceOf(
    NotFoundException,
  );
  const used = setup({ ...payment, refundDueAt: null });
  await expect(used.service.markRefunded(admin, 'payment-1')).rejects.toBeInstanceOf(
    ConflictException,
  );
  expect(used.audit).not.toHaveBeenCalled();
});

it('is read-only for support admins', () => {
  const guard = new AdminRoleGuard(new Reflector());
  const context = (handler: 'list' | 'markRefunded') =>
    ({
      getHandler: () => AdminRefundsController.prototype[handler],
      getClass: () => AdminRefundsController,
      switchToHttp: () => ({ getRequest: () => ({ admin: { ...admin, role: 'SUPPORT' } }) }),
    }) as unknown as ExecutionContext;
  expect(guard.canActivate(context('list'))).toBe(true);
  expect(() => guard.canActivate(context('markRefunded'))).toThrow(ForbiddenException);
});
