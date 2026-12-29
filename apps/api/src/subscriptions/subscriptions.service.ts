import { randomUUID } from 'node:crypto';

import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type {
  ChooseTrialPlanRequest,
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
import {
  isPendingChangePaid,
  isUpgrade,
  type Quote,
  quote,
  runningTermEnd,
  runningTrialEnd,
} from '@rms/entitlements';

import type { Actor } from '../common/auth/authenticated-request';
import { toSubscriptionSummary } from '../common/auth/subscription-summary';
import { dayOfMonth } from '../common/billing/billing-terms';
import { errorDiagnostics } from '../common/logging/error-diagnostics';
import { EntitlementsRepository } from '../entitlements/entitlements.repository';
import { FakePlatformPaymentGateway } from './fake-platform-payment.gateway';
import { InvoicesService, termEndFor } from './invoices.service';
import { MandatesService } from './mandates.service';
import { planDate } from './plan-messages.service';
import {
  PLATFORM_PAYMENT_GATEWAY,
  type PlatformPaymentGateway,
  requireGateway,
  viaGateway,
} from './platform-payment.gateway';
import { SubscriptionCustomersService } from './subscription-customers.service';
import { loadSubscription, REFUSAL_MESSAGES, requirePackage } from './subscription-lookup';
import { checkoutBasis, settle } from './subscription-settlement';
import {
  type PaymentRecord,
  type SubscriptionRecord,
  SubscriptionsRepository,
} from './subscriptions.repository';
import { DEFAULT_TRIAL_PERIOD_MS, TRIAL_PERIOD_MS, trialEnd } from './trial-period';

/** An unpaid checkout is reused for this long; after that a fresh order is created. */
const CHECKOUT_REUSE_MS = 30 * 60_000;

@Injectable()
export class SubscriptionsService {
  private readonly logger = new Logger(SubscriptionsService.name);

  constructor(
    private readonly repository: SubscriptionsRepository,
    private readonly entitlements: EntitlementsRepository,
    private readonly mandates: MandatesService,
    private readonly customers: SubscriptionCustomersService,
    private readonly invoices: InvoicesService,
    @Inject(PLATFORM_PAYMENT_GATEWAY) private readonly gateway: PlatformPaymentGateway | null,
    @Inject(TRIAL_PERIOD_MS) private readonly trialPeriodMs: number = DEFAULT_TRIAL_PERIOD_MS,
  ) {}

  async get(restaurantId: string): Promise<SubscriptionResponse> {
    const sub = await loadSubscription(this.repository, restaurantId);
    return {
      ...toSubscriptionSummary(sub, new Date()),
      pricePaise: sub.pricePaise,
      currentPeriodStart: sub.currentPeriodStart?.toISOString() ?? null,
      pendingChangePaid: isPendingChangePaid(sub),
      planChosen: sub.planChosenAt !== null,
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
        refundDue: payment.refundDueAt !== null && payment.refundedAt === null,
        refunded: payment.refundedAt !== null,
        paidAt: (payment.capturedAt ?? payment.createdAt).toISOString(),
      })),
    };
  }

  async quote(restaurantId: string, request: QuoteRequest): Promise<QuoteResponse> {
    return toQuoteResponse((await this.priceOf(restaurantId, request)).priced);
  }

  async startCheckout(actor: Actor, request: StartCheckoutRequest): Promise<StartCheckoutResponse> {
    const gateway = requireGateway(this.gateway);
    const { restaurantId } = actor;
    await this.customers.ensure(restaurantId);
    const { priced, subscription, invoiceId } = await this.priceOf(restaurantId, request);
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
    const open = await this.repository.findOpenPayment(
      purchase,
      new Date(Date.now() - CHECKOUT_REUSE_MS),
    );
    const payment =
      open && isOrder(open)
        ? open
        : await this.createPayment(gateway, actor, { ...purchase, invoiceId }, priced);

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
    const gateway = requireGateway(this.gateway);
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
    const found = await this.repository.findPaymentById(paymentId);
    if (!found) throw new NotFoundException('Payment not found');
    const { restaurantId } = found;
    const settled = await this.repository.transaction(async (tx) => {
      await this.repository.lockRestaurant(tx, restaurantId);
      const now = new Date();
      if (!(await this.repository.markCaptured(tx, paymentId, gatewayPaymentId, now))) return null;
      const payment = found;

      const sub = await loadSubscription(this.repository, restaurantId, tx);
      const due = await this.invoices.findDue(restaurantId, sub, now, tx);
      const { outcome, update, snapshot, periodStart, periodEnd } = settle(sub, payment, now, {
        dueFrom: due?.periodStart,
        endOfTerm: termEndFor(sub),
      });
      const invoiceId =
        outcome === 'outdated'
          ? null
          : await this.invoices.recordPayment(
              tx,
              restaurantId,
              due,
              { ...payment, periodStart, periodEnd },
              now,
            );
      await this.repository.updatePayment(tx, paymentId, {
        periodStart,
        periodEnd,
        invoiceId,
        appliedAt: outcome === 'applied' ? now : null,
        refundDueAt: outcome === 'outdated' ? now : null,
      });
      if (update) {
        const { timezone } = sub.restaurant;
        // Coming back after a lock starts a new month, and with it a new billing day.
        const continues = runningTermEnd(sub, now) ?? runningTrialEnd(sub, now) ?? due;
        const billingDay = continues ? sub.billingDay : null;
        await this.repository.updateSubscription(tx, restaurantId, {
          ...update,
          billingDay: billingDay ?? dayOfMonth(periodStart, timezone),
        });
      }
      if (snapshot) {
        await this.entitlements.applyPackageSnapshot(tx, restaurantId, payment.package.id);
      }
      // Paid by hand from here, so the old amount must not be charged as well.
      if (outcome !== 'outdated') await this.mandates.cancel(tx, restaurantId);
      return { invoiceId };
    });
    await this.mandates.closeAtGateway(restaurantId);
    // Not awaited: the owner is waiting for the checkout to finish.
    if (settled?.invoiceId) void this.invoices.announcePaid(restaurantId, settled.invoiceId);
    if (settled && !settled.invoiceId) {
      this.logger.error('Plan payment received for an outdated checkout; refund it', {
        paymentId,
      });
    }
  }

  /**
   * The plan to try for free. The first choice, in setup, starts the trial; after that, switching
   * is free too and leaves the end date alone.
   */
  async chooseTrialPlan(
    restaurantId: string,
    { packageId }: ChooseTrialPlanRequest,
  ): Promise<SubscriptionResponse> {
    await this.repository.transaction(async (tx) => {
      await this.repository.lockRestaurant(tx, restaurantId);
      const sub = await this.repository.findByRestaurant(restaurantId, tx);
      const now = new Date();
      const first = !sub?.planChosenAt;
      if (sub && (sub.status !== 'TRIALING' || (!first && !runningTrialEnd(sub, now)))) {
        throw new ConflictException('The free trial is over, so choose a plan to pay for.');
      }
      if (sub?.graceUntil) {
        throw new ConflictException(
          'Auto-debit is on for another plan. Approve it for this one instead.',
        );
      }
      const target = await requirePackage(this.repository, packageId, sub, tx);
      const plan = {
        packageId: target.id,
        ...(first && (await this.newTrial(restaurantId, now))),
      };
      if (sub) await this.repository.updateSubscription(tx, restaurantId, plan);
      else {
        await this.repository.createSubscription(tx, { ...plan, restaurantId, status: 'TRIALING' });
      }
      await this.entitlements.applyPackageSnapshot(tx, restaurantId, target.id);
    });
    // Not awaited: setup shouldn't wait for Razorpay, and a failure is retried on its own.
    void this.customers.ensure(restaurantId);
    return this.get(restaurantId);
  }

  private async newTrial(
    restaurantId: string,
    now: Date,
  ): Promise<{ planChosenAt: Date; trialEndsAt: Date; billingDay: number }> {
    const contact = await this.repository.findContact(restaurantId);
    if (!contact) throw new NotFoundException('Restaurant not found');
    const trialEndsAt = trialEnd(now, contact.timezone, this.trialPeriodMs);
    const billingDay = dayOfMonth(trialEndsAt, contact.timezone);
    return { planChosenAt: now, trialEndsAt, billingDay };
  }

  /** The smaller plan is on the next invoice. */
  async scheduleDowngrade(
    restaurantId: string,
    request: ScheduleDowngradeRequest,
  ): Promise<SubscriptionResponse> {
    await this.repository.transaction(async (tx) => {
      await this.repository.lockRestaurant(tx, restaurantId);
      const sub = await loadSubscription(this.repository, restaurantId, tx);
      const target = await requirePackage(this.repository, request.packageId, sub, tx);
      const changeAt = runningTermEnd(sub, new Date());
      if (!changeAt) {
        throw new ConflictException('No paid term is running, so you can choose any plan now.');
      }
      if (isPendingChangePaid(sub)) throw new ConflictException(REFUSAL_MESSAGES.CHANGE_PAID);
      if (target.id === sub.package.id || isUpgrade(sub.package, target)) {
        throw new ConflictException('Only a move to a smaller plan can be scheduled.');
      }
      await this.repository.schedulePending(tx, restaurantId, target.id, changeAt);
      // Auto-debit for the current plan would renew it instead.
      await this.mandates.cancel(tx, restaurantId);
    });
    await this.mandates.closeAtGateway(restaurantId);
    return this.get(restaurantId);
  }

  async cancelDowngrade(restaurantId: string): Promise<SubscriptionResponse> {
    await this.repository.transaction(async (tx) => {
      await this.repository.lockRestaurant(tx, restaurantId);
      const sub = await loadSubscription(this.repository, restaurantId, tx);
      if (!sub.pendingPackageId) throw new ConflictException('No plan change is scheduled.');
      if (isPendingChangePaid(sub)) {
        throw new ConflictException(
          "This plan change is already paid for, so it can't be cancelled. Contact Restro support.",
        );
      }
      await this.repository.clearPending(tx, restaurantId);
      await this.mandates.cancel(tx, restaurantId, { packageId: sub.pendingPackageId });
    });
    await this.mandates.closeAtGateway(restaurantId);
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
      const sub = await loadSubscription(this.repository, restaurantId, tx);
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
    purchase: Parameters<SubscriptionsRepository['findOpenPayment']>[0] & {
      invoiceId: string | null;
    },
    priced: Quote,
  ): Promise<OrderRecord> {
    const id = randomUUID();
    const order = await viaGateway(
      gateway.createOrder({
        amountPaise: priced.totalPaise,
        receipt: id,
        notes: { paymentId: id, restaurantId: actor.restaurantId, kind: priced.kind },
      }),
    );
    const payment = await this.repository.createPayment({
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
    return { ...payment, gatewayOrderId: order.id };
  }

  private async priceOf(
    restaurantId: string,
    request: QuoteRequest,
  ): Promise<{ priced: Quote; subscription: SubscriptionRecord; invoiceId: string | null }> {
    const subscription = await loadSubscription(this.repository, restaurantId);
    const target = await requirePackage(this.repository, request.packageId, subscription);
    const now = new Date();
    const due = await this.invoices.findDue(restaurantId, subscription, now);
    const { interval } = request;
    const endOfTerm = termEndFor(subscription);
    const result = quote({ subscription, target, interval, now, due, endOfTerm });
    if (!result.ok) throw new ConflictException(REFUSAL_MESSAGES[result.reason]);
    const priced = result.quote;
    const runsUntil = runningTermEnd(subscription, now) ?? runningTrialEnd(subscription, now);
    if (priced.interval === 'MONTHLY' && priced.kind !== 'UPGRADE' && runsUntil) {
      const date = planDate(runsUntil, subscription.restaurant.timezone);
      throw new ConflictException(
        `There's nothing to pay yet. Your next invoice comes on ${date}.`,
      );
    }
    const invoiced = due?.packageId === target.id && due.interval === interval;
    return { priced, subscription, invoiceId: invoiced ? due.id : null };
  }

  private async requirePayment(restaurantId: string, id: string): Promise<OrderRecord> {
    const payment = await this.repository.findPayment(restaurantId, id);
    if (!payment || !isOrder(payment)) throw new NotFoundException('Payment not found');
    return payment;
  }
}

/** A one-time payment. Auto-debit charges have no order of ours and never go through checkout. */
type OrderRecord = PaymentRecord & { gatewayOrderId: string };

function isOrder(payment: PaymentRecord): payment is OrderRecord {
  return payment.gatewayOrderId !== null;
}

function toQuoteResponse(priced: Quote): QuoteResponse {
  return {
    ...priced,
    periodStart: priced.periodStart.toISOString(),
    periodEnd: priced.periodEnd.toISOString(),
  };
}
