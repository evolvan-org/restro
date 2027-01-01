import { Injectable } from '@nestjs/common';
import { Prisma } from '@rms/db';

import { planAccessSelect } from '../common/auth/plan-access';
import { subscriptionSummarySelect } from '../common/auth/subscription-summary';
import { PrismaService } from '../common/database/prisma.service';
import type { CheckoutBasis } from './subscription-settlement';

const packageSelect = {
  id: true,
  key: true,
  name: true,
  sortOrder: true,
  isActive: true,
  monthlyPricePaise: true,
  annualPricePaise: true,
} satisfies Prisma.PackageSelect;

const subscriptionSelect = {
  ...subscriptionSummarySelect,
  pricePaise: true,
  currentPeriodStart: true,
  pendingPackageId: true,
  planChosenAt: true,
  billingDay: true,
  package: { select: packageSelect },
} satisfies Prisma.RestaurantSubscriptionSelect;

const paymentSelect = {
  id: true,
  restaurantId: true,
  kind: true,
  status: true,
  interval: true,
  pricePaise: true,
  amountPaise: true,
  gstPaise: true,
  totalPaise: true,
  provider: true,
  gatewayOrderId: true,
  gatewayPaymentId: true,
  periodStart: true,
  periodEnd: true,
  createdAt: true,
  capturedAt: true,
  baseStatus: true,
  basePackageId: true,
  basePricePaise: true,
  basePeriodEnd: true,
  refundDueAt: true,
  refundedAt: true,
  package: { select: { id: true, name: true, sortOrder: true } },
} satisfies Prisma.SubscriptionPaymentSelect;

export const contactSelect = {
  id: true,
  name: true,
  timezone: true,
  users: {
    where: { status: 'ACTIVE', role: { isOwner: true } },
    orderBy: { createdAt: 'asc' },
    select: { id: true, name: true, email: true, phone: true },
  },
} satisfies Prisma.RestaurantSelect;

const expiringSelect = {
  ...planAccessSelect,
  package: { select: { name: true } },
  restaurant: { select: { ...contactSelect, dayClosingCutoffMinute: true } },
} satisfies Prisma.RestaurantSubscriptionSelect;

export type PackageRecord = Prisma.PackageGetPayload<{ select: typeof packageSelect }>;
export type SubscriptionRecord = Prisma.RestaurantSubscriptionGetPayload<{
  select: typeof subscriptionSelect;
}>;
export type PaymentRecord = Prisma.SubscriptionPaymentGetPayload<{ select: typeof paymentSelect }>;
export type ContactRecord = Prisma.RestaurantGetPayload<{ select: typeof contactSelect }>;
export type ExpiringRecord = Prisma.RestaurantSubscriptionGetPayload<{
  select: typeof expiringSelect;
}>;

const PAYMENT_HISTORY_LIMIT = 50;
const RECONCILE_BATCH = 100;
/** Restaurants still in setup hear nothing about their plan yet. */
export const SET_UP = { status: 'ACTIVE', onboardingCompletedAt: { not: null } } as const;

@Injectable()
export class SubscriptionsRepository {
  constructor(private readonly prisma: PrismaService) {}

  transaction<T>(work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(work);
  }

  /** The same row lock the Master Admin's plan overrides take, so changes run one after another. */
  async lockRestaurant(tx: Prisma.TransactionClient, restaurantId: string): Promise<void> {
    await tx.$queryRaw`SELECT id FROM restaurants WHERE id = ${restaurantId}::uuid FOR NO KEY UPDATE`;
  }

  findByRestaurant(
    restaurantId: string,
    tx: Prisma.TransactionClient = this.prisma,
  ): Promise<SubscriptionRecord | null> {
    return tx.restaurantSubscription.findUnique({
      where: { restaurantId },
      select: subscriptionSelect,
    });
  }

  findPackage(
    id: string,
    tx: Prisma.TransactionClient = this.prisma,
  ): Promise<PackageRecord | null> {
    return tx.package.findUnique({ where: { id }, select: packageSelect });
  }

  createPayment(data: Prisma.SubscriptionPaymentUncheckedCreateInput): Promise<PaymentRecord> {
    return this.prisma.subscriptionPayment.create({ data, select: paymentSelect });
  }

  /** An open checkout for exactly the same purchase, so reopening the dialog reuses its order. */
  findOpenPayment(
    match: Pick<
      Prisma.SubscriptionPaymentUncheckedCreateInput,
      'restaurantId' | 'packageId' | 'interval' | 'kind' | 'pricePaise' | 'totalPaise' | 'provider'
    > &
      CheckoutBasis,
    createdAfter: Date,
  ): Promise<PaymentRecord | null> {
    return this.prisma.subscriptionPayment.findFirst({
      where: { ...match, status: 'CREATED', createdAt: { gt: createdAfter } },
      orderBy: { createdAt: 'desc' },
      select: paymentSelect,
    });
  }

  findPayment(restaurantId: string, id: string): Promise<PaymentRecord | null> {
    return this.prisma.subscriptionPayment.findFirst({
      where: { id, restaurantId },
      select: paymentSelect,
    });
  }

  /** Not tenant-scoped: the payment webhook and reconciler only know the gateway's order. */
  findPaymentByOrder(gatewayOrderId: string): Promise<PaymentRecord | null> {
    return this.prisma.subscriptionPayment.findUnique({
      where: { gatewayOrderId },
      select: paymentSelect,
    });
  }

  /** Not tenant-scoped: settlement starts from an ID its caller already looked up. */
  findPaymentById(id: string): Promise<PaymentRecord | null> {
    return this.prisma.subscriptionPayment.findUnique({ where: { id }, select: paymentSelect });
  }

  /**
   * False when the payment was already captured, so a repeated confirmation does nothing. Money can
   * still arrive after the reconciler gave up on an order, so `FAILED` ones are accepted too.
   */
  async markCaptured(
    tx: Prisma.TransactionClient,
    id: string,
    gatewayPaymentId: string,
    capturedAt: Date,
  ): Promise<boolean> {
    const { count } = await tx.subscriptionPayment.updateMany({
      where: { id, status: { in: ['CREATED', 'FAILED'] } },
      data: { status: 'CAPTURED', gatewayPaymentId, capturedAt },
    });
    return count === 1;
  }

  /** Open orders of one provider, oldest first, for the reconciler. Not tenant-scoped. */
  findUnconfirmedOrders(provider: string, createdBefore: Date): Promise<PaymentRecord[]> {
    return this.prisma.subscriptionPayment.findMany({
      where: { provider, status: 'CREATED', createdAt: { lt: createdBefore } },
      orderBy: { createdAt: 'asc' },
      take: RECONCILE_BATCH,
      select: paymentSelect,
    });
  }

  /** The latest attempt that didn't go through. The order stays open for another one. */
  async recordFailure(id: string, reason: string | null): Promise<void> {
    await this.prisma.subscriptionPayment.updateMany({
      where: { id, status: { not: 'CAPTURED' } },
      data: { failedAt: new Date(), failureReason: reason?.slice(0, 500) ?? null },
    });
  }

  /** For the reconciler, which sees the same failure on every run. */
  async recordFirstFailure(id: string, reason: string | null): Promise<void> {
    await this.prisma.subscriptionPayment.updateMany({
      where: { id, status: { not: 'CAPTURED' }, failedAt: null },
      data: { failedAt: new Date(), failureReason: reason?.slice(0, 500) ?? null },
    });
  }

  /** Leaves a payment that was captured in the meantime alone. */
  async markFailed(id: string): Promise<void> {
    await this.prisma.subscriptionPayment.updateMany({
      where: { id, status: 'CREATED' },
      data: { status: 'FAILED' },
    });
  }

  async updatePayment(
    tx: Prisma.TransactionClient,
    id: string,
    data: Pick<
      Prisma.SubscriptionPaymentUncheckedUpdateInput,
      'periodStart' | 'periodEnd' | 'appliedAt' | 'refundDueAt' | 'invoiceId'
    >,
  ): Promise<void> {
    await tx.subscriptionPayment.update({ where: { id }, data, select: { id: true } });
  }

  async createSubscription(
    tx: Prisma.TransactionClient,
    data: Prisma.RestaurantSubscriptionUncheckedCreateInput,
  ): Promise<void> {
    await tx.restaurantSubscription.create({ data, select: { restaurantId: true } });
  }

  async updateSubscription(
    tx: Prisma.TransactionClient,
    restaurantId: string,
    data: Prisma.RestaurantSubscriptionUncheckedUpdateInput,
  ): Promise<void> {
    await tx.restaurantSubscription.update({
      where: { restaurantId },
      data,
      select: { restaurantId: true },
    });
  }

  schedulePending(
    tx: Prisma.TransactionClient,
    restaurantId: string,
    pendingPackageId: string,
    pendingChangeAt: Date,
  ): Promise<void> {
    return this.updateSubscription(tx, restaurantId, { pendingPackageId, pendingChangeAt });
  }

  clearPending(tx: Prisma.TransactionClient, restaurantId: string): Promise<void> {
    return this.updateSubscription(tx, restaurantId, {
      pendingPackageId: null,
      pendingChangeAt: null,
    });
  }

  listPayments(restaurantId: string): Promise<PaymentRecord[]> {
    return this.prisma.subscriptionPayment.findMany({
      where: { restaurantId, status: 'CAPTURED' },
      orderBy: { capturedAt: 'desc' },
      take: PAYMENT_HISTORY_LIMIT,
      select: paymentSelect,
    });
  }

  /** Every restaurant whose scheduled change date has passed; the caller checks it's paid for. */
  async findDueChanges(now: Date): Promise<string[]> {
    const rows = await this.prisma.restaurantSubscription.findMany({
      where: {
        status: 'ACTIVE',
        pendingPackageId: { not: null },
        pendingChangeAt: { lte: now },
        currentPeriodEnd: { gt: this.prisma.restaurantSubscription.fields.pendingChangeAt },
      },
      select: { restaurantId: true },
    });
    return rows.map((row) => row.restaurantId);
  }

  /** The captured payment waiting to put `packageId` on the subscription. */
  findWaitingPayment(
    tx: Prisma.TransactionClient,
    restaurantId: string,
    packageId: string,
  ): Promise<PaymentRecord | null> {
    return tx.subscriptionPayment.findFirst({
      where: {
        restaurantId,
        packageId,
        mandateId: null,
        status: 'CAPTURED',
        appliedAt: null,
        refundDueAt: null,
        kind: { not: 'UPGRADE' },
      },
      orderBy: { capturedAt: 'desc' },
      select: paymentSelect,
    });
  }

  /**
   * Trials and paid years ending in the window. A monthly plan gets its invoice instead,
   * complimentary plans have no end date, and auto-debit (`graceUntil`) renews by itself.
   */
  findExpiring(
    now: Date,
    windows: { termBefore: Date; trialBefore: Date },
  ): Promise<ExpiringRecord[]> {
    return this.prisma.restaurantSubscription.findMany({
      where: {
        restaurant: SET_UP,
        graceUntil: null,
        OR: [
          {
            status: 'ACTIVE',
            interval: 'ANNUAL',
            currentPeriodEnd: { gt: now, lte: windows.termBefore },
          },
          { status: 'TRIALING', trialEndsAt: { gt: now, lte: windows.trialBefore } },
        ],
      },
      select: expiringSelect,
    });
  }

  /** Trials and terms that are over and that auto-debit isn't still trying to renew. */
  findEnded(now: Date): Promise<ExpiringRecord[]> {
    return this.prisma.restaurantSubscription.findMany({
      where: {
        restaurant: SET_UP,
        AND: [
          { OR: [{ graceUntil: null }, { graceUntil: { lte: now } }] },
          {
            OR: [
              { status: 'ACTIVE', currentPeriodEnd: { lte: now } },
              { status: 'TRIALING', trialEndsAt: { lte: now } },
            ],
          },
        ],
      },
      select: expiringSelect,
    });
  }

  /** On a trial or ended, and still in the notice period before the full lock. */
  findToldAboutFullLock(now: Date): Promise<ExpiringRecord[]> {
    return this.prisma.restaurantSubscription.findMany({
      where: {
        restaurant: SET_UP,
        fullLockAt: { gt: now },
        OR: [
          { status: { in: ['TRIALING', 'EXPIRED', 'CANCELED'] } },
          { status: 'ACTIVE', currentPeriodEnd: { lte: now } },
        ],
      },
      select: expiringSelect,
    });
  }

  findContact(restaurantId: string): Promise<ContactRecord | null> {
    return this.prisma.restaurant.findUnique({
      where: { id: restaurantId },
      select: contactSelect,
    });
  }

  findCustomer(restaurantId: string): Promise<
    | (ContactRecord & {
        subscription: { gatewayCustomerId: string | null; planChosenAt: Date | null } | null;
      })
    | null
  > {
    return this.prisma.restaurant.findUnique({
      where: { id: restaurantId },
      select: {
        ...contactSelect,
        subscription: { select: { gatewayCustomerId: true, planChosenAt: true } },
      },
    });
  }

  async saveCustomer(restaurantId: string, gatewayCustomerId: string): Promise<void> {
    await this.prisma.restaurantSubscription.update({
      where: { restaurantId },
      data: { gatewayCustomerId },
      select: { restaurantId: true },
    });
  }

  /** Not tenant-scoped: plans picked since `since` whose Razorpay customer couldn't be created. */
  async findWithoutCustomer(since: Date): Promise<string[]> {
    const rows = await this.prisma.restaurantSubscription.findMany({
      where: { gatewayCustomerId: null, planChosenAt: { gte: since } },
      take: RECONCILE_BATCH,
      select: { restaurantId: true },
    });
    return rows.map((row) => row.restaurantId);
  }

  /** False when this milestone was already sent, including by another API instance. */
  async claimReminder(restaurantId: string, periodEnd: Date, daysBefore: number): Promise<boolean> {
    const { count } = await this.prisma.subscriptionReminder.createMany({
      data: { restaurantId, periodEnd, daysBefore },
      skipDuplicates: true,
    });
    return count === 1;
  }
}
