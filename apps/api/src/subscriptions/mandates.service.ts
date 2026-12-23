import { randomUUID } from 'node:crypto';

import {
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { StartMandateRequest, StartMandateResponse } from '@rms/api-contract';
import type { Prisma, SubscriptionMandateStatus } from '@rms/db';
import {
  isUpgrade,
  quote,
  runningTermEnd,
  runningTrialEnd,
  termEnd,
  withGst,
} from '@rms/entitlements';

import type { Actor } from '../common/auth/authenticated-request';
import { errorDiagnostics } from '../common/logging/error-diagnostics';
import { EntitlementsRepository } from '../entitlements/entitlements.repository';
import { FakePlatformPaymentGateway } from './fake-platform-payment.gateway';
import { isApprovedMandate, isLiveMandate } from './mandate-status';
import { type MandateRecord, MandatesRepository } from './mandates.repository';
import { PlanMessagesService } from './plan-messages.service';
import {
  type GatewaySubscription,
  PLATFORM_PAYMENT_GATEWAY,
  type PlatformPaymentGateway,
  requireGateway,
  viaGateway,
} from './platform-payment.gateway';
import { SubscriptionCustomersService } from './subscription-customers.service';
import { loadSubscription, REFUSAL_MESSAGES, requirePackage } from './subscription-lookup';
import { basisMatches, checkoutBasis, graceAfter, settleCharge } from './subscription-settlement';
import { type SubscriptionRecord, SubscriptionsRepository } from './subscriptions.repository';
import { DEFAULT_TRIAL_PERIOD_MS, TRIAL_PERIOD_MS } from './trial-period';

/** An unapproved mandate is offered again for this long; after that a fresh one is created. */
const REUSE_MS = 30 * 60_000;
/** Razorpay needs the first charge to still be ahead when the owner approves. */
const MIN_LEAD_MS = 60 * 60_000;
/** While Razorpay reports a retry, access never ends sooner than this. */
const RETRY_GRACE_MS = 2 * 24 * 60 * 60_000;

const STATUSES: Record<string, SubscriptionMandateStatus> = {
  created: 'CREATED',
  authenticated: 'AUTHENTICATED',
  active: 'ACTIVE',
  pending: 'PENDING',
  halted: 'HALTED',
  cancelled: 'CANCELLED',
  expired: 'CANCELLED',
  completed: 'COMPLETED',
};

type Change = { status: SubscriptionMandateStatus; previous: SubscriptionMandateStatus };

type LiveMandate = Awaited<ReturnType<MandatesRepository['findLive']>>;

/**
 * Auto-debit for monthly plans. Razorpay charges on its own schedule; `sync` reads what it did
 * and brings our records in line, so it doesn't matter how often or in which order it is called.
 */
@Injectable()
export class MandatesService {
  private readonly logger = new Logger(MandatesService.name);

  constructor(
    private readonly mandates: MandatesRepository,
    private readonly subscriptions: SubscriptionsRepository,
    private readonly entitlements: EntitlementsRepository,
    private readonly messages: PlanMessagesService,
    private readonly customers: SubscriptionCustomersService,
    @Inject(PLATFORM_PAYMENT_GATEWAY) private readonly gateway: PlatformPaymentGateway | null,
    @Inject(TRIAL_PERIOD_MS) private readonly trialPeriodMs: number = DEFAULT_TRIAL_PERIOD_MS,
  ) {}

  async start(actor: Actor, { packageId }: StartMandateRequest): Promise<StartMandateResponse> {
    const gateway = requireGateway(this.gateway);
    const { restaurantId } = actor;
    await this.customers.ensure(restaurantId);
    const now = new Date();
    const live = await this.findLiveUpToDate(restaurantId, now);
    const sub = await loadSubscription(this.subscriptions, restaurantId);
    const target = await requirePackage(this.subscriptions, packageId, sub);
    const priced = quote({ subscription: sub, target, interval: 'MONTHLY', now });
    if (!priced.ok) throw new ConflictException(REFUSAL_MESSAGES[priced.reason]);
    if (priced.quote.kind === 'UPGRADE') {
      throw new ConflictException('Pay the difference for this upgrade first.');
    }
    // While a charge is being retried, approving again lets the owner pay another way.
    if (live?.package.id === packageId && live.status !== 'PENDING') {
      const end = termEnd(sub);
      throw new ConflictException(
        end && end <= now
          ? "Razorpay hasn't tried this payment yet. It is collected automatically, so there is nothing to pay now."
          : 'Auto-debit is already on for this plan.',
      );
    }

    const { pricePaise, totalPaise } = priced.quote;
    const end = runningTermEnd(sub, now) ?? runningTrialEnd(sub, now);
    // A shortened test trial would otherwise always be charged on approval.
    const lead = Math.min(MIN_LEAD_MS, this.trialPeriodMs / 2);
    const startAt = end && end.getTime() - now.getTime() > lead ? end : null;
    const offer = {
      restaurantId,
      packageId,
      totalPaise,
      provider: gateway.provider,
      startAt,
      ...checkoutBasis(sub),
    };
    let mandate = await this.mandates.findOpen(offer, new Date(now.getTime() - REUSE_MS));
    if (!mandate) {
      const id = randomUUID();
      const { id: gatewaySubscriptionId } = await viaGateway(
        gateway.createSubscription({
          planId: await this.planFor(gateway, target, totalPaise),
          startAt,
          notes: { mandateId: id, restaurantId },
        }),
      );
      mandate = await this.mandates.create({
        ...offer,
        id,
        pricePaise,
        gatewaySubscriptionId,
        createdByUserId: actor.userId,
      });
    }
    return {
      mandateId: mandate.id,
      gatewaySubscriptionId: mandate.gatewaySubscriptionId,
      keyId: gateway.keyId,
      provider: gateway.provider,
      amountPaise: mandate.totalPaise,
      firstChargeAt: mandate.startAt?.toISOString() ?? null,
    };
  }

  /**
   * The auto-debit in charge. Once its payment is due, Razorpay is asked first: we may not have
   * heard yet that the charge failed, or that it went through.
   */
  private async findLiveUpToDate(restaurantId: string, now: Date): Promise<LiveMandate> {
    const live = await this.mandates.findLive(restaurantId);
    if (!live || live.status === 'PENDING') return live;
    const end = termEnd(await loadSubscription(this.subscriptions, restaurantId));
    if (!end || end > now) return live;
    await viaGateway(this.sync(live.id));
    return this.mandates.findLive(restaurantId);
  }

  /** Test provider only; anywhere else the route looks like it doesn't exist. */
  async simulateApproval(actor: Actor, mandateId: string): Promise<void> {
    if (!(this.gateway instanceof FakePlatformPaymentGateway)) throw new NotFoundException();
    const mandate = await this.requireMandate(actor.restaurantId, mandateId);
    this.gateway.simulateSubscription(mandate.gatewaySubscriptionId, 'approved');
  }

  /**
   * After Checkout. The browser's word isn't used, only Razorpay's own record, so there is no
   * signature to check. (In test mode Razorpay's subscription signature didn't match its
   * documented formula, while order signatures did.) 503 until Razorpay shows the approval.
   */
  async confirm(actor: Actor, mandateId: string): Promise<void> {
    requireGateway(this.gateway);
    await this.requireMandate(actor.restaurantId, mandateId);
    await viaGateway(this.sync(mandateId));
    const { status, startAt } = await this.requireMandate(actor.restaurantId, mandateId);
    if (status === 'CANCELLED') {
      throw new ConflictException(
        "Your plan changed after this checkout was opened, so auto-debit wasn't turned on. If you were charged for a month, contact Restro support for a refund.",
      );
    }
    if (!isLiveMandate(status) || (!startAt && !(await this.mandates.hasPayment(mandateId)))) {
      throw new ServiceUnavailableException("Razorpay hasn't confirmed this yet.");
    }
  }

  /** The plan then runs to its paid end date. */
  async turnOff(restaurantId: string): Promise<void> {
    const live = await this.mandates.findLive(restaurantId);
    if (!live) throw new ConflictException('Auto-debit is already off.');
    try {
      // A charge we haven't seen yet belongs to the plan, not in the refunds list.
      await this.sync(live.id);
    } catch (error) {
      this.logger.warn('Turning off auto-debit without a last look at Razorpay', {
        mandateId: live.id,
        ...errorDiagnostics(error),
      });
    }
    await this.subscriptions.transaction(async (tx) => {
      await this.subscriptions.lockRestaurant(tx, restaurantId);
      await this.cancel(tx, restaurantId);
    });
    await this.closeAtGateway(restaurantId);
  }

  /** Stops auto-debit in our records. Call `closeAtGateway` once the transaction has committed. */
  async cancel(
    tx: Prisma.TransactionClient,
    restaurantId: string,
    filter: { packageId?: string } = {},
  ): Promise<void> {
    if ((await this.mandates.cancelApproved(tx, restaurantId, filter)) > 0) {
      const sub = await loadSubscription(this.subscriptions, restaurantId, tx);
      await this.subscriptions.updateSubscription(tx, restaurantId, {
        graceUntil: stoppedGrace(sub, new Date()),
      });
    }
  }

  /** Never throws: whatever Razorpay didn't accept is tried again by the reconciler. */
  async closeAtGateway(restaurantId?: string): Promise<void> {
    const { gateway } = this;
    if (!gateway) return;
    for (const mandate of await this.mandates.findUnclosed(gateway.provider, restaurantId)) {
      try {
        await gateway.cancelSubscription(mandate.gatewaySubscriptionId);
        await this.mandates.update(mandate.id, { gatewayCancelledAt: new Date() });
      } catch (error) {
        this.logger.error('Unable to cancel a Razorpay subscription; it will be retried', {
          mandateId: mandate.id,
          ...errorDiagnostics(error),
        });
      }
    }
  }

  async sync(mandateId: string): Promise<void> {
    const found = await this.mandates.findById(mandateId);
    if (!found) throw new NotFoundException('Auto-debit approval not found');
    const { gateway } = this;
    // Left over from the other provider, e.g. test mandates after switching to Razorpay.
    if (gateway?.provider !== found.provider) return;
    const { restaurantId } = found;
    const remote = await gateway.fetchSubscription(found.gatewaySubscriptionId);

    const change = await this.subscriptions.transaction(async (tx) => {
      await this.subscriptions.lockRestaurant(tx, restaurantId);
      const mandate = await this.mandates.findById(mandateId, tx);
      return mandate && this.applyRemote(tx, mandate, remote, new Date());
    });
    await this.closeAtGateway(restaurantId);
    if (change) await this.warnOwners(found, change);
  }

  private async applyRemote(
    tx: Prisma.TransactionClient,
    mandate: MandateRecord,
    remote: GatewaySubscription,
    now: Date,
  ): Promise<Change> {
    const { restaurantId } = mandate;
    const previous = mandate.status;
    const reported = STATUSES[remote.status] ?? previous;
    let status = previous;
    // An offer that was never accepted says nothing about the auto-debit that is running.
    let inCharge = isApprovedMandate(previous);
    let sub = await loadSubscription(this.subscriptions, restaurantId, tx);
    const updateSub = async (
      data: Parameters<SubscriptionsRepository['updateSubscription']>[2],
    ): Promise<void> => {
      await this.subscriptions.updateSubscription(tx, restaurantId, data);
      sub = await loadSubscription(this.subscriptions, restaurantId, tx);
    };

    const approved =
      remote.paidInvoices.length > 0 || (reported !== 'CREATED' && reported !== 'CANCELLED');
    if (previous === 'CREATED' && approved) {
      if (basisMatches(sub, mandate)) {
        status = 'AUTHENTICATED';
        inCharge = true;
        await this.mandates.cancelApproved(tx, restaurantId, { exceptId: mandate.id });
        const switches =
          runningTrialEnd(sub, now) !== null && sub.package.id !== mandate.package.id;
        await updateSub({
          ...pendingChange(sub, mandate, now),
          ...(switches && { packageId: mandate.package.id }),
        });
        // A trial has the modules of the plan it leads to.
        if (switches) {
          await this.entitlements.applyPackageSnapshot(tx, restaurantId, mandate.package.id);
        }
      } else {
        status = 'CANCELLED';
      }
    }

    const recorded = await this.mandates.findRecordedPayments(
      tx,
      remote.paidInvoices.map((invoice) => invoice.paymentId),
    );
    for (const invoice of remote.paidInvoices) {
      if (recorded.has(invoice.paymentId)) continue;
      const refund = status === 'CANCELLED';
      const charge = settleCharge(sub, mandate, invoice.billingEnd, now);
      const { amountPaise, gstPaise } = withGst(mandate.pricePaise);
      await this.mandates.recordPayment(tx, {
        restaurantId,
        packageId: mandate.package.id,
        mandateId: mandate.id,
        interval: 'MONTHLY',
        kind: charge.kind,
        status: 'CAPTURED',
        pricePaise: mandate.pricePaise,
        amountPaise,
        gstPaise,
        totalPaise: invoice.amountPaise,
        provider: mandate.provider,
        gatewayPaymentId: invoice.paymentId,
        periodStart: charge.periodStart,
        periodEnd: charge.periodEnd,
        createdByUserId: mandate.createdByUserId,
        capturedAt: now,
        appliedAt: refund ? null : now,
        refundDueAt: refund ? now : null,
      });
      if (refund) {
        this.logger.error('Auto-debit charged a cancelled approval; refund it', {
          mandateId: mandate.id,
        });
        continue;
      }
      await updateSub({ ...charge.update });
      if (charge.snapshot) {
        await this.entitlements.applyPackageSnapshot(tx, restaurantId, mandate.package.id);
      }
    }

    // Cancelled here is final, whatever Razorpay still says.
    if (status !== 'CANCELLED' && reported !== 'CREATED') status = reported;
    if (inCharge) await updateSub({ graceUntil: graceFor(sub, status, now) });
    const ended = reported === 'CANCELLED' || reported === 'COMPLETED';
    await this.mandates.update(
      mandate.id,
      { status, ...(ended && !mandate.gatewayCancelledAt && { gatewayCancelledAt: now }) },
      tx,
    );
    return { status, previous };
  }

  private async warnOwners(mandate: MandateRecord, { status, previous }: Change): Promise<void> {
    if (status === previous || (status !== 'PENDING' && status !== 'HALTED')) return;
    const { restaurantId, package: pkg, totalPaise } = mandate;
    const contact = await this.subscriptions.findContact(restaurantId);
    if (!contact) return;
    const retrying = status === 'PENDING';
    await this.messages.send(
      contact,
      retrying
        ? {
            title: `Your ${pkg.name} payment didn't go through`,
            body: 'Razorpay will try again over the next few days. Check your card or bank balance.',
            tag: 'subscription-payment-failed',
          }
        : {
            title: `Auto-debit for ${pkg.name} has stopped`,
            body: 'Razorpay could not collect the payment. Pay before the end of today to keep Restro open.',
            tag: 'subscription-payment-stopped',
          },
      {
        template: 'SUBSCRIPTION_PAYMENT_FAILED',
        variables: {
          plan: `${pkg.name} plan`,
          amount: rupees(totalPaise),
          nextStep: retrying
            ? 'Razorpay will try again over the next few days, and Restro keeps working until then. Please check your card or bank balance.'
            : 'Razorpay has stopped trying. Restro locks at the end of today unless you pay.',
        },
        key: `${mandate.id}-${status}-${new Date().toISOString().slice(0, 10)}`,
      },
    );
  }

  private async planFor(
    gateway: PlatformPaymentGateway,
    pkg: { id: string; name: string },
    totalPaise: number,
  ): Promise<string> {
    const { keyId } = gateway;
    const saved = await this.mandates.findPlanId(pkg.id, keyId, totalPaise);
    if (saved) return saved;
    const { id } = await viaGateway(
      gateway.createPlan({ name: `Restro ${pkg.name} (monthly)`, amountPaise: totalPaise }),
    );
    await this.mandates.savePlan({ packageId: pkg.id, keyId, totalPaise, gatewayPlanId: id });
    return id;
  }

  private async requireMandate(restaurantId: string, id: string): Promise<MandateRecord> {
    const mandate = await this.mandates.findForRestaurant(restaurantId, id);
    if (!mandate) throw new NotFoundException('Auto-debit approval not found');
    return mandate;
  }
}

/** A smaller plan waits for the paid term to end; the same plan replaces any scheduled change. */
function pendingChange(
  sub: SubscriptionRecord,
  mandate: MandateRecord,
  now: Date,
): { pendingPackageId: string | null; pendingChangeAt: Date | null } {
  const end = runningTermEnd(sub, now);
  const smaller = mandate.package.id !== sub.package.id && !isUpgrade(sub.package, mandate.package);
  return end && smaller
    ? { pendingPackageId: mandate.package.id, pendingChangeAt: end }
    : { pendingPackageId: null, pendingChangeAt: null };
}

function graceFor(
  sub: SubscriptionRecord,
  status: SubscriptionMandateStatus,
  now: Date,
): Date | null {
  if (!isLiveMandate(status)) return stoppedGrace(sub, now);
  const end = termEnd(sub);
  if (!end) return sub.graceUntil;
  const grace = sub.graceUntil ?? (end > now ? graceAfter(end) : null);
  if (status !== 'PENDING') return grace;
  return new Date(Math.max(grace?.getTime() ?? 0, now.getTime() + RETRY_GRACE_MS));
}

/**
 * Auto-debit is over. After the term has ended, the moment it stopped is kept, so access runs to
 * the end of that business day instead of stopping in the middle of service.
 */
function stoppedGrace(sub: SubscriptionRecord, now: Date): Date | null {
  const end = termEnd(sub);
  if (!sub.graceUntil || !end || end > now) return null;
  return sub.graceUntil < now ? sub.graceUntil : now;
}

function rupees(paise: number): string {
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(paise / 100);
}
