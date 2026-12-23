import { randomUUID } from 'node:crypto';

import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type {
  ConfirmCheckoutRequest,
  QuoteRequest,
  QuoteResponse,
  ScheduleDowngradeRequest,
  SimulateCheckoutRequest,
  SimulateCheckoutResponse,
  StartCheckoutRequest,
  StartCheckoutResponse,
  SubscriptionPaymentListResponse,
  SubscriptionResponse,
} from '@rms/api-contract';
import type { Prisma } from '@rms/db';
import {
  isPendingChangePaid,
  isUpgrade,
  type Quote,
  quote,
  type QuoteRefusal,
  runningTermEnd,
} from '@rms/entitlements';

import type { Actor } from '../common/auth/authenticated-request';
import { toSubscriptionSummary } from '../common/auth/subscription-summary';
import { errorDiagnostics } from '../common/logging/error-diagnostics';
import { EntitlementsRepository } from '../entitlements/entitlements.repository';
import { FakePlatformPaymentGateway } from './fake-platform-payment.gateway';
import { PLATFORM_PAYMENT_GATEWAY, type PlatformPaymentGateway } from './platform-payment.gateway';
import { checkoutBasis, settle } from './subscription-settlement';
import {
  type PackageRecord,
  type PaymentRecord,
  type SubscriptionRecord,
  SubscriptionsRepository,
} from './subscriptions.repository';

/** An unpaid checkout is reused for this long; after that a fresh order is created. */
const CHECKOUT_REUSE_MS = 30 * 60_000;

const REFUSAL_MESSAGES: Record<QuoteRefusal, string> = {
  DOWNGRADE: 'Moving to a smaller plan happens when the current term ends. Schedule it instead.',
  ALREADY_RENEWED: 'Your next term is already paid for.',
  CHANGE_PAID:
    'Your move to another plan is already paid for. You can change plans once it starts.',
  ALREADY_INCLUDED: 'Your current plan is free and already covers this one.',
  NOTHING_TO_PAY: "There's nothing to pay for this change. Contact Restro support to switch.",
};

@Injectable()
export class SubscriptionsService {
  private readonly logger = new Logger(SubscriptionsService.name);

  constructor(
    private readonly repository: SubscriptionsRepository,
    private readonly entitlements: EntitlementsRepository,
    @Inject(PLATFORM_PAYMENT_GATEWAY) private readonly gateway: PlatformPaymentGateway | null,
  ) {}

  async get(restaurantId: string): Promise<SubscriptionResponse> {
    const sub = await this.load(restaurantId);
    return {
      ...toSubscriptionSummary(sub, new Date()),
      pricePaise: sub.pricePaise,
      currentPeriodStart: sub.currentPeriodStart?.toISOString() ?? null,
      pendingChangePaid: isPendingChangePaid(sub),
    };
  }

  async listPayments(restaurantId: string): Promise<SubscriptionPaymentListResponse> {
    const payments = await this.repository.listPayments(restaurantId);
    return {
      data: payments.map((payment) => ({
        id: payment.id,
        packageName: payment.package.name,
        interval: payment.interval,
        kind: payment.kind,
        amountPaise: payment.amountPaise,
        gstPaise: payment.gstPaise,
        totalPaise: payment.totalPaise,
        periodStart: payment.periodStart.toISOString(),
        periodEnd: payment.periodEnd.toISOString(),
        refundDue: payment.refundDueAt !== null,
        paidAt: (payment.capturedAt ?? payment.createdAt).toISOString(),
      })),
    };
  }

  async quote(restaurantId: string, request: QuoteRequest): Promise<QuoteResponse> {
    return toQuoteResponse((await this.priceOf(restaurantId, request)).priced);
  }

  async startCheckout(actor: Actor, request: StartCheckoutRequest): Promise<StartCheckoutResponse> {
    const gateway = this.requireGateway();
    const { restaurantId } = actor;
    const { priced, subscription } = await this.priceOf(restaurantId, request);
    const purchase = {
      restaurantId,
      packageId: request.packageId,
      interval: priced.interval,
      kind: priced.kind,
      pricePaise: priced.pricePaise,
      totalPaise: priced.totalPaise,
      provider: gateway.provider,
      ...checkoutBasis(subscription),
    };
    const payment =
      (await this.repository.findOpenPayment(purchase, new Date(Date.now() - CHECKOUT_REUSE_MS))) ??
      (await this.createPayment(gateway, actor, purchase, priced));

    return {
      paymentId: payment.id,
      gatewayOrderId: payment.gatewayOrderId,
      keyId: gateway.keyId,
      amountPaise: payment.totalPaise,
      currency: 'INR',
      provider: gateway.provider,
      quote: toQuoteResponse(priced),
    };
  }

  /** Test provider only; anywhere else the route looks like it doesn't exist. */
  async simulateCheckout(
    actor: Actor,
    request: SimulateCheckoutRequest,
  ): Promise<SimulateCheckoutResponse> {
    if (!(this.gateway instanceof FakePlatformPaymentGateway)) throw new NotFoundException();
    const payment = await this.requirePayment(actor.restaurantId, request.paymentId);
    const { paymentId, signature } = this.gateway.simulatePayment(payment.gatewayOrderId);
    return {
      paymentId: payment.id,
      gatewayOrderId: payment.gatewayOrderId,
      gatewayPaymentId: paymentId,
      signature,
    };
  }

  async confirm(actor: Actor, request: ConfirmCheckoutRequest): Promise<SubscriptionResponse> {
    const gateway = this.requireGateway();
    const payment = await this.requirePayment(actor.restaurantId, request.paymentId);
    const verified =
      payment.provider === gateway.provider &&
      payment.gatewayOrderId === request.gatewayOrderId &&
      gateway.verifyCheckout({
        orderId: payment.gatewayOrderId,
        paymentId: request.gatewayPaymentId,
        signature: request.signature,
      });
    if (!verified) throw new BadRequestException("This payment couldn't be verified");
    await this.capturePayment(payment.id, request.gatewayPaymentId);
    const { refundDueAt } = await this.requirePayment(actor.restaurantId, payment.id);
    if (refundDueAt) {
      throw new ConflictException(
        "Your plan changed after this checkout was opened, so this payment wasn't used. Contact Restro support for a refund.",
      );
    }
    return this.get(actor.restaurantId);
  }

  /**
   * The single settlement function: checkout confirmation, the payment webhook and the reconciler
   * all end here. Safe to call again for the same payment; only the first call changes anything.
   */
  async capturePayment(paymentId: string, gatewayPaymentId: string): Promise<void> {
    const outdated = await this.repository.transaction(async (tx) => {
      const payment = await this.repository.findPaymentById(tx, paymentId);
      if (!payment) throw new NotFoundException('Payment not found');
      const { restaurantId } = payment;
      await this.repository.lockRestaurant(tx, restaurantId);
      const now = new Date();
      if (!(await this.repository.markCaptured(tx, paymentId, gatewayPaymentId, now))) return false;

      const sub = await this.load(restaurantId, tx);
      const { outcome, update, snapshot, periodStart, periodEnd } = settle(sub, payment, now);
      await this.repository.updatePayment(tx, paymentId, {
        periodStart,
        periodEnd,
        appliedAt: outcome === 'applied' ? now : null,
        refundDueAt: outcome === 'outdated' ? now : null,
      });
      if (update) await this.repository.updateSubscription(tx, restaurantId, { ...update });
      if (snapshot) {
        await this.entitlements.applyPackageSnapshot(tx, restaurantId, payment.package.id);
      }
      return outcome === 'outdated';
    });
    if (outdated) {
      this.logger.error('Plan payment received for an outdated checkout; refund it', {
        paymentId,
      });
    }
  }

  async scheduleDowngrade(
    restaurantId: string,
    request: ScheduleDowngradeRequest,
  ): Promise<SubscriptionResponse> {
    await this.repository.transaction(async (tx) => {
      await this.repository.lockRestaurant(tx, restaurantId);
      const sub = await this.load(restaurantId, tx);
      const target = await this.requirePackage(request.packageId, sub, tx);
      const changeAt = runningTermEnd(sub, new Date());
      if (!changeAt) {
        throw new ConflictException('No paid term is running, so you can choose any plan now.');
      }
      if (isPendingChangePaid(sub)) throw new ConflictException(REFUSAL_MESSAGES.CHANGE_PAID);
      if (target.id === sub.package.id || isUpgrade(sub.package, target)) {
        throw new ConflictException('Only a move to a smaller plan can be scheduled.');
      }
      await this.repository.schedulePending(tx, restaurantId, target.id, changeAt);
    });
    return this.get(restaurantId);
  }

  async cancelDowngrade(restaurantId: string): Promise<SubscriptionResponse> {
    await this.repository.transaction(async (tx) => {
      await this.repository.lockRestaurant(tx, restaurantId);
      const sub = await this.load(restaurantId, tx);
      if (!sub.pendingPackageId) throw new ConflictException('No plan change is scheduled.');
      if (isPendingChangePaid(sub)) {
        throw new ConflictException(
          "This plan change is already paid for, so it can't be cancelled. Contact Restro support.",
        );
      }
      await this.repository.clearPending(tx, restaurantId);
    });
    return this.get(restaurantId);
  }

  /** Puts paid-for smaller packages on their subscriptions once the old term has ended. */
  async applyPaidChanges(now = new Date()): Promise<number> {
    let applied = 0;
    for (const restaurantId of await this.repository.findDueChanges(now)) {
      try {
        if (await this.applyPaidChange(restaurantId, now)) applied += 1;
      } catch (error) {
        // One restaurant's failure must not hold back the others; the next run tries again.
        this.logger.error('Unable to apply a paid plan change', {
          restaurantId,
          ...errorDiagnostics(error),
        });
      }
    }
    return applied;
  }

  private applyPaidChange(restaurantId: string, now: Date): Promise<boolean> {
    return this.repository.transaction(async (tx) => {
      await this.repository.lockRestaurant(tx, restaurantId);
      const sub = await this.load(restaurantId, tx);
      const due = sub.pendingChangeAt !== null && sub.pendingChangeAt <= now;
      if (!due || !sub.pendingPackageId || !isPendingChangePaid(sub)) return false;
      const payment = await this.repository.findWaitingPayment(
        tx,
        restaurantId,
        sub.pendingPackageId,
      );
      if (!payment) return false;
      await this.repository.updateSubscription(tx, restaurantId, {
        packageId: payment.package.id,
        interval: payment.interval,
        pricePaise: payment.pricePaise,
        currentPeriodStart: sub.pendingChangeAt,
        pendingPackageId: null,
        pendingChangeAt: null,
      });
      await this.entitlements.applyPackageSnapshot(tx, restaurantId, payment.package.id);
      await this.repository.updatePayment(tx, payment.id, { appliedAt: now });
      return true;
    });
  }

  private async createPayment(
    gateway: PlatformPaymentGateway,
    actor: Actor,
    purchase: Parameters<SubscriptionsRepository['findOpenPayment']>[0],
    priced: Quote,
  ): Promise<PaymentRecord> {
    const id = randomUUID();
    const order = await gateway.createOrder({
      amountPaise: priced.totalPaise,
      receipt: id,
      notes: { paymentId: id, restaurantId: actor.restaurantId, kind: priced.kind },
    });
    return this.repository.createPayment({
      ...purchase,
      id,
      amountPaise: priced.amountPaise,
      gstPaise: priced.gstPaise,
      creditPaise: priced.creditPaise,
      gatewayOrderId: order.id,
      periodStart: priced.periodStart,
      periodEnd: priced.periodEnd,
      createdByUserId: actor.userId,
    });
  }

  private async priceOf(
    restaurantId: string,
    request: QuoteRequest,
  ): Promise<{ priced: Quote; subscription: SubscriptionRecord }> {
    const subscription = await this.load(restaurantId);
    const target = await this.requirePackage(request.packageId, subscription);
    const result = quote({ subscription, target, interval: request.interval, now: new Date() });
    if (!result.ok) throw new ConflictException(REFUSAL_MESSAGES[result.reason]);
    return { priced: result.quote, subscription };
  }

  /** A withdrawn package can still be renewed by restaurants already on it or moving to it. */
  private async requirePackage(
    id: string,
    sub: SubscriptionRecord,
    tx?: Prisma.TransactionClient,
  ): Promise<PackageRecord> {
    const pkg = await this.repository.findPackage(id, tx);
    const held = id === sub.package.id || id === sub.pendingPackageId;
    if (!pkg || (!pkg.isActive && !held)) throw new NotFoundException('Plan not found');
    return pkg;
  }

  private async load(
    restaurantId: string,
    tx?: Prisma.TransactionClient,
  ): Promise<SubscriptionRecord> {
    const sub = await this.repository.findByRestaurant(restaurantId, tx);
    if (!sub) throw new NotFoundException('This restaurant has no plan yet');
    return sub;
  }

  private async requirePayment(restaurantId: string, id: string): Promise<PaymentRecord> {
    const payment = await this.repository.findPayment(restaurantId, id);
    if (!payment) throw new NotFoundException('Payment not found');
    return payment;
  }

  private requireGateway(): PlatformPaymentGateway {
    if (!this.gateway) {
      throw new ServiceUnavailableException(
        "Online plan payments aren't available yet. Contact Restro support to change your plan.",
      );
    }
    return this.gateway;
  }
}

function toQuoteResponse(priced: Quote): QuoteResponse {
  return {
    ...priced,
    periodStart: priced.periodStart.toISOString(),
    periodEnd: priced.periodEnd.toISOString(),
  };
}
