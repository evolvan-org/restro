import { Injectable } from '@nestjs/common';
import { Prisma } from '@rms/db';

import { PrismaService } from '../../common/database/prisma.service';

const refundSelect = {
  id: true,
  restaurantId: true,
  totalPaise: true,
  gatewayPaymentId: true,
  createdAt: true,
  capturedAt: true,
  refundDueAt: true,
  refundedAt: true,
  restaurant: { select: { name: true } },
  package: { select: { name: true } },
} satisfies Prisma.SubscriptionPaymentSelect;

export type RefundRecord = Prisma.SubscriptionPaymentGetPayload<{ select: typeof refundSelect }>;

@Injectable()
export class AdminRefundsRepository {
  constructor(private readonly prisma: PrismaService) {}

  transaction<T>(work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(work);
  }

  /** Every payment still owed a refund, oldest first. */
  findDue(): Promise<RefundRecord[]> {
    return this.prisma.subscriptionPayment.findMany({
      where: { refundDueAt: { not: null }, refundedAt: null },
      orderBy: { refundDueAt: 'asc' },
      select: refundSelect,
    });
  }

  find(tx: Prisma.TransactionClient, id: string): Promise<RefundRecord | null> {
    return tx.subscriptionPayment.findUnique({ where: { id }, select: refundSelect });
  }

  /** False when it isn't due a refund, or another admin marked it first. */
  async markRefunded(tx: Prisma.TransactionClient, id: string, refundedAt: Date): Promise<boolean> {
    const { count } = await tx.subscriptionPayment.updateMany({
      where: { id, refundDueAt: { not: null }, refundedAt: null },
      data: { refundedAt },
    });
    return count === 1;
  }
}
