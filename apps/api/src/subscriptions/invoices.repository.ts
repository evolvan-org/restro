import { Injectable } from '@nestjs/common';
import { Prisma } from '@rms/db';

import { PrismaService } from '../common/database/prisma.service';
import { contactSelect, SET_UP } from './subscriptions.repository';

const invoiceSelect = {
  id: true,
  restaurantId: true,
  number: true,
  packageId: true,
  packageName: true,
  kind: true,
  interval: true,
  status: true,
  pricePaise: true,
  amountPaise: true,
  gstPaise: true,
  totalPaise: true,
  periodStart: true,
  periodEnd: true,
  issuedAt: true,
  dueAt: true,
  paidAt: true,
  cancelledAt: true,
  cancelReason: true,
  buyerName: true,
  buyerAddress: true,
  buyerGstin: true,
  sellerName: true,
  sellerAddress: true,
  sellerGstin: true,
  sacCode: true,
  payments: {
    where: { failedAt: { not: null } },
    orderBy: { failedAt: 'desc' },
    select: { failedAt: true, failureReason: true },
  },
} satisfies Prisma.SubscriptionInvoiceSelect;

export type InvoiceRecord = Prisma.SubscriptionInvoiceGetPayload<{ select: typeof invoiceSelect }>;
export type NewInvoice = Omit<Prisma.SubscriptionInvoiceUncheckedCreateInput, 'number'>;

const openWithContactSelect = {
  ...invoiceSelect,
  restaurant: { select: contactSelect },
} satisfies Prisma.SubscriptionInvoiceSelect;
export type OpenInvoiceRecord = Prisma.SubscriptionInvoiceGetPayload<{
  select: typeof openWithContactSelect;
}>;

@Injectable()
export class InvoicesRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** Takes the next number of the financial year; the counter row stays locked until commit. */
  async create(
    tx: Prisma.TransactionClient,
    financialYear: string,
    data: NewInvoice,
  ): Promise<InvoiceRecord> {
    const { lastNumber } = await tx.subscriptionInvoiceCounter.upsert({
      where: { financialYear },
      create: { financialYear, lastNumber: 1 },
      update: { lastNumber: { increment: 1 } },
    });
    const number = `RST/${financialYear}/${String(lastNumber).padStart(6, '0')}`;
    return tx.subscriptionInvoice.create({ data: { ...data, number }, select: invoiceSelect });
  }

  findBuyer(
    tx: Prisma.TransactionClient,
    restaurantId: string,
  ): Promise<{ name: string; address: string | null; gstNumber: string | null }> {
    return tx.restaurant.findUniqueOrThrow({
      where: { id: restaurantId },
      select: { name: true, address: true, gstNumber: true },
    });
  }

  findOpen(
    restaurantId: string,
    tx: Prisma.TransactionClient = this.prisma,
  ): Promise<InvoiceRecord | null> {
    return tx.subscriptionInvoice.findFirst({
      where: { restaurantId, status: 'OPEN' },
      select: invoiceSelect,
    });
  }

  /** The invoice already issued for the term that starts at `periodStart`. */
  async existsForPeriod(
    tx: Prisma.TransactionClient,
    restaurantId: string,
    periodStart: Date,
  ): Promise<boolean> {
    const count = await tx.subscriptionInvoice.count({
      where: {
        restaurantId,
        periodStart,
        status: { not: 'CANCELLED' },
        kind: { not: 'UPGRADE' },
      },
    });
    return count > 0;
  }

  list(restaurantId: string): Promise<InvoiceRecord[]> {
    return this.prisma.subscriptionInvoice.findMany({
      where: { restaurantId },
      orderBy: [{ issuedAt: 'desc' }, { number: 'desc' }],
      select: invoiceSelect,
    });
  }

  find(restaurantId: string, id: string): Promise<InvoiceRecord | null> {
    return this.prisma.subscriptionInvoice.findFirst({
      where: { id, restaurantId },
      select: invoiceSelect,
    });
  }

  async markPaid(tx: Prisma.TransactionClient, id: string, paidAt: Date): Promise<void> {
    await tx.subscriptionInvoice.update({
      where: { id, status: 'OPEN' },
      data: { status: 'PAID', paidAt },
      select: { id: true },
    });
  }

  async cancel(
    tx: Prisma.TransactionClient,
    id: string,
    cancelReason: string,
    cancelledAt: Date,
  ): Promise<void> {
    await tx.subscriptionInvoice.update({
      where: { id, status: 'OPEN' },
      data: { status: 'CANCELLED', cancelReason, cancelledAt },
      select: { id: true },
    });
  }

  /**
   * Not tenant-scoped: restaurants whose trial or term ended since `endedAfter`. The caller checks
   * each one again under its lock. `restaurantId` narrows it to one of them.
   */
  async findToBill(now: Date, endedAfter: Date, restaurantId?: string): Promise<string[]> {
    const ended = { gt: endedAfter, lte: now };
    const rows = await this.prisma.restaurantSubscription.findMany({
      where: {
        restaurantId,
        restaurant: SET_UP,
        OR: [
          { status: 'TRIALING', trialEndsAt: ended },
          { status: 'ACTIVE', currentPeriodEnd: ended },
        ],
      },
      select: { restaurantId: true },
    });
    return rows.map((row) => row.restaurantId);
  }

  /** Not tenant-scoped: every unpaid invoice, with the owners to remind. */
  findAllOpen(): Promise<OpenInvoiceRecord[]> {
    return this.prisma.subscriptionInvoice.findMany({
      where: { status: 'OPEN' },
      orderBy: { issuedAt: 'asc' },
      select: openWithContactSelect,
    });
  }
}
