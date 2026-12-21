import { randomUUID } from 'node:crypto';

import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  GoneException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
  type OnModuleInit,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  type BillRazorpayState,
  type CreateRazorpayLinkRequest,
  createRazorpayLinkRequestSchema,
  type QrPaymentOptionsResponse,
  type QrRazorpayOrderRequest,
  qrRazorpayOrderRequestSchema,
  type QrRazorpayOrderResponse,
  type QrRazorpayVerifyRequest,
  RAZORPAY_MAX_TIP,
  RAZORPAY_TIP_PRESETS,
  type RazorpayLink,
  razorpayRouteProductWebhookSchema,
  razorpayTransferWebhookSchema,
  razorpayWebhookEnvelopeSchema,
  type RazorpayWebhookEvent,
  razorpayWebhookEventSchema,
  ROUTE_PRODUCT_EVENTS,
  type TipBreakdownEntry,
  type TipRecipientOption,
} from '@rms/api-contract';
import { NotificationEntity, NotificationType, Prisma } from '@rms/db';
import { formatRupees } from '@rms/shared';

import { type BillRates, restaurantBillRates } from '../bills/billing-calc';
import { BillsService } from '../bills/bills.service';
import type { Actor } from '../common/auth/authenticated-request';
import { errorDiagnostics } from '../common/logging/error-diagnostics';
import { NotificationsService } from '../notifications/notifications.service';
import { QrRealtimePublisher } from '../notifications/qr-realtime.publisher';
import { QrGuestRepository } from '../qr-ordering/qr-guest.repository';
import { firstName } from '../qr-ordering/qr-status';
import { computeSessionBill } from '../qr-ordering/qr-views';
import { FakeRazorpayGateway } from './fake-razorpay.gateway';
import { type GatewayTransaction, PaymentGatewayRepository } from './payment-gateway.repository';
import { type RazorpayGateway, RazorpayGatewayError } from './razorpay.gateway';
import { RazorpaySettingsService, type RestaurantGateway } from './razorpay-settings.service';
import {
  checkoutSignature,
  verifyCheckoutSignature,
  verifyWebhookSignature,
} from './razorpay-signature';
import { type RouteSplit, routeSplit, routeTransfer } from './route-split';

const ZERO = new Prisma.Decimal(0);
/** A retried "Pay" within this window reuses the same Razorpay order. */
const ORDER_REUSE_MS = 10 * 60_000;
/** Razorpay requires payment links to stay valid for at least 15 minutes. */
const LINK_TTL_MS = 16 * 60_000;
const WEBHOOK_EVENTS = new Set<string>(
  razorpayWebhookEventSchema.options.map(({ shape }) => shape.event.value),
);
const TRANSFER_EVENTS = new Set<string>(razorpayTransferWebhookSchema.shape.event.options);
const PRODUCT_EVENTS = new Set<string>(ROUTE_PRODUCT_EVENTS);

/** The authenticated guest (from `QrGuestService`) a checkout is for. */
export type GuestPaymentContext = {
  restaurantId: string;
  sessionId: string;
  guestId: string;
  guestName: string;
  tableId: string;
  tableNumber: string;
  captainUserId: string | null;
  restaurantName: string;
  currency: string;
  /** The restaurant's current rates, for a visit whose bill isn't generated yet. */
  rates: BillRates;
};

/** A payment Razorpay reports as paid, from `/verify`, a webhook or a status refresh. */
type Capture = {
  razorpayPaymentId: string;
  method: string | null;
  webhookEventId?: string;
};

export function toPaise(amount: Prisma.Decimal): number {
  return amount.mul(100).toDecimalPlaces(0, Prisma.Decimal.ROUND_HALF_UP).toNumber();
}

/**
 * REST-121: Razorpay checkout for QR guests (full bill or a split share), payment links / dynamic
 * QR for staff, and the single idempotent capture path that `/verify`, webhooks and status
 * refreshes all go through. A payment is applied at most once per transaction row (row lock +
 * status), and the bill keeps its one COMPLETED payment (partial unique index).
 */
@Injectable()
export class RazorpayPaymentsService implements OnModuleInit {
  private readonly logger = new Logger(RazorpayPaymentsService.name);

  constructor(
    private readonly settings: RazorpaySettingsService,
    private readonly repository: PaymentGatewayRepository,
    private readonly qrGuests: QrGuestRepository,
    private readonly bills: BillsService,
    private readonly realtime: QrRealtimePublisher,
    private readonly notifications: NotificationsService,
  ) {}

  onModuleInit(): void {
    // BillsModule can't import this module (it imports BillsModule), so bills ask through a hook.
    this.bills.useOpenPaymentLinkCloser((restaurantId, billId) =>
      this.closeOpenLinks(restaurantId, { billId }),
    );
  }

  /**
   * Closes the payment links still payable on a bill (the staff link/QR and guest share QRs) or on
   * one share, before staff settle, cancel or re-price it another way, so a guest can't pay twice
   * or pay a stale total. Throws 409 when Razorpay reports one was just paid, and 503 while a
   * close isn't confirmed. A link past its expiry is only checked: Razorpay no longer takes it.
   */
  async closeOpenLinks(
    restaurantId: string,
    target: { billId: string } | { qrShareId: string },
  ): Promise<void> {
    const paidMessage =
      'qrShareId' in target
        ? 'This share was just paid online'
        : 'This bill was just paid online. Refresh to see it.';
    const links = await this.repository.findOpenLinks(restaurantId, target);
    for (const link of links) {
      if (link.expiresAt && link.expiresAt.getTime() <= Date.now()) {
        const latest = await this.reconcileLink(link);
        if (latest.status === 'CAPTURED') throw new ConflictException(paidMessage);
        if (latest.status === 'CREATED') await this.repository.markCancelled(link.id);
        continue;
      }
      await this.cancelLink(link, paidMessage);
    }
  }

  private async requireGateway(restaurantId: string): Promise<RestaurantGateway> {
    const active = await this.settings.active(restaurantId);
    if (!active) {
      throw new ServiceUnavailableException('Online payment isn’t set up for this restaurant');
    }
    return active;
  }

  // ---------------------------------------------------------------------------
  // Guest (QR) checkout

  async guestOptions(context: GuestPaymentContext): Promise<QrPaymentOptionsResponse> {
    const [active, waiters] = await Promise.all([
      this.settings.active(context.restaurantId),
      this.tipRecipients(context.restaurantId, context.captainUserId),
    ]);
    return {
      enabled: active !== null,
      provider: active?.gateway.provider ?? 'razorpay',
      tipPresets: [...RAZORPAY_TIP_PRESETS],
      maxTip: RAZORPAY_MAX_TIP,
      waiters: waiters.map((waiter) => ({ ...waiter, name: firstName(waiter.name) })),
      defaultWaiterId: waiters.find((waiter) => waiter.isTableCaptain)?.id ?? null,
    };
  }

  async createGuestOrder(
    context: GuestPaymentContext,
    rawInput: QrRazorpayOrderRequest,
  ): Promise<QrRazorpayOrderResponse> {
    const active = await this.requireGateway(context.restaurantId);
    const input = qrRazorpayOrderRequestSchema.parse(rawInput);
    const tipAmount = new Prisma.Decimal(input.tipAmount);
    const recipient = await this.resolveTipRecipient(
      context.restaurantId,
      tipAmount,
      input.tipRecipientUserId,
    );

    // Validate the share against the live bill under the session lock.
    const share = await this.qrGuests.withLockedSession(
      context.restaurantId,
      context.sessionId,
      async (tx, locked) => {
        if (locked?.status !== 'OPEN') throw new GoneException('This visit has ended');
        const found = await this.qrGuests.findShareForGuest(
          tx,
          context.restaurantId,
          context.sessionId,
          input.shareId,
        );
        if (!found) throw new NotFoundException('Share not found');
        if (found.status === 'PAID') throw new ConflictException('This share is already paid');
        if (found.guestId && found.guestId !== context.guestId) {
          throw new ForbiddenException('This share belongs to someone else at the table');
        }
        const session = await this.qrGuests.findSessionView(
          context.restaurantId,
          context.sessionId,
        );
        if (!session?.order) throw new ConflictException('There is no bill yet');
        const bill = computeSessionBill(session, context.rates);
        if (bill.settled || bill.remaining.lte(0)) {
          throw new ConflictException('This bill is already paid');
        }
        if (found.amount.lte(0)) throw new BadRequestException('Nothing to pay on this share');
        if (found.amount.gt(bill.remaining)) {
          throw new ConflictException(
            `Only ${formatRupees(bill.remaining.toFixed(2))} is left to pay. Split again.`,
          );
        }
        if (!found.guestId) {
          await this.repository.claimShare(tx, found.id, context.guestId, context.guestName);
        }
        return { id: found.id, amount: found.amount, orderId: session.order.id };
      },
    );

    // Paying in the app replaces a QR someone showed for this share, so it can't be paid twice.
    const openLink = await this.repository.findOpenShareLink(context.restaurantId, share.id);
    if (openLink) {
      const latest = await this.reconcileLink(openLink);
      if (latest.status === 'CAPTURED') throw new ConflictException('This share was just paid');
      if (latest.status === 'CREATED') await this.cancelLink(latest);
    }

    const totalAmount = share.amount.plus(tipAmount);
    const reusable = await this.repository.findReusableGuestOrder({
      restaurantId: context.restaurantId,
      qrShareId: share.id,
      provider: active.gateway.provider,
      razorpayCredentialId: active.credentialId,
      routeAccountId: active.route?.accountId ?? null,
      tipAmount,
      tipRecipientUserId: recipient?.id ?? null,
      totalAmount,
      since: new Date(Date.now() - ORDER_REUSE_MS),
    });
    const transaction =
      reusable ??
      (await this.newGuestOrder(active, context, share, tipAmount, totalAmount, recipient));
    return this.orderResponse(active.gateway, context, transaction);
  }

  /** Client-side success: verify Checkout's signature, then capture and settle. */
  async verifyGuestPayment(
    context: GuestPaymentContext,
    input: QrRazorpayVerifyRequest,
  ): Promise<void> {
    const transaction = await this.repository.findByOrderId(
      context.restaurantId,
      input.razorpayOrderId,
    );
    if (!transaction || transaction.qrSessionId !== context.sessionId) {
      throw new NotFoundException('Payment not found');
    }
    const gateway = await this.settings.forTransaction(transaction);
    if (!gateway) throw new NotFoundException('Payment credentials not available');
    const valid = verifyCheckoutSignature(
      {
        orderId: input.razorpayOrderId,
        paymentId: input.razorpayPaymentId,
        signature: input.razorpaySignature,
      },
      gateway.keySecret,
    );
    if (!valid) throw new BadRequestException('Payment signature is invalid');
    if (transaction.provider === 'razorpay' && transaction.status !== 'CAPTURED') {
      const state = await this.callGateway(() => gateway.fetchOrderPayment(input.razorpayOrderId));
      if (state.status !== 'paid' || state.paymentId !== input.razorpayPaymentId) {
        throw new ConflictException('Razorpay has not confirmed this payment yet');
      }
      await this.capture(transaction, { razorpayPaymentId: state.paymentId, method: state.method });
      return;
    }
    if (
      transaction.status === 'CAPTURED' &&
      transaction.razorpayPaymentId !== input.razorpayPaymentId
    ) {
      throw new ConflictException('A different payment was already recorded for this order');
    }
    await this.capture(transaction, { razorpayPaymentId: input.razorpayPaymentId, method: null });
  }

  /**
   * A payment link (the guest app shows it as a QR) for an unpaid share, so someone without the app
   * open, usually the tablemate the share is for, can scan it and pay by UPI. Asking again reuses
   * the open link once it's checked with Razorpay, so a paid link is never replaced by a new one.
   * The payment settles through `capture` like any other: the share is marked paid, and the bill
   * settles once every share is.
   */
  async createGuestShareLink(context: GuestPaymentContext, shareId: string): Promise<RazorpayLink> {
    const { gateway, credentialId, route } = await this.requireGateway(context.restaurantId);
    const share = await this.lockPayableShare(context, shareId);

    const current = await this.repository.findOpenShareLink(context.restaurantId, share.id);
    if (current) {
      const latest = await this.reconcileLink(current);
      if (latest.status === 'CAPTURED') return toLink(latest);
      const reusable =
        latest.status === 'CREATED' &&
        latest.provider === gateway.provider &&
        latest.razorpayCredentialId === credentialId &&
        latest.routeAccountId === (route?.accountId ?? null) &&
        latest.totalAmount.equals(share.amount) &&
        (!latest.expiresAt || latest.expiresAt.getTime() > Date.now() + 60_000);
      if (reusable) return toLink(latest);
      if (latest.status === 'CREATED') await this.cancelLink(latest);
    }

    const generator = await this.repository.findSettlementUserId(
      context.restaurantId,
      context.tableId,
    );
    if (!generator) throw new ConflictException('Online payment isn’t available right now');
    const bill = await this.bills.ensureOpenBill(context.restaurantId, share.orderId, generator);
    if (bill.status !== 'OPEN') throw new ConflictException('This bill is already paid');
    const expiresAt = new Date(Date.now() + LINK_TTL_MS);
    const transactionId = randomUUID();
    const split = route ? routeSplit(route, share.amount, ZERO) : null;
    const link = await this.callGateway(() =>
      gateway.createPaymentLink({
        amountPaise: toPaise(share.amount),
        currency: context.currency,
        description: `${context.restaurantName} · Table ${context.tableNumber} · ${share.label}`,
        referenceId: `${bill.billNumber}-${share.id.slice(0, 8)}-${Date.now().toString(36)}`,
        expireBy: expiresAt,
        notes: {
          restaurant_id: context.restaurantId,
          bill_id: bill.id,
          qr_share_id: share.id,
          table: context.tableNumber,
        },
        transfers: split
          ? [
              routeTransfer(split, {
                transactionId,
                restaurantId: context.restaurantId,
                billId: bill.id,
              }),
            ]
          : undefined,
      }),
    );
    const created = await this.repository.create({
      id: transactionId,
      restaurantId: context.restaurantId,
      billId: bill.id,
      qrSessionId: context.sessionId,
      qrShareId: share.id,
      razorpayPaymentLinkId: link.id,
      paymentLinkUrl: link.shortUrl,
      baseAmount: share.amount,
      tipAmount: ZERO,
      tipRecipientUserId: null,
      tipRecipientName: null,
      totalAmount: share.amount,
      currency: context.currency,
      source: 'QR_GUEST',
      provider: gateway.provider,
      razorpayCredentialId: credentialId,
      ...routeColumns(split),
      expiresAt,
    });
    return toLink(created);
  }

  /** Fake mode only: stands in for someone scanning the share's QR and paying it. */
  async simulateGuestShareLinkPaid(
    context: GuestPaymentContext,
    shareId: string,
  ): Promise<RazorpayLink> {
    const active = await this.settings.active(context.restaurantId);
    if (!(active?.gateway instanceof FakeRazorpayGateway)) {
      throw new NotFoundException('Not available');
    }
    const link = await this.repository.findOpenShareLink(context.restaurantId, shareId);
    if (!link || link.provider !== 'fake' || link.qrSessionId !== context.sessionId) {
      throw new ConflictException('No open payment link');
    }
    await this.capture(link, { razorpayPaymentId: active.gateway.newPaymentId(), method: 'upi' });
    return toLink((await this.repository.findById(context.restaurantId, link.id))!);
  }

  /** Checks an unpaid share at this visit against the live bill, under the session lock. */
  private lockPayableShare(
    context: GuestPaymentContext,
    shareId: string,
  ): Promise<{ id: string; amount: Prisma.Decimal; label: string; orderId: string }> {
    return this.qrGuests.withLockedSession(
      context.restaurantId,
      context.sessionId,
      async (tx, locked) => {
        if (locked?.status !== 'OPEN') throw new GoneException('This visit has ended');
        const found = await this.qrGuests.findShareForGuest(
          tx,
          context.restaurantId,
          context.sessionId,
          shareId,
        );
        if (!found) throw new NotFoundException('Share not found');
        if (found.status === 'PAID') throw new ConflictException('This share is already paid');
        const session = await this.qrGuests.findSessionView(
          context.restaurantId,
          context.sessionId,
        );
        if (!session?.order) throw new ConflictException('There is no bill yet');
        const bill = computeSessionBill(session, context.rates);
        if (bill.settled || bill.remaining.lte(0)) {
          throw new ConflictException('This bill is already paid');
        }
        if (found.amount.lte(0)) throw new BadRequestException('Nothing to pay on this share');
        if (found.amount.gt(bill.remaining)) {
          throw new ConflictException(
            `Only ${formatRupees(bill.remaining.toFixed(2))} is left to pay. Split again.`,
          );
        }
        const label = session.shares.find((item) => item.id === found.id)?.label ?? 'Share';
        return { id: found.id, amount: found.amount, label, orderId: session.order.id };
      },
    );
  }

  // ---------------------------------------------------------------------------
  // Staff POS: payment link / dynamic QR

  async billState(actor: Actor, billId: string, refresh: boolean): Promise<BillRazorpayState> {
    const bill = await this.requireBill(actor.restaurantId, billId);
    const defaultCaptain = bill.order.table.captainUserId ?? bill.order.reservation?.captainUserId;
    let link = await this.repository.findLatestStaffLink(actor.restaurantId, billId);
    if (refresh && link?.status === 'CREATED') link = await this.reconcileLink(link);
    const [active, waiters, captured] = await Promise.all([
      this.settings.active(actor.restaurantId),
      this.tipRecipients(actor.restaurantId, defaultCaptain ?? null),
      this.repository.findCapturedForBill(actor.restaurantId, billId),
    ]);
    return {
      enabled: active !== null,
      provider: active?.gateway.provider ?? 'razorpay',
      waiters,
      defaultTipRecipientId: waiters.find((waiter) => waiter.isTableCaptain)?.id ?? null,
      link: link ? toLink(link) : null,
      captured: captured.map(toLink),
    };
  }

  async createStaffLink(
    actor: Actor,
    billId: string,
    rawInput: CreateRazorpayLinkRequest,
  ): Promise<RazorpayLink> {
    const { gateway, credentialId, route } = await this.requireGateway(actor.restaurantId);
    const input = createRazorpayLinkRequestSchema.parse(rawInput);
    const bill = await this.requireBill(actor.restaurantId, billId);
    if (bill.status !== 'OPEN') throw new ConflictException('Only open bills can be collected');
    // A link charges the whole bill, so guest bills from a split and part-paid bills are collected
    // by hand (REST-132).
    if (bill.parentBillId)
      throw new ConflictException(
        "Record this guest's payment by hand. Online links are for whole bills.",
      );
    if (bill.payments.length)
      throw new ConflictException('This bill already has payments. Record the rest by hand.');
    const items = await this.bills.get(actor, { id: billId });
    const liveSubtotal = items.lines.reduce(
      (sum, line) => sum.plus(line.amount),
      new Prisma.Decimal(0),
    );
    if (!liveSubtotal.equals(bill.subtotal)) {
      throw new ConflictException('Order items have changed. Resync the bill before collecting.');
    }
    if (await this.repository.countPaidQrShares(actor.restaurantId, bill.orderId)) {
      throw new ConflictException('This bill has QR payments. Finish collecting in QR orders.');
    }
    const tipAmount = new Prisma.Decimal(input.tipAmount);
    const recipientId =
      input.tipRecipientUserId === undefined
        ? (bill.order.table.captainUserId ?? bill.order.reservation?.captainUserId ?? null)
        : input.tipRecipientUserId;
    const recipient = await this.resolveTipRecipient(actor.restaurantId, tipAmount, recipientId, {
      ignoreInactiveDefault: input.tipRecipientUserId === undefined,
    });
    const totalAmount = bill.totalAmount.plus(tipAmount);

    const current = await this.repository.findLatestStaffLink(actor.restaurantId, billId);
    if (current?.status === 'CREATED') {
      const same =
        current.provider === gateway.provider &&
        current.razorpayCredentialId === credentialId &&
        current.routeAccountId === (route?.accountId ?? null) &&
        current.totalAmount.equals(totalAmount) &&
        current.tipAmount.equals(tipAmount) &&
        current.tipRecipientUserId === (recipient?.id ?? null) &&
        (!current.expiresAt || current.expiresAt.getTime() > Date.now() + 60_000);
      if (same) return toLink(current);
      await this.cancelLink(current);
    }

    const expiresAt = new Date(Date.now() + LINK_TTL_MS);
    const transactionId = randomUUID();
    const split = route ? routeSplit(route, bill.totalAmount, tipAmount) : null;
    const link = await this.callGateway(() =>
      gateway.createPaymentLink({
        amountPaise: toPaise(totalAmount),
        currency: bill.restaurant.currency,
        description: `${bill.restaurant.name} · Table ${bill.order.table.tableNumber} · ${bill.billNumber}`,
        referenceId: `${bill.billNumber}-${Date.now().toString(36)}`,
        expireBy: expiresAt,
        notes: { restaurant_id: actor.restaurantId, bill_id: billId },
        transfers: split
          ? [routeTransfer(split, { transactionId, restaurantId: actor.restaurantId, billId })]
          : undefined,
      }),
    );
    const created = await this.repository.create({
      id: transactionId,
      restaurantId: actor.restaurantId,
      billId,
      razorpayPaymentLinkId: link.id,
      paymentLinkUrl: link.shortUrl,
      baseAmount: bill.totalAmount,
      tipAmount,
      tipRecipientUserId: recipient?.id ?? null,
      tipRecipientName: recipient?.name ?? null,
      totalAmount,
      currency: bill.restaurant.currency,
      source: 'STAFF_POS',
      provider: gateway.provider,
      razorpayCredentialId: credentialId,
      ...routeColumns(split),
      expiresAt,
    });
    return toLink(created);
  }

  /** Fake mode only: stands in for the guest paying the link (and Razorpay's webhook). */
  async simulateStaffLinkPaid(actor: Actor, billId: string): Promise<RazorpayLink> {
    const active = await this.settings.active(actor.restaurantId);
    if (!(active?.gateway instanceof FakeRazorpayGateway)) {
      throw new NotFoundException('Not available');
    }
    const link = await this.repository.findLatestStaffLink(actor.restaurantId, billId);
    if (!link || link.provider !== 'fake' || link.status !== 'CREATED') {
      throw new ConflictException('No open payment link');
    }
    await this.capture(link, { razorpayPaymentId: active.gateway.newPaymentId(), method: 'upi' });
    return toLink((await this.repository.findById(actor.restaurantId, link.id))!);
  }

  // ---------------------------------------------------------------------------
  // Webhook

  async handleWebhookEvent(
    restaurantId: string,
    raw: Buffer,
    signature: string,
    eventId?: string,
  ): Promise<void> {
    let body: unknown;
    try {
      body = JSON.parse(raw.toString('utf8'));
    } catch {
      throw new BadRequestException('Invalid webhook body');
    }
    const envelope = razorpayWebhookEnvelopeSchema.safeParse(body);
    if (!envelope.success) throw new BadRequestException('Invalid webhook body');
    const supported = WEBHOOK_EVENTS.has(envelope.data.event);
    const event = supported ? razorpayWebhookEventSchema.safeParse(body).data : undefined;
    if (supported && !event) throw new BadRequestException('Invalid Razorpay event payload');
    const payment = event?.payload.payment.entity;

    // An unverified payload can select a transaction only inside this restaurant.
    const transaction =
      event?.event === 'payment_link.paid'
        ? await this.repository.findByLinkId(restaurantId, event.payload.payment_link.entity.id)
        : payment?.order_id
          ? await this.repository.findByOrderId(restaurantId, payment.order_id)
          : null;
    const secret = transaction
      ? (await this.settings.forTransaction(transaction))?.webhookSecret
      : await this.settings.currentWebhookSecret(restaurantId);
    if (!secret || !verifyWebhookSignature(raw, signature, secret)) {
      throw new BadRequestException('Invalid webhook signature');
    }
    if (!transaction || !event) return;
    await this.applyPaymentEvent(transaction, event, eventId);
  }

  /**
   * Restro's platform webhook (Route): payments collected for restaurants, the transfers to their
   * linked accounts, and linked-account activation. One secret, so it is checked first.
   */
  async handleRouteWebhookEvent(raw: Buffer, signature: string, eventId?: string): Promise<void> {
    const secret = this.settings.routeWebhookSecret();
    if (!secret || !verifyWebhookSignature(raw, signature, secret)) {
      throw new BadRequestException('Invalid webhook signature');
    }
    let body: unknown;
    try {
      body = JSON.parse(raw.toString('utf8'));
    } catch {
      throw new BadRequestException('Invalid webhook body');
    }
    const envelope = razorpayWebhookEnvelopeSchema.safeParse(body);
    if (!envelope.success) throw new BadRequestException('Invalid webhook body');
    const name = envelope.data.event;

    if (WEBHOOK_EVENTS.has(name)) {
      const event = razorpayWebhookEventSchema.safeParse(body).data;
      if (!event) throw new BadRequestException('Invalid Razorpay event payload');
      const orderId = event.payload.payment.entity.order_id;
      const transaction =
        event.event === 'payment_link.paid'
          ? await this.repository.findRouteByLinkId(event.payload.payment_link.entity.id)
          : orderId
            ? await this.repository.findRouteByOrderId(orderId)
            : null;
      if (transaction) await this.applyPaymentEvent(transaction, event, eventId);
      return;
    }

    if (TRANSFER_EVENTS.has(name)) {
      const event = razorpayTransferWebhookSchema.safeParse(body).data;
      if (!event) throw new BadRequestException('Invalid Razorpay event payload');
      const transfer = event.payload.transfer.entity;
      const transactionId = transfer.notes?.transaction_id;
      if (!transactionId || !/^[0-9a-f-]{36}$/i.test(transactionId)) return;
      const { count } = await this.repository.updateRouteTransfer(
        transactionId,
        transfer.recipient,
        { id: transfer.id, status: transfer.status },
      );
      if (count && event.event === 'transfer.failed') {
        this.logger.warn(`Route transfer ${transfer.id} failed for transaction ${transactionId}`);
      }
      return;
    }

    if (PRODUCT_EVENTS.has(name)) {
      const event = razorpayRouteProductWebhookSchema.safeParse(body).data;
      if (!event) throw new BadRequestException('Invalid Razorpay event payload');
      const product = event.payload.merchant_product;
      const requirements = Array.isArray(product.data) ? [] : (product.data?.requirements ?? []);
      await this.settings.applyRouteProductEvent(product.entity.merchant_id, {
        id: product.entity.id,
        activationStatus: product.entity.activation_status,
        requirements: requirements.map((item) => ({
          field: item.field_reference ?? null,
          reason: item.reason_code ?? null,
          description: item.description ?? null,
          resolutionUrl: item.resolution_url ?? null,
        })),
      });
    }
  }

  private async applyPaymentEvent(
    transaction: GatewayTransaction,
    event: RazorpayWebhookEvent,
    eventId: string | undefined,
  ): Promise<void> {
    const payment = event.payload.payment.entity;
    switch (event.event) {
      case 'payment.captured':
      case 'payment_link.paid':
      case 'order.paid':
        await this.capture(transaction, {
          razorpayPaymentId: payment.id,
          method: payment.method ?? null,
          ...(eventId && { webhookEventId: eventId }),
        });
        return;
      case 'payment.failed':
        // Checkout lets the guest retry the same order, so a later capture still wins.
        if (transaction.source === 'QR_GUEST') {
          await this.repository.markFailed(transaction.id, payment.error_description ?? null);
        }
        return;
    }
  }

  // ---------------------------------------------------------------------------
  // Capture + settlement (shared by /verify, webhooks and refresh)

  /**
   * Applies a captured payment once: marks the transaction CAPTURED and, for a QR share, marks the
   * share PAID with its tip; then settles the bill when it is fully covered. Re-running it (a
   * duplicate webhook, `/verify` racing the webhook) only retries the settlement step.
   */
  async capture(transaction: GatewayTransaction, payment: Capture): Promise<void> {
    let applied = false;
    const outcome = await this.repository.withLockedTransaction(
      transaction,
      async (tx, locked, sessionOpen) => {
        if (!locked) throw new NotFoundException('Payment not found');
        if (payment.webhookEventId) {
          await this.repository.recordWebhookEvent(tx, payment.webhookEventId, locked.id);
        }
        if (locked.status === 'CAPTURED') {
          if (locked.razorpayPaymentId !== payment.razorpayPaymentId) {
            // A second, different payment against the same order/link: never apply it twice.
            this.logger.warn(
              `Extra Razorpay payment ${payment.razorpayPaymentId} on transaction ${locked.id}; refund it from the Razorpay dashboard`,
            );
            return null;
          }
          return locked;
        }
        const capturedAt = new Date();
        let note: string | null = null;
        if (locked.source === 'QR_GUEST') {
          note = await this.applyToShare(tx, locked, payment, sessionOpen, capturedAt);
        }
        await this.repository.markCaptured(tx, locked.id, {
          razorpayPaymentId: payment.razorpayPaymentId,
          method: payment.method,
          capturedAt,
          note,
        });
        applied = true;
        return locked;
      },
    );
    if (outcome?.source === 'QR_GUEST' && outcome.qrSessionId) {
      await this.settleSession(outcome.restaurantId, outcome.qrSessionId);
    } else if (outcome?.source === 'STAFF_POS') {
      await this.settleStaffLink(outcome, payment.razorpayPaymentId);
    }
    if (applied) await this.notifyPaymentReceived(transaction);
  }

  /** Tells the table's captain. Best effort: the payment has already committed. */
  private async notifyPaymentReceived({
    id,
    restaurantId,
    billId,
  }: GatewayTransaction): Promise<void> {
    try {
      const [payment, bill] = await Promise.all([
        this.repository.findById(restaurantId, id),
        this.repository.findBill(restaurantId, billId),
      ]);
      if (!payment || !bill) return;
      const { table, reservation } = bill.order;
      const captainId = table.captainUserId ?? reservation?.captainUserId;
      if (!captainId) return;
      const tip = payment.tipAmount.gt(0)
        ? `, including a ${formatRupees(payment.tipAmount.toFixed(2))} tip`
        : '';
      const received = `${formatRupees(payment.totalAmount.toFixed(2))} received online${tip}.`;
      const title = payment.failureReason
        ? `Payment needs attention · Table ${table.tableNumber}`
        : bill.status === 'PAID'
          ? `Table ${table.tableNumber} has paid in full`
          : `Payment received · Table ${table.tableNumber}`;
      await this.notifications.deliver(
        restaurantId,
        [captainId],
        {
          type: NotificationType.PAYMENT_RECEIVED,
          title,
          // The saved reason can be long; keep the alert short.
          body: payment.failureReason ? `${received} Open the bill for details.` : received,
          entity: NotificationEntity.BILL,
          entityId: billId,
          tableId: table.id,
        },
        { url: `/billing/${billId}`, tag: `payment-${id}` },
      );
    } catch (error) {
      this.logger.warn('Payment notification failed', errorDiagnostics(error));
    }
  }

  /** Returns a note for staff when the money could not be applied to the bill. */
  private async applyToShare(
    tx: Prisma.TransactionClient,
    transaction: GatewayTransaction,
    payment: Capture,
    sessionOpen: boolean,
    paidAt: Date,
  ): Promise<string | null> {
    const refund = 'Paid after the bill was settled. Refund it from the Razorpay dashboard.';
    if (!sessionOpen || !transaction.qrSessionId) return refund;
    const [session, restaurant] = await Promise.all([
      this.qrGuests.findSessionView(transaction.restaurantId, transaction.qrSessionId, tx),
      this.repository.findRestaurant(transaction.restaurantId),
    ]);
    if (!session?.order || !restaurant) return refund;
    const { remaining, settled } = computeSessionBill(session, restaurantBillRates(restaurant));
    if (settled || remaining.lte(0)) return refund;
    if (transaction.baseAmount.gt(remaining)) {
      return 'This payment exceeded the remaining balance and was not applied. Refund the full payment from the Razorpay dashboard.';
    }
    const shareData = {
      amount: transaction.baseAmount,
      tipAmount: transaction.tipAmount,
      tipRecipientUserId: transaction.tipRecipientUserId,
      razorpayPaymentId: payment.razorpayPaymentId,
      paidAt,
    };
    if (
      transaction.qrShareId &&
      (await this.repository.markSharePaidOnline(tx, transaction.qrShareId, shareData))
    ) {
      return null;
    }
    // The share was replaced by a re-split (or paid another way) while checkout was open. Keep the
    // money on the bill as its own paid share if it still fits.
    await this.repository.createPaidOnlineShare(tx, {
      ...shareData,
      restaurantId: transaction.restaurantId,
      sessionId: transaction.qrSessionId,
      label: 'Paid online',
    });
    return null;
  }

  /**
   * Settles the QR table's bill once paid shares cover it: one COMPLETED payment with the tips
   * aggregated, order completed, table to cleaning, session closed (guests see "All paid").
   */
  async settleSession(restaurantId: string, sessionId: string): Promise<void> {
    const [session, restaurant] = await Promise.all([
      this.qrGuests.findSessionView(restaurantId, sessionId),
      this.repository.findRestaurant(restaurantId),
    ]);
    if (!session || !restaurant) return;
    const computed = computeSessionBill(session, restaurantBillRates(restaurant));
    await this.realtime.publish(restaurantId, [sessionId], {
      kind: 'bill.changed',
      tableId: session.tableId,
    });
    if (computed.settled || !session.order) return;
    if (!computed.paid.gt(0) || !computed.paid.equals(computed.totals.payable)) return;
    try {
      const generator = await this.repository.findSettlementUserId(restaurantId, session.tableId);
      if (!generator) throw new Error('No active user to generate the bill');
      const orderId = session.order.id;
      await this.bills.ensureOpenBill(restaurantId, orderId, generator);
      const settlement = await this.repository.transaction((tx) =>
        this.bills.settleQrSession({ restaurantId, userId: null }, tx, orderId, sessionId),
      );
      await this.bills.announceClosedSessions(
        restaurantId,
        settlement.tableId,
        settlement.closedSessions,
      );
      await this.bills.sendQrSettlementReceipts({ restaurantId }, settlement.billId);
    } catch (error) {
      const latest = await this.qrGuests.findSessionView(restaurantId, sessionId);
      if (latest && computeSessionBill(latest, restaurantBillRates(restaurant)).settled) return;
      // The money is safe on the shares; staff can retry with "Close paid bill" in QR orders.
      this.logger.warn('Online-paid QR bill could not be settled', errorDiagnostics(error));
    }
  }

  private async settleStaffLink(
    transaction: GatewayTransaction,
    razorpayPaymentId: string,
  ): Promise<void> {
    const bill = await this.repository.findBill(transaction.restaurantId, transaction.billId);
    if (!bill || bill.status === 'PAID') {
      if (bill?.status === 'PAID') {
        const reference = await this.repository.findCompletedPaymentReference(bill.id);
        if (reference === razorpayPaymentId && transaction.failureReason) {
          await this.repository.setFailureReason(transaction.id, null);
        } else if (reference !== razorpayPaymentId && !transaction.failureReason) {
          await this.repository.setFailureReason(
            transaction.id,
            'The bill was already settled another way. Refund this payment from the Razorpay dashboard.',
          );
        }
      }
      return;
    }
    const tipBreakdown: TipBreakdownEntry[] = transaction.tipAmount.gt(0)
      ? [
          {
            userId: transaction.tipRecipientUserId,
            name: transaction.tipRecipientName,
            amount: transaction.tipAmount.toFixed(2),
            razorpayPaymentId,
          },
        ]
      : [];
    try {
      await this.bills.recordPayment(
        { restaurantId: transaction.restaurantId, userId: null },
        transaction.billId,
        {
          paymentMethod: 'RAZORPAY',
          amount: transaction.totalAmount.toFixed(2),
          tipAmount: transaction.tipAmount.toFixed(2),
          referenceNumber: razorpayPaymentId,
          tipBreakdown,
        },
      );
      await this.repository.setFailureReason(transaction.id, null);
    } catch (error) {
      // A webhook and a refresh can both see an open bill before the first settlement commits.
      if ((await this.repository.findCompletedPaymentReference(bill.id)) === razorpayPaymentId) {
        await this.repository.setFailureReason(transaction.id, null);
      } else {
        const reason = error instanceof HttpException ? error.message : 'Unexpected error';
        this.logger.warn(
          'Razorpay link payment could not settle the bill',
          errorDiagnostics(error),
        );
        await this.repository.setFailureReason(
          transaction.id,
          `Payment received, but the bill couldn't be closed: ${reason}`,
        );
      }
    }
    await this.realtime.publish(transaction.restaurantId, [], {
      kind: 'bill.changed',
      tableId: bill.order.table.id,
    });
  }

  // ---------------------------------------------------------------------------

  private async newGuestOrder(
    { gateway, credentialId, route }: RestaurantGateway,
    context: GuestPaymentContext,
    share: { id: string; amount: Prisma.Decimal; orderId: string },
    tipAmount: Prisma.Decimal,
    totalAmount: Prisma.Decimal,
    recipient: { id: string; name: string } | null,
  ): Promise<GatewayTransaction> {
    const generator = await this.repository.findSettlementUserId(
      context.restaurantId,
      context.tableId,
    );
    if (!generator) throw new ConflictException('Online payment isn’t available right now');
    const bill = await this.bills.ensureOpenBill(context.restaurantId, share.orderId, generator);
    if (bill.status !== 'OPEN') throw new ConflictException('This bill is already paid');
    const transactionId = randomUUID();
    const split = route ? routeSplit(route, share.amount, tipAmount) : null;
    const order = await this.callGateway(() =>
      gateway.createOrder({
        amountPaise: toPaise(totalAmount),
        currency: context.currency,
        receipt: `${bill.billNumber}-${share.id.slice(0, 8)}`,
        notes: {
          restaurant_id: context.restaurantId,
          bill_id: bill.id,
          qr_share_id: share.id,
          table: context.tableNumber,
        },
        transfers: split
          ? [
              routeTransfer(split, {
                transactionId,
                restaurantId: context.restaurantId,
                billId: bill.id,
              }),
            ]
          : undefined,
      }),
    );
    return this.repository.create({
      id: transactionId,
      restaurantId: context.restaurantId,
      billId: bill.id,
      qrSessionId: context.sessionId,
      qrShareId: share.id,
      razorpayOrderId: order.id,
      baseAmount: share.amount,
      tipAmount,
      tipRecipientUserId: recipient?.id ?? null,
      tipRecipientName: recipient?.name ?? null,
      totalAmount,
      currency: context.currency,
      source: 'QR_GUEST',
      provider: gateway.provider,
      razorpayCredentialId: credentialId,
      ...routeColumns(split),
      expiresAt: null,
    });
  }

  private async orderResponse(
    gateway: RazorpayGateway,
    context: GuestPaymentContext,
    transaction: GatewayTransaction,
  ): Promise<QrRazorpayOrderResponse> {
    const orderId = transaction.razorpayOrderId!;
    let fake: QrRazorpayOrderResponse['fake'];
    if (gateway instanceof FakeRazorpayGateway) {
      const paymentId = gateway.newPaymentId();
      fake = {
        razorpayPaymentId: paymentId,
        razorpaySignature: checkoutSignature(orderId, paymentId, gateway.keySecret),
      };
    }
    return {
      transactionId: transaction.id,
      provider: gateway.provider,
      keyId: gateway.keyId,
      razorpayOrderId: orderId,
      amountPaise: toPaise(transaction.totalAmount),
      currency: transaction.currency,
      baseAmount: transaction.baseAmount.toFixed(2),
      tipAmount: transaction.tipAmount.toFixed(2),
      totalAmount: transaction.totalAmount.toFixed(2),
      restaurantName: context.restaurantName,
      description: `Table ${context.tableNumber}`,
      prefill: {
        name: context.guestName,
        contact: await this.repository.findGuestPhone(context.guestId),
      },
      ...(fake && { fake }),
    };
  }

  private async tipRecipients(
    restaurantId: string,
    captainUserId: string | null,
  ): Promise<TipRecipientOption[]> {
    const users = await this.repository.findTipRecipients(restaurantId);
    return users.map((user) => ({ ...user, isTableCaptain: user.id === captainUserId }));
  }

  private async resolveTipRecipient(
    restaurantId: string,
    tipAmount: Prisma.Decimal,
    userId: string | null | undefined,
    options: { ignoreInactiveDefault?: boolean } = {},
  ): Promise<{ id: string; name: string } | null> {
    if (tipAmount.lt(0)) throw new BadRequestException({ message: ['tipAmount: Enter a tip'] });
    if (!userId || tipAmount.equals(ZERO)) return null;
    const user = await this.repository.findActiveUser(restaurantId, userId);
    if (!user) {
      if (options.ignoreInactiveDefault) return null;
      throw new BadRequestException({
        message: ['tipRecipientUserId: Choose an active staff member'],
      });
    }
    return user;
  }

  private async requireBill(
    restaurantId: string,
    billId: string,
  ): Promise<NonNullable<Awaited<ReturnType<PaymentGatewayRepository['findBill']>>>> {
    const bill = await this.repository.findBill(restaurantId, billId);
    if (!bill) throw new NotFoundException('Bill not found');
    return bill;
  }

  private async reconcileLink(link: GatewayTransaction): Promise<GatewayTransaction> {
    try {
      const gateway = await this.settings.forTransaction(link);
      if (!gateway) return link;
      const state = await gateway.fetchPaymentLink(link.razorpayPaymentLinkId!);
      if (state.status === 'paid') {
        await this.capture(link, { razorpayPaymentId: state.paymentId, method: state.method });
      } else if (state.status === 'cancelled' || state.status === 'expired') {
        await this.repository.markCancelled(link.id);
      }
    } catch (error) {
      this.logger.warn('Razorpay link status check failed', errorDiagnostics(error));
    }
    return (await this.repository.findById(link.restaurantId, link.id)) ?? link;
  }

  private async cancelLink(
    link: GatewayTransaction,
    paidMessage = 'This bill was just paid',
  ): Promise<void> {
    if (!link.razorpayPaymentLinkId) {
      throw new ConflictException('There is no payment link to cancel');
    }
    try {
      const gateway = await this.settings.forTransaction(link);
      if (gateway) {
        await gateway.cancelPaymentLink(link.razorpayPaymentLinkId);
      } else if (link.provider !== 'fake') {
        throw new ServiceUnavailableException('Previous payment credentials unavailable');
      }
    } catch (error) {
      // Already paid/expired links refuse to cancel; the status check below sorts it out.
      this.logger.warn('Razorpay link could not be cancelled', errorDiagnostics(error));
      const latest = await this.reconcileLink(link);
      if (latest.status === 'CAPTURED') throw new ConflictException(paidMessage);
      if (latest.status === 'CANCELLED') return;
      throw new ServiceUnavailableException(
        'Razorpay hasn’t confirmed that the previous payment link is closed. Try again shortly.',
      );
    }
    await this.repository.markCancelled(link.id);
  }

  private async callGateway<T>(call: () => Promise<T>): Promise<T> {
    try {
      return await call();
    } catch (error) {
      if (error instanceof RazorpayGatewayError) {
        this.logger.warn(error.message, errorDiagnostics(error));
        throw new ServiceUnavailableException(
          'Online payment isn’t available right now. Try again or pay at the table.',
        );
      }
      throw error;
    }
  }
}

/** Route columns of a new transaction (all null for the restaurant's own keys). */
function routeColumns(split: RouteSplit | null) {
  return {
    routeAccountId: split?.accountId ?? null,
    routeTransferAmount: split?.transferAmount ?? null,
    platformFeeAmount: split?.platformFee ?? null,
  };
}

function toLink(transaction: GatewayTransaction): RazorpayLink {
  return {
    transactionId: transaction.id,
    status: transaction.status,
    paymentLinkUrl: transaction.paymentLinkUrl,
    baseAmount: transaction.baseAmount.toFixed(2),
    tipAmount: transaction.tipAmount.toFixed(2),
    totalAmount: transaction.totalAmount.toFixed(2),
    currency: transaction.currency,
    tipRecipient:
      transaction.tipRecipientUserId && transaction.tipRecipientName
        ? { id: transaction.tipRecipientUserId, name: transaction.tipRecipientName }
        : null,
    expiresAt: transaction.expiresAt?.toISOString() ?? null,
    razorpayPaymentId: transaction.razorpayPaymentId,
    method: transaction.method,
    capturedAt: transaction.capturedAt?.toISOString() ?? null,
    failureReason: transaction.failureReason,
    createdAt: transaction.createdAt.toISOString(),
  };
}
