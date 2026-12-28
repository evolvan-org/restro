import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type {
  Bill,
  BillCancellationReasonsResponse,
  BillInvoice,
  BillListQuery,
  BillListResponse,
  BillPayments,
  BillPrint,
  BillPrintChannel,
  BillReceiptRecipient,
  BillSectionTotals,
  BillTableTotalsResponse,
  BillTimeline,
  BillTimelineQuery,
  BillTotals,
  BillTotalsQuery,
  CancelBillRequest,
  CompBillLineRequest,
  ManagerApproval,
  PaymentTender,
  RecordFailedPaymentRequest,
  RecordFailedPaymentResponse,
  RecordPaymentRequest,
  RecordPaymentResponse,
  SendBillReceiptRequest,
  SendBillReceiptResponse,
  SettledPaymentMethod,
  SplitBillRequest,
  SplitBillResponse,
  TipBreakdownEntry,
  UpdateBillRequest,
  UpdateServiceChargeRequest,
  WaPaymentExtension,
} from '@rms/api-contract';
import { API_ERROR_CODES, paymentTendersSchema, tipBreakdownSchema } from '@rms/api-contract';
import { Prisma } from '@rms/db';
import { Permission } from '@rms/permissions';
import { BillTotalsError, buildPageMeta, discountToAmount, percentRateOf } from '@rms/shared';

import { actorCan } from '../common/auth/actor-permissions';
import type { Actor } from '../common/auth/authenticated-request';
import { RateLimitService } from '../common/rate-limit/rate-limit.service';
import { EmailService } from '../email/email.service';
import { EmailDeliveryError } from '../email/email.types';
import { LossFlagService } from '../loss/loss-flag.service';
import { QrRealtimePublisher } from '../notifications/qr-realtime.publisher';
import { WhatsAppSettingsRepository } from '../restaurant/whatsapp-settings.repository';
import { WhatsAppService } from '../whatsapp/whatsapp.service';
import { BillApprovalService } from './bill-approval.service';
import { planSplit } from './bill-split';
import {
  balanceDue,
  billedUnits,
  billingSubtotal,
  billRates,
  calculateBill,
  clampSavedDiscount,
  financialYear,
  isOrderServed,
  needsDiscountApproval,
  ORDER_NOT_SERVED_MESSAGE,
  restaurantBillRates,
  roundMoney,
  summarizePayments,
} from './billing-calc';
import { toBill, toPayment } from './bills.mapper';
import {
  type BillRecord,
  BillsRepository,
  type LockedBillingContext,
  PaymentConflictError,
  type TableTotalsRow,
} from './bills.repository';
import { formatMoney, paymentMethodLabel, receiptFileName, renderReceiptPdf } from './receipt-pdf';
import { maskRecipient, pickReceiptRecipient, qrSettlementRecipients } from './receipt-recipients';

/** Who is acting on a bill. `userId` is null when a guest or the payment gateway settles it. */
export type BillingActor = Pick<Actor, 'restaurantId'> & { userId: string | null };

/** A settlement request: the manual input, or an online (Razorpay) payment. */
export type SettlementInput = Omit<RecordPaymentRequest, 'paymentMethod'> & {
  paymentMethod: SettledPaymentMethod;
  tipBreakdown?: TipBreakdownEntry[];
};

/**
 * Closes a bill's open online payment links (REST-121). Throws when one was just paid or can't be
 * confirmed closed, so staff never take a second payment for a bill a guest can still pay online.
 */
export type OpenPaymentLinkCloser = (restaurantId: string, billId: string) => Promise<void>;

@Injectable()
export class BillsService {
  private readonly logger = new Logger(BillsService.name);
  private closeOpenPaymentLinks: OpenPaymentLinkCloser = async () => undefined;

  constructor(
    private readonly repository: BillsRepository,
    private readonly qrRealtime: QrRealtimePublisher,
    private readonly flags: LossFlagService,
    private readonly whatsApp: WhatsAppService,
    private readonly waRepo: WhatsAppSettingsRepository,
    private readonly approval: BillApprovalService,
    private readonly limits: RateLimitService,
    private readonly email: EmailService,
  ) {}

  /** Registered by the payments module, which depends on this one (so it can't be injected). */
  useOpenPaymentLinkCloser(closer: OpenPaymentLinkCloser): void {
    this.closeOpenPaymentLinks = closer;
  }

  cancellationReasons(actor: Actor): Promise<BillCancellationReasonsResponse> {
    return this.repository.cancellationReasons(actor.restaurantId);
  }

  generate(
    actor: Pick<Actor, 'restaurantId' | 'userId'>,
    orderId: string,
    outer?: Prisma.TransactionClient,
  ): Promise<Bill> {
    return this.repository.withLockedOrder(
      actor.restaurantId,
      { orderId },
      async (context) => {
        if (!context.order) throw new NotFoundException('Order not found');
        if (context.order.status !== 'SUBMITTED')
          throw new ConflictException('Only a submitted order can be billed');
        this.requireSentItems(context.order);
        this.requireServed(context.order);
        if (context.bill?.status === 'SPLIT')
          throw new ConflictException('This bill is split. Unsplit it to change the bill.');
        if (context.bill?.status === 'PAID')
          throw new ConflictException('Paid bills cannot be regenerated');
        if (context.bill?.status === 'OPEN') return toBill(context.bill);
        const restaurant = await context.restaurant();
        // A regenerated bill keeps its snapshot rates, so its tax can't change under the guest.
        const rates = context.bill ? billRates(context.bill) : restaurantBillRates(restaurant);
        const amounts = calculateBill({
          lines: context.order.items,
          rates,
          discountAmount: new Prisma.Decimal(0),
        });
        if (context.bill) {
          await context.assertDayOpen(context.bill.businessDate);
          const regenerated = await context.update({
            ...amounts,
            discountApprovedById: null,
            status: 'OPEN',
            cancellationReason: null,
            // A cancelled bill that is billed again belongs to the day it is regenerated on.
            businessDate: await context.resolveBusinessDate(new Date()),
          });
          await context.addEvent({
            kind: 'REGENERATED',
            actorId: actor.userId,
            data: { totalAmount: amounts.totalAmount.toFixed(2) },
          });
          return toBill(regenerated);
        }
        const generatedAt = new Date();
        const billNumber = await context.nextNumber(
          financialYear(generatedAt, restaurant.timezone),
        );
        const created = await context.create({
          ...amounts,
          gstRate: rates.gstRate,
          vatRate: rates.vatRate,
          serviceChargeRate: rates.serviceChargeRate,
          serviceChargeRemoved: false,
          discountApprovedById: null,
          billNumber,
          generatedAt,
          businessDate: await context.resolveBusinessDate(generatedAt),
          generatedByUserId: actor.userId,
        });
        await context.addEvent({
          kind: 'GENERATED',
          actorId: actor.userId,
          billId: created.id,
          data: { totalAmount: amounts.totalAmount.toFixed(2) },
        });
        return toBill(created);
      },
      false,
      outer,
    );
  }

  async get(actor: Actor, target: { id: string } | { orderId: string }): Promise<Bill> {
    return toBill(this.requireBill(await this.repository.find(actor.restaurantId, target)));
  }

  /**
   * Records a print before it happens and decides its copy (REST-134). Proforma prints are only
   * logged. The first paid print is the ORIGINAL; later ones are DUPLICATE and need bill:reprint or
   * a manager's approval. The counter is claimed atomically, so concurrent first prints can't both
   * be the original.
   */
  async recordPrint(
    actor: Actor,
    billId: string,
    input: { channel: BillPrintChannel; approval?: ManagerApproval },
  ): Promise<BillPrint> {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const bill = this.requireBill(await this.repository.find(actor.restaurantId, { id: billId }));
      if (bill.status === 'CANCELLED') {
        throw new ConflictException('Cancelled bills cannot be printed');
      }
      if (bill.status !== 'PAID') {
        await this.repository.recordEvent(actor.restaurantId, billId, {
          kind: 'PRINTED',
          actorId: actor.userId,
          data: { channel: input.channel, copy: 'PROFORMA' },
        });
        return { copy: 'PROFORMA', printCount: bill.paidPrintCount };
      }
      const approvedById =
        bill.paidPrintCount >= 1
          ? await this.approval.approve(actor, input.approval, Permission.BILL_REPRINT)
          : null;
      const printCount = await this.repository.claimPaidPrint(
        actor.restaurantId,
        billId,
        bill.paidPrintCount,
      );
      if (printCount === null) continue; // another print won; re-read (and gate) once more
      const copy = printCount === 1 ? 'ORIGINAL' : 'DUPLICATE';
      await this.repository.recordEvent(actor.restaurantId, billId, {
        kind: copy === 'ORIGINAL' ? 'PRINTED' : 'REPRINTED',
        actorId: actor.userId,
        approvedById: approvedById && approvedById !== actor.userId ? approvedById : null,
        data: { channel: input.channel, copy, printNumber: printCount },
      });
      return { copy, printCount };
    }
    throw new ConflictException('The bill is being printed elsewhere. Try again.');
  }

  async list(actor: Actor, query: BillListQuery): Promise<BillListResponse> {
    const { items, total } = await this.repository.list(actor.restaurantId, query);
    return {
      data: items.map((bill) => ({
        ...toBill(bill),
        ...(query.includePaymentMethod
          ? { paymentMethod: bill.payments?.[0]?.paymentMethod ?? null }
          : {}),
      })),
      meta: buildPageMeta(query.page, query.pageSize, total),
    };
  }

  timeline(actor: Actor, query: BillTimelineQuery): Promise<BillTimeline> {
    return this.repository.timeline(actor.restaurantId, query);
  }

  async tableTotals(actor: Actor, query: BillTotalsQuery): Promise<BillTableTotalsResponse> {
    const { range, rows } = await this.repository.tableTotals(actor.restaurantId, query);
    if (query.tableId && rows.length === 0) throw new NotFoundException('Table not found');
    const sections: BillSectionTotals[] = [];
    for (const row of rows) {
      let section = sections.at(-1);
      if (section?.id !== row.sectionId) {
        section = {
          id: row.sectionId,
          name: row.sectionName,
          sortOrder: row.sectionSortOrder,
          totals: zeroTotals(),
          tables: [],
        };
        sections.push(section);
      }
      const totals = rowTotals(row);
      section.tables.push({
        id: row.tableId,
        tableNumber: row.tableNumber,
        isActive: row.isActive,
        capacity: row.capacity,
        totals,
      });
      section.totals = addTotals(section.totals, totals);
    }
    return {
      range: {
        from: range.from,
        to: range.to,
        allTime: query.preset === undefined && query.from === undefined && query.to === undefined,
      },
      timezone: range.timezone,
      currency: range.currency,
      totals: sections.reduce((sum, section) => addTotals(sum, section.totals), zeroTotals()),
      sections,
    };
  }

  async update(actor: Actor, billId: string, input: UpdateBillRequest): Promise<Bill> {
    if (input.discount && !actorCan(actor, Permission.BILL_DISCOUNT))
      throw new ForbiddenException('Missing bill discount permission');
    // A discount or resync can change the total, so a link for the old total must not stay payable.
    await this.closeOpenPaymentLinks(actor.restaurantId, billId);
    const { bill, discountChanged } = await this.repository.withLockedOrder(
      actor.restaurantId,
      { billId },
      async (context) => {
        const current = this.requireEditable(context.bill);
        await context.assertDayOpen(current.businessDate);
        if (!input.resyncItems) this.requireItemsInSync(current);
        const restaurant = await context.restaurant();
        const items = current.order.items;
        const subtotal = billingSubtotal(items);
        let discountAmount: Prisma.Decimal;
        let discountApprovedById = current.discountApprovedById;
        let approvedById: string | null = null;
        if (input.discount) {
          discountAmount = new Prisma.Decimal(
            toDiscountAmount(input.discount, subtotal.toFixed(2)),
          );
          if (discountAmount.gt(subtotal)) {
            throw new BadRequestException('Discount cannot exceed the bill subtotal');
          }
          // Approval runs inside the transaction: a 403 rolls the whole change back.
          if (needsDiscountApproval(discountAmount, subtotal, restaurant.maxDiscountPercent)) {
            approvedById = await this.approval.approve(actor, input.approval);
          }
          discountApprovedById = approvedById;
        } else {
          discountAmount = clampSavedDiscount(
            current.discountAmount,
            subtotal,
            restaurant.maxDiscountPercent,
            current.discountApprovedById !== null,
          );
        }
        const amounts = calculateBill({ lines: items, rates: billRates(current), discountAmount });
        if (amounts.totalAmount.lt(current.totalAmount)) {
          const shares = await context.paidQrShares();
          const paid = shares.reduce(
            (sum, share) => sum.plus(share.paidAmount ?? 0),
            new Prisma.Decimal(0),
          );
          if (paid.gt(amounts.totalAmount)) {
            throw new ConflictException(
              'The new total is less than the QR payments already collected',
            );
          }
        }
        const updated = await context.update({ ...amounts, discountApprovedById });
        const changed = !amounts.discountAmount.equals(current.discountAmount);
        if (changed) {
          await context.addEvent({
            kind: 'DISCOUNT_CHANGED',
            actorId: actor.userId,
            approvedById,
            reason: input.discountReason || null,
            data: {
              subtotal: amounts.subtotal.toFixed(2),
              discountBefore: current.discountAmount.toFixed(2),
              discountAfter: amounts.discountAmount.toFixed(2),
              discountPercent: percentRateOf(
                amounts.discountAmount.toFixed(2),
                amounts.subtotal.toFixed(2),
              ),
            },
          });
        }
        return { bill: toBill(updated), discountChanged: changed };
      },
    );
    if (discountChanged) {
      await this.flags.onDiscount(actor.restaurantId, bill.id, actor.userId);
    }
    return bill;
  }

  /** Removes (guest declined) or restores the optional service charge (REST-133). */
  async updateServiceCharge(
    actor: Actor,
    billId: string,
    input: UpdateServiceChargeRequest,
  ): Promise<Bill> {
    await this.closeOpenPaymentLinks(actor.restaurantId, billId);
    return this.repository.withLockedOrder(actor.restaurantId, { billId }, async (context) => {
      const current = this.requireEditable(context.bill);
      if (current.serviceChargeRate.isZero())
        throw new ConflictException('This bill has no service charge');
      const removed = !input.applied;
      if (current.serviceChargeRemoved === removed) return toBill(current);
      this.requireItemsInSync(current);
      const amounts = calculateBill({
        lines: current.order.items,
        rates: billRates({ ...current, serviceChargeRemoved: removed }),
        discountAmount: current.discountAmount,
      });
      const updated = await context.update({ ...amounts, serviceChargeRemoved: removed });
      await context.addEvent({
        kind: removed ? 'SERVICE_CHARGE_REMOVED' : 'SERVICE_CHARGE_RESTORED',
        actorId: actor.userId,
        reason: input.reason || null,
        data: {
          serviceChargeBefore: current.serviceChargeAmount.toFixed(2),
          serviceChargeAfter: amounts.serviceChargeAmount.toFixed(2),
          totalAmount: amounts.totalAmount.toFixed(2),
        },
      });
      return toBill(updated);
    });
  }

  /**
   * Sets how many billed units of a line are free (REST-133). An increase needs approval unless the
   * actor holds bill:approve-discount; reducing a comp does not.
   */
  async compLine(
    actor: Actor,
    billId: string,
    orderItemId: string,
    input: CompBillLineRequest,
  ): Promise<Bill> {
    if (!actorCan(actor, Permission.BILL_DISCOUNT))
      throw new ForbiddenException('Missing bill discount permission');
    await this.closeOpenPaymentLinks(actor.restaurantId, billId);
    return this.repository.withLockedOrder(actor.restaurantId, { billId }, async (context) => {
      const current = this.requireEditable(context.bill);
      this.requireItemsInSync(current);
      const line = current.order.items.find((item) => item.id === orderItemId);
      if (!line) throw new NotFoundException('Bill line not found');
      if (input.quantity > billedUnits(line))
        throw new BadRequestException('Cannot comp more units than are billed');
      const compedBefore = line.compedQuantity;
      if (input.quantity === compedBefore) return toBill(current);
      const approvedById =
        input.quantity > compedBefore ? await this.approval.approve(actor, input.approval) : null;
      await context.setCompedQuantity(orderItemId, input.quantity);

      // `current` was read before the write, so total the in-memory lines with the new comp.
      const lines = current.order.items.map((item) =>
        item.id === orderItemId ? { ...item, compedQuantity: input.quantity } : item,
      );
      const restaurant = await context.restaurant();
      const amounts = calculateBill({
        lines,
        rates: billRates(current),
        discountAmount: clampSavedDiscount(
          current.discountAmount,
          billingSubtotal(lines),
          restaurant.maxDiscountPercent,
          current.discountApprovedById !== null,
        ),
      });
      const updated = await context.update(amounts);
      await context.addEvent({
        kind: 'ITEM_COMPED',
        actorId: actor.userId,
        approvedById,
        reason: input.reason,
        data: {
          orderItemId,
          name: line.nameSnapshot ?? line.menuItem.name,
          compedBefore,
          compedAfter: input.quantity,
          compAmount: amounts.compAmount.toFixed(2),
        },
      });
      return toBill(updated);
    });
  }

  async cancel(actor: Actor, billId: string, input: CancelBillRequest): Promise<Bill> {
    await this.closeOpenPaymentLinks(actor.restaurantId, billId);
    const cancelled = await this.repository.withLockedOrder(
      actor.restaurantId,
      { billId },
      async (context) => {
        const bill = this.requireEditable(context.bill);
        await context.assertDayOpen(bill.businessDate);
        const updated = await context.update({
          status: 'CANCELLED',
          cancellationReason: input.reason || null,
        });
        await context.addEvent({
          kind: 'CANCELLED',
          actorId: actor.userId,
          reason: input.reason || null,
          data: { totalAmount: bill.totalAmount.toFixed(2) },
        });
        return toBill(updated);
      },
    );
    await this.flags.onBillCancelled(actor.restaurantId, cancelled.id, actor.userId);
    return cancelled;
  }

  async recordPayment(
    actor: BillingActor,
    billId: string,
    input: SettlementInput & WaPaymentExtension,
    qrSessionId?: string,
  ): Promise<RecordPaymentResponse> {
    if (!qrSessionId) {
      await this.confirmBillParty(actor, { billId }, input.billPartyReservationId, true);
    }
    // A Razorpay settlement comes from the captured link itself; any other payment closes them.
    if (input.paymentMethod !== 'RAZORPAY') {
      await this.closeOpenPaymentLinks(actor.restaurantId, billId);
    }
    const { response, closedSessions } = await this.settle(actor, billId, input, qrSessionId);
    await this.announceClosedSessions(actor.restaurantId, response.bill.table.id, closedSessions);
    // A part payment gets no receipt: the guest's receipt follows the payment that clears the bill.
    if (response.bill.status !== 'PAID') return response;

    // Best-effort WhatsApp receipt, after the transaction commits: to the number the cashier
    // typed, else the guest's number on file. "Don't send" (waSendReceipt=false) skips it.
    if (input.waSendReceipt === false) {
      await this.waRepo
        .createMessage({
          restaurant: { connect: { id: actor.restaurantId } },
          bill: { connect: { id: billId } },
          sender: 'RESTRO',
          toPhone: input.waPhone ?? '',
          templateName: 'not_requested',
          status: 'NOT_SENT',
        })
        .catch(() => void 0);
      return response;
    }
    await this.sendReceipts(actor, billId, async () => {
      if (input.waPhone) {
        const known = pickReceiptRecipient(
          await this.repository.receiptContacts(actor.restaurantId, billId),
        );
        // Keep the guest's name when the typed number is the one on file.
        const name = known?.phone === input.waPhone ? known.name : 'Guest';
        return [{ phone: input.waPhone, name }];
      }
      const recipient = pickReceiptRecipient(
        await this.repository.receiptContacts(actor.restaurantId, billId),
      );
      return recipient ? [recipient] : [];
    });

    return response;
  }

  /**
   * After a QR table's shares settle its bill: every guest who paid a share gets the receipt at
   * the number they verified when joining. Best-effort; never throws.
   */
  async sendQrSettlementReceipts(
    actor: Pick<Actor, 'restaurantId'>,
    billId: string,
  ): Promise<void> {
    await this.sendReceipts(actor, billId, async () =>
      qrSettlementRecipients(await this.repository.receiptContacts(actor.restaurantId, billId)),
    );
  }

  /** Who the receipt would go to if the bill were paid now, for the payment screen. */
  async receiptRecipient(actor: Actor, billId: string): Promise<BillReceiptRecipient> {
    const [contacts, settings] = await Promise.all([
      this.repository.receiptContacts(actor.restaurantId, billId),
      this.waRepo.findByRestaurant(actor.restaurantId),
    ]);
    if (!contacts) throw new NotFoundException('Bill not found');
    const recipient = pickReceiptRecipient(contacts);
    return {
      phone: recipient?.phone ?? null,
      guestName: recipient?.name ?? null,
      source: recipient?.source ?? null,
      email: recipient?.email ?? null,
      guestId: recipient?.guestId ?? null,
      receiptsEnabled: settings?.waGuestReceiptsEnabled ?? false,
      sendingAvailable: this.whatsApp.sendingAvailable,
    };
  }

  /**
   * Builds the itemized PDF once and sends it to each recipient, logging one message row per
   * send. Skipped when the restaurant has receipts switched off. Failures are logged, never
   * thrown: the payment is already recorded.
   */
  private async sendReceipts(
    actor: Pick<Actor, 'restaurantId'>,
    billId: string,
    recipients: () => Promise<Array<{ phone: string; name: string }>>,
  ): Promise<void> {
    try {
      const waSettings = await this.waRepo.findByRestaurant(actor.restaurantId);
      if (!waSettings?.waGuestReceiptsEnabled) return;
      const targets = await recipients();
      if (!targets.length) return;

      const { invoice, pdf, amount, method, dateTime } = await this.receiptPayload(actor, billId);

      for (const target of targets) {
        const result = await this.whatsApp.sendBillPaidReceipt({
          restaurantId: actor.restaurantId,
          restaurantName: invoice.restaurant.name,
          guestPhone: target.phone,
          guestName: target.name.trim() || 'Guest',
          billNumber: invoice.bill.billNumber,
          amount,
          paymentMethod: method,
          dateTime,
          guestReceiptsEnabled: true,
          pdf,
          ...(targets.length > 1 && { idempotencySuffix: target.phone.replace(/\D/g, '') }),
        });
        await this.waRepo.createMessage({
          restaurant: { connect: { id: actor.restaurantId } },
          bill: { connect: { id: billId } },
          sender: 'RESTRO',
          senderReason: result.senderReason,
          toPhone: target.phone,
          metaMessageId: result.metaMessageId ?? undefined,
          templateName: result.templateName,
          status: result.metaMessageId ? 'QUEUED' : 'FAILED',
          failReason: result.metaMessageId ? undefined : 'WhatsApp did not accept the message',
        });
      }
    } catch (err) {
      this.logger.error('Unexpected error sending the WhatsApp receipt', {
        billId,
        error: String(err),
      });
    }
  }

  /** The receipt PDF and the template fields for a bill (REST-119), marked DUPLICATE on request. */
  private async receiptPayload(
    actor: Pick<Actor, 'restaurantId'>,
    billId: string,
    duplicate = false,
  ): Promise<{
    invoice: BillInvoice;
    pdf: { bytes: Buffer; filename: string };
    amount: string;
    method: string;
    dateTime: string;
  }> {
    const invoice = await this.invoice(actor, billId);
    const pdf = {
      bytes: await renderReceiptPdf(invoice, { duplicate }),
      filename: receiptFileName(invoice.bill.billNumber),
    };
    const paidAt = new Date(invoice.payment?.paidAt ?? invoice.bill.paidAt ?? Date.now());
    const dateTime = paidAt.toLocaleString('en-IN', {
      timeZone: invoice.bill.timezone || 'Asia/Kolkata',
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
    const amount = `${invoice.bill.currency} ${formatMoney(invoice.payment?.amount ?? invoice.bill.totalAmount)}`;
    const method = invoice.payment?.tenders?.length
      ? invoice.payment.tenders.map((tender) => paymentMethodLabel(tender.method)).join(' + ')
      : paymentMethodLabel(invoice.payment?.method ?? 'CASH');
    return { invoice, pdf, amount, method, dateTime };
  }

  /**
   * Emails or re-WhatsApps a paid bill's receipt on request (REST-134). Each send is new (never
   * deduplicated against the automatic one), and the PDF is marked DUPLICATE once the bill has
   * been printed.
   */
  async sendReceipt(
    actor: Actor,
    billId: string,
    input: SendBillReceiptRequest,
  ): Promise<SendBillReceiptResponse> {
    const bill = this.requireBill(await this.repository.find(actor.restaurantId, { id: billId }));
    if (bill.status !== 'PAID') {
      throw new ConflictException('Only paid bills have a receipt to send');
    }
    await this.limits.consume('BILL_RECEIPT_SEND', billId, 10, 10 * 60_000);
    const duplicate = bill.paidPrintCount >= 1;
    const known = pickReceiptRecipient(
      await this.repository.receiptContacts(actor.restaurantId, billId),
    );

    let status: SendBillReceiptResponse['status'];
    let to: string;
    if (input.channel === 'EMAIL') {
      const { invoice, pdf, amount, method, dateTime } = await this.receiptPayload(
        actor,
        billId,
        duplicate,
      );
      const guestName = known?.name.trim() || 'Guest';
      try {
        await this.email.send({
          to: { email: input.email, name: guestName },
          template: 'BILL_RECEIPT',
          variables: {
            guestName,
            restaurantName: invoice.restaurant.name,
            billNumber: invoice.bill.billNumber,
            amount,
            paymentMethod: method,
            dateTime,
          },
          attachments: [{ name: pdf.filename, content: pdf.bytes }],
          idempotencyKey: `bill_receipt_email_${billId}_${Date.now()}`,
        });
      } catch (error) {
        if (error instanceof EmailDeliveryError) {
          throw new ServiceUnavailableException('The email could not be sent. Try again.');
        }
        throw error;
      }
      if (input.saveToGuest && known?.guestId) {
        await this.repository.saveGuestEmail(actor.restaurantId, known.guestId, input.email);
      }
      status = 'SENT';
      to = input.email;
    } else {
      const waSettings = await this.waRepo.findByRestaurant(actor.restaurantId);
      if (!waSettings?.waGuestReceiptsEnabled) {
        throw new ConflictException('WhatsApp receipts are switched off in Settings');
      }
      if (!this.whatsApp.sendingAvailable) {
        throw new ServiceUnavailableException('WhatsApp is not available right now');
      }
      const { invoice, pdf, amount, method, dateTime } = await this.receiptPayload(
        actor,
        billId,
        duplicate,
      );
      const result = await this.whatsApp.sendBillPaidReceipt({
        restaurantId: actor.restaurantId,
        restaurantName: invoice.restaurant.name,
        guestPhone: input.phone,
        guestName: known?.phone === input.phone ? known.name.trim() || 'Guest' : 'Guest',
        billNumber: invoice.bill.billNumber,
        amount,
        paymentMethod: method,
        dateTime,
        guestReceiptsEnabled: true,
        pdf,
        idempotencySuffix: `resend${Date.now()}`,
      });
      await this.waRepo.createMessage({
        restaurant: { connect: { id: actor.restaurantId } },
        bill: { connect: { id: billId } },
        sender: 'RESTRO',
        senderReason: result.senderReason,
        toPhone: input.phone,
        metaMessageId: result.metaMessageId ?? undefined,
        templateName: result.templateName,
        status: result.metaMessageId ? 'QUEUED' : 'FAILED',
        failReason: result.metaMessageId ? undefined : 'WhatsApp did not accept the message',
      });
      status = result.metaMessageId ? 'SENT' : 'FAILED';
      to = input.phone;
    }

    await this.repository.recordEvent(actor.restaurantId, billId, {
      kind: 'RECEIPT_SENT',
      actorId: actor.userId,
      data: { channel: input.channel, to: maskRecipient(to), duplicate: String(duplicate), status },
    });
    return { channel: input.channel, status };
  }

  /**
   * Settles a QR table's bill from its paid shares (manual and online) inside the caller's
   * transaction, so the last share payment and the settlement commit or roll back together: a guest
   * never sees "Paid" while the bill stays open. Generates the bill first when there is none. The
   * shares decide the method, allocations and per-waiter tips; `tip` is an extra tip on top (a
   * sub-rupee overpayment staff chose to keep). Call `announceClosedSessions` with the result once
   * the transaction has committed.
   *
   * `actor.userId` is null when a guest or the payment gateway settles; the bill must then already
   * exist (see `ensureOpenBill`), since generating one needs a staff user.
   */
  async settleQrSession(
    actor: BillingActor,
    tx: Prisma.TransactionClient,
    orderId: string,
    qrSessionId: string,
    tip?: Prisma.Decimal,
  ): Promise<{ billId: string; tableId: string; closedSessions: string[] }> {
    const billId = actor.userId
      ? (
          await this.generate(
            { restaurantId: actor.restaurantId, userId: actor.userId },
            orderId,
            tx,
          )
        ).id
      : await this.repository.withLockedOrder(
          actor.restaurantId,
          { orderId },
          async (context) => this.requireEditable(context.bill).id,
          false,
          tx,
        );
    const tipAmount = tip?.gt(0) ? tip.toFixed(2) : undefined;
    const { response, closedSessions } = await this.settle(
      actor,
      billId,
      // The settlement derives the method, amount and allocations from the paid shares.
      { paymentMethod: 'CASH', amount: '0.00', ...(tipAmount && { tipAmount }) },
      qrSessionId,
      tx,
    );
    return { billId, tableId: response.bill.table.id, closedSessions };
  }

  /**
   * Before a QR share payment that may settle the bill (outside its transaction): links the order
   * to the seated party its QR visit is explicitly linked to. Never asks; an unclear bill is paid
   * unlinked and the table stays occupied while its seated party remains.
   */
  async linkQrOrderParty(actor: Actor, orderId: string): Promise<void> {
    await this.confirmBillParty(actor, { orderId }, undefined, false);
  }

  /**
   * A bill's order must say which seated party it belongs to, or paying it leaves that party
   * SEATED and the table stuck. Recovers the party from the order's explicitly linked QR visit;
   * otherwise uses the staff answer (`confirmed`), or asks with BILL_PARTY_UNCONFIRMED when
   * `mayAsk`. A bill at a table where nobody is seated (QR-only) pays as before.
   */
  private async confirmBillParty(
    actor: BillingActor,
    target: { orderId: string } | { billId: string },
    confirmed: string | null | undefined,
    mayAsk: boolean,
  ): Promise<void> {
    await this.repository.linkOrderParty(
      actor.restaurantId,
      target,
      async ({ seatedIds, recovered, seatedParties }) => {
        if (recovered) return recovered;
        if (confirmed === null) return null;
        if (confirmed && seatedIds.includes(confirmed)) return confirmed;
        if (!mayAsk) return null;
        throw new ConflictException({
          message:
            'A party is seated at this table, but this bill isn’t linked to them. Confirm whose bill it is before taking payment.',
          error: 'Conflict',
          code: API_ERROR_CODES.BILL_PARTY_UNCONFIRMED,
          seatedParties: await seatedParties(),
        });
      },
    );
  }

  /**
   * After a settlement commits: guest phones at a QR table move to "All paid", and staff screens
   * (floor board, QR orders) drop the table's "Bill requested" badge.
   */
  async announceClosedSessions(
    restaurantId: string,
    tableId: string,
    closedSessions: readonly string[],
  ): Promise<void> {
    if (!closedSessions.length) return;
    await this.qrRealtime.publish(restaurantId, closedSessions, {
      kind: 'session.closed',
      tableId,
    });
  }

  /**
   * Returns the order's OPEN bill for a settlement nobody on staff triggered (a guest paying
   * online): generates it if missing, and resyncs it if items changed since.
   */
  async ensureOpenBill(
    restaurantId: string,
    orderId: string,
    generatedByUserId: string,
  ): Promise<Bill> {
    const bill = await this.generate({ restaurantId, userId: generatedByUserId }, orderId);
    if (bill.status !== 'OPEN') return bill;
    return this.repository.withLockedOrder(restaurantId, { orderId }, async (context) => {
      // Online payment covers the whole bill, so it is not offered once part of it is paid.
      if (context.bill?.payments.length)
        throw new ConflictException('This bill already has payments. Pay the rest at the table.');
      const current = this.requireEditable(context.bill);
      const items = current.order.items;
      const subtotal = billingSubtotal(items);
      if (subtotal.equals(current.subtotal)) return toBill(current);
      const restaurant = await context.restaurant();
      // Same as a staff resync: keep the saved discount, clamped to the new subtotal.
      const discountAmount = clampSavedDiscount(
        current.discountAmount,
        subtotal,
        restaurant.maxDiscountPercent,
        current.discountApprovedById !== null,
      );
      return toBill(
        await context.update(
          calculateBill({ lines: items, rates: billRates(current), discountAmount }),
        ),
      );
    });
  }

  private settle(
    actor: BillingActor,
    billId: string,
    input: SettlementInput,
    qrSessionId?: string,
    outer?: Prisma.TransactionClient,
  ): Promise<{ response: RecordPaymentResponse; closedSessions: string[] }> {
    return this.repository.withLockedOrder(
      actor.restaurantId,
      { billId },
      async (context) => {
        const bill = this.requireBill(context.bill);
        if (bill.status === 'PAID') throw new ConflictException('Bill is already paid');
        if (bill.status === 'SPLIT')
          throw new ConflictException(
            "This bill is split. Record each guest's payment on their bill.",
          );
        if (bill.status !== 'OPEN')
          throw new ConflictException('Payments can only be recorded against open bills');
        await context.assertDayOpen(bill.businessDate);
        const { order } = context;
        if (order?.status !== 'SUBMITTED')
          throw new ConflictException('Only a submitted order can be settled');
        this.requireSentItems(order);
        this.requireServed(order);
        // A split child shares its root's order, so the order must still match the root's subtotal.
        if (!billingSubtotal(order.items).equals(bill.parent?.subtotal ?? bill.subtotal))
          throw new ConflictException(
            'Order items have changed. Resync the bill before recording payment.',
          );
        if (qrSessionId && bill.payments.length) {
          throw new ConflictException(
            'This bill already has payments. Collect the rest at the table.',
          );
        }
        const paidShares = await context.paidQrShares(qrSessionId);
        if (!qrSessionId && paidShares.length) {
          throw new ConflictException('This bill has QR payments. Finish collecting in QR orders.');
        }
        let tip = new Prisma.Decimal(input.tipAmount ?? '0.00');
        // `received` is what the guest hands over, tip included. A payment may clear the balance
        // or only part of it (REST-132); QR shares always settle the whole bill.
        let received = new Prisma.Decimal(input.amount);
        const balance = balanceDue(bill.totalAmount, bill.payments);
        let tipBreakdown = input.tipBreakdown;
        let tenders: PaymentTender[] | undefined;
        if (qrSessionId) {
          // Shares carry the bill (to the paisa) and, separately, each guest's tip for a waiter.
          // An extra `tip` (a sub-rupee overpayment kept as a tip) sits inside the shares' amounts.
          const extraTip = tip;
          let base = new Prisma.Decimal(0);
          let shareTips = new Prisma.Decimal(0);
          tipBreakdown = [];
          tenders = paidShares.map((share) => {
            if (!share.paymentMethod || !share.paidAmount?.gt(0)) {
              throw new ConflictException('A recorded QR payment is missing its amount or method');
            }
            base = base.plus(share.paidAmount);
            shareTips = shareTips.plus(share.tipAmount);
            if (share.tipAmount.gt(0)) {
              tipBreakdown!.push({
                userId: share.tipRecipient?.id ?? null,
                name: share.tipRecipient?.name ?? null,
                amount: share.tipAmount.toFixed(2),
                qrShareId: share.id,
                ...(share.paymentMethod === 'RAZORPAY' &&
                  share.referenceNumber && { razorpayPaymentId: share.referenceNumber }),
              });
            }
            return {
              method: share.paymentMethod,
              amount: share.paidAmount.plus(share.tipAmount).toFixed(2),
              ...(share.tipAmount.gt(0) && { tipAmount: share.tipAmount.toFixed(2) }),
              referenceNumber: share.paymentMethod === 'CASH' ? null : share.referenceNumber,
              qrShareId: share.id,
              ...(share.recordedByUserId && { recordedByUserId: share.recordedByUserId }),
              ...(share.paidAt && { paidAt: share.paidAt.toISOString() }),
            };
          });
          if (!tenders.length || !base.equals(bill.totalAmount.plus(extraTip))) {
            throw new BadRequestException('The tender amounts must add up to the full amount due');
          }
          if (extraTip.gt(0)) {
            tipBreakdown.push({ userId: null, name: null, amount: extraTip.toFixed(2) });
          }
          tip = shareTips.plus(extraTip);
          received = base.plus(shareTips);
        } else {
          if (received.greaterThan('9999999999.99')) {
            throw new BadRequestException({
              message: ['tipAmount: Total with tip exceeds the payment limit'],
            });
          }
          tenders = input.tenders?.map((line) => ({
            method: line.method,
            amount: new Prisma.Decimal(line.amount).toFixed(2),
            referenceNumber: line.method === 'CASH' ? null : line.referenceNumber || null,
          }));
        }
        const applied = received.minus(tip);
        if (!applied.gt(0)) {
          throw new BadRequestException({
            message: ['amount: Payment must be more than the tip'],
          });
        }
        if (applied.gt(balance)) {
          throw new BadRequestException({
            message: ['amount: Payment exceeds the balance due'],
          });
        }
        const settlesBill = applied.equals(balance);
        let paymentMethod = input.paymentMethod;
        if (tenders) {
          const totals = new Map<PaymentTender['method'], Prisma.Decimal>();
          for (const { amount, method } of tenders) {
            totals.set(method, (totals.get(method) ?? new Prisma.Decimal(0)).plus(amount));
          }
          if (!qrSessionId && totals.size !== tenders.length) {
            throw new BadRequestException('Choose each payment method only once');
          }
          const sum = [...totals.values()].reduce(
            (total, amount) => total.plus(amount),
            new Prisma.Decimal(0),
          );
          if (!tenders.length || !sum.equals(received)) {
            throw new BadRequestException('The tender amounts must add up to the amount received');
          }
          let largest = new Prisma.Decimal(0);
          for (const [method, amount] of totals) {
            if (amount.gt(largest)) {
              largest = amount;
              paymentMethod = method;
            }
          }
        }
        const paidAt = new Date();
        const businessDate = await context.resolveBusinessDate(paidAt);
        let payment: RecordPaymentResponse['payment'];
        try {
          payment = toPayment(
            await context.createPayment({
              paymentMethod,
              ...(tenders && { tenders }),
              ...(tipBreakdown?.length && { tipBreakdown }),
              amount: received,
              ...((input.tipAmount !== undefined || qrSessionId) && { tipAmount: tip }),
              referenceNumber:
                tenders || paymentMethod === 'CASH' ? null : input.referenceNumber || null,
              recordedByUserId: actor.userId,
              status: 'COMPLETED',
              paidAt,
              businessDate,
              idempotencyKey: input.idempotencyKey ?? null,
            }),
          );
        } catch (error) {
          if (error instanceof PaymentConflictError) throw new ConflictException(error.message);
          throw error;
        }
        if (!settlesBill) {
          // A part payment: the bill stays open and the order and table are left as they are.
          const partial = await context.update({});
          await context.addEvent({
            kind: 'PAYMENT_PARTIAL',
            actorId: actor.userId ?? bill.generatedByUserId,
            data: {
              amount: applied.toFixed(2),
              method: paymentMethod,
              balance: balance.minus(applied).toFixed(2),
            },
          });
          return {
            response: {
              payment,
              bill: toBill(partial),
              order: { id: order.id, status: 'SUBMITTED', completedAt: null },
            },
            closedSessions: [],
          };
        }
        const updated = await context.update({ status: 'PAID', paidAt, businessDate });
        // Bill events need a user: a guest / gateway settlement is attributed to whoever generated
        // the bill, and marked as online so the history doesn't read as a staff action.
        await context.addEvent({
          kind: 'PAID',
          actorId: actor.userId ?? bill.generatedByUserId,
          data: {
            amount: received.toFixed(2),
            method: paymentMethod,
            ...(actor.userId === null && { settledBy: 'online' }),
          },
        });
        // A split guest's bill is paid, but the order completes only when every guest has paid.
        if (
          bill.parentBillId &&
          (await context.children()).some((child) => child.status !== 'PAID')
        ) {
          return {
            response: {
              payment,
              bill: toBill(updated),
              order: { id: order.id, status: 'SUBMITTED', completedAt: null },
            },
            closedSessions: [],
          };
        }
        const completedAt = new Date();
        if (!(await context.completeOrder(order.status, completedAt))) {
          throw new ConflictException('Order status changed. Refresh the bill and try again.');
        }
        if (order.reservationId) await context.completeReservation(order.reservationId, 'SEATED');
        // Another party still seated here keeps the table occupied; it is cleaned after they pay.
        if (!(await context.hasSeatedParty())) {
          await this.markTableForCleaning(context, order.table.id);
        }
        const closedSessions = await context.closeQrSessions(completedAt);
        return {
          response: {
            payment,
            bill: toBill(updated),
            order: { id: order.id, status: 'COMPLETED', completedAt: completedAt.toISOString() },
          },
          closedSessions,
        };
      },
      true,
      outer,
    );
  }

  private async markTableForCleaning(
    context: LockedBillingContext,
    tableId: string,
  ): Promise<void> {
    const failure = await context.withTableStatusSavepoint(async () => {
      // A merged group is cleaned together and unmerged, so each table is freed on its own.
      const linkedTableIds = await context.releaseMergedTables();
      for (const id of [tableId, ...linkedTableIds]) {
        const status = await context.getTableStatus(id);
        if (status?.code !== 'OCCUPIED') continue;
        if (!(await context.updateTableStatus(status.id, 'NEEDS_CLEANING', id))) {
          throw new Error('Table status changed before cleaning could be scheduled');
        }
      }
    });
    if (failure) {
      this.logger.warn(`Unable to mark table ${tableId} for cleaning after payment`, failure.error);
    }
  }

  async invoice(actor: Pick<Actor, 'restaurantId'>, id: string): Promise<BillInvoice> {
    const record = await this.repository.invoice(actor.restaurantId, id);
    const bill = this.requireBill(record);
    if (bill.status === 'CANCELLED')
      throw new ConflictException('Cancelled bills cannot be printed');
    if (!billingSubtotal(bill.order.items).equals(bill.parent?.subtotal ?? bill.subtotal))
      throw new ConflictException(
        'Order items have changed. Resync the open bill before printing.',
      );
    const splitRate = bill.gstRate.div(2);
    const formattedRate = splitRate.toFixed(Math.max(2, splitRate.decimalPlaces()));
    const cgst = roundMoney(bill.gstAmount.div(2));
    // A paid bill may have been settled by several partial payments: print them as one settlement.
    const payment = bill.status === 'PAID' ? summarizePayments(record?.payments ?? []) : null;
    return {
      bill: toBill(bill),
      restaurant: {
        name: bill.restaurant.name,
        address: bill.restaurant.address,
        gstNumber: bill.restaurant.gstNumber,
      },
      cgst: { rate: formattedRate, amount: cgst.toFixed(2) },
      sgst: { rate: formattedRate, amount: bill.gstAmount.minus(cgst).toFixed(2) },
      vat: bill.vatAmount.gt(0)
        ? { rate: bill.vatRate.toFixed(2), amount: bill.vatAmount.toFixed(2) }
        : null,
      serviceCharge: bill.serviceChargeAmount.gt(0)
        ? {
            rate: bill.serviceChargeRate.toFixed(2),
            amount: bill.serviceChargeAmount.toFixed(2),
          }
        : null,
      payment: payment
        ? {
            method: payment.method,
            ...(payment.tenders && { tenders: paymentTendersSchema.parse(payment.tenders) }),
            ...(payment.tipBreakdown && {
              tipBreakdown: tipBreakdownSchema.parse(payment.tipBreakdown),
            }),
            tipAmount: payment.tipAmount.toFixed(2),
            amount: payment.amount.toFixed(2),
            referenceNumber: payment.referenceNumber,
            paidAt: payment.paidAt?.toISOString() ?? null,
          }
        : null,
    };
  }

  /** Splits an open root bill: equally, by custom amounts, or by the items each guest had (REST-132). */
  async split(actor: Actor, billId: string, input: SplitBillRequest): Promise<SplitBillResponse> {
    // Guest bills are collected by hand; a link for the whole bill must not stay payable.
    await this.closeOpenPaymentLinks(actor.restaurantId, billId);
    return this.repository.withLockedOrder(
      actor.restaurantId,
      { billId },
      async (context) => {
        const bill = this.requireBill(context.bill);
        if (bill.parentBillId) throw new ConflictException('Split from the original bill');
        if (bill.status !== 'OPEN') throw new ConflictException('Only an open bill can be split');
        await context.assertDayOpen(bill.businessDate);
        if (bill.payments.length)
          throw new ConflictException('A bill with payments cannot be split');
        const { order } = context;
        if (order?.status !== 'SUBMITTED')
          throw new ConflictException('Only a submitted order can be split');
        this.requireSentItems(order);
        this.requireServed(order);
        if (!billingSubtotal(order.items).equals(bill.subtotal))
          throw new ConflictException(
            'Order items have changed. Resync the bill before splitting it.',
          );
        if ((await context.paidQrShares()).length) {
          throw new ConflictException('This bill has QR payments. Finish collecting in QR orders.');
        }
        const plans = planSplit(
          {
            subtotal: bill.subtotal,
            discountAmount: bill.discountAmount,
            gstTaxableAmount: bill.gstTaxableAmount,
            gstAmount: bill.gstAmount,
            vatTaxableAmount: bill.vatTaxableAmount,
            vatAmount: bill.vatAmount,
            serviceChargeAmount: bill.serviceChargeAmount,
            totalAmount: bill.totalAmount,
          },
          input,
          order.items.map((item) => ({
            id: item.id,
            unitPrice: item.unitPrice,
            quantity: item.quantity,
            voidedQuantity: item.voidedQuantity,
            chargedVoidQuantity: item.chargedVoidQuantity,
            compedQuantity: item.compedQuantity,
          })),
        );
        const restaurant = await context.restaurant();
        const generatedAt = new Date();
        const children: BillRecord[] = [];
        for (const plan of plans) {
          // Numbered one at a time: each child is written before the next number is read.
          const billNumber = await context.nextNumber(
            financialYear(generatedAt, restaurant.timezone),
          );
          const [child] = await context.createChildren([
            {
              subtotal: plan.subtotal,
              discountAmount: plan.discountAmount,
              discountApprovedById: bill.discountApprovedById,
              gstRate: bill.gstRate,
              gstTaxableAmount: plan.gstTaxableAmount,
              gstAmount: plan.gstAmount,
              vatRate: bill.vatRate,
              vatTaxableAmount: plan.vatTaxableAmount,
              vatAmount: plan.vatAmount,
              serviceChargeRate: bill.serviceChargeRate,
              serviceChargeAmount: plan.serviceChargeAmount,
              serviceChargeRemoved: bill.serviceChargeRemoved,
              totalAmount: plan.totalAmount,
              generatedByUserId: actor.userId,
              generatedAt,
              billNumber,
              // A guest bill starts on its root's business day; paying it moves it to the payment's.
              businessDate: bill.businessDate,
              splitLabel: plan.label,
              ...(plan.claimedItems && { claimedItems: plan.claimedItems }),
            },
          ]);
          if (child) children.push(child);
        }
        const parent = await context.updateRoot({ status: 'SPLIT' });
        await context.addEvent({
          kind: 'SPLIT',
          actorId: actor.userId,
          data: {
            mode: input.mode,
            parts: String(plans.length),
            totalAmount: bill.totalAmount.toFixed(2),
          },
        });
        return { parent: toBill(parent), children: children.map((child) => toBill(child)) };
      },
      true,
    );
  }

  /** Undoes a split while no guest has paid anything; the children are cancelled. */
  async unsplit(actor: Actor, billId: string): Promise<Bill> {
    return this.repository.withLockedOrder(
      actor.restaurantId,
      { billId },
      async (context) => {
        const bill = this.requireBill(context.bill);
        if (bill.parentBillId || bill.status !== 'SPLIT')
          throw new ConflictException('Only a split bill can be unsplit');
        await context.assertDayOpen(bill.businessDate);
        if (bill.children.some((child) => child.status !== 'OPEN' || child.payments.length)) {
          throw new ConflictException(
            'A guest has already paid. This split can no longer be undone.',
          );
        }
        await context.cancelChildren('Unsplit');
        const restored = await context.updateRoot({ status: 'OPEN' });
        await context.addEvent({
          kind: 'UNSPLIT',
          actorId: actor.userId,
          data: { parts: String(bill.children.length) },
        });
        return toBill(restored);
      },
      true,
    );
  }

  /**
   * Logs an attempt that did not take the money (declined card, failed UPI). It is kept for the
   * record and never counts toward the balance; the cashier retries as a new payment.
   */
  async recordFailedPayment(
    actor: Actor,
    billId: string,
    input: RecordFailedPaymentRequest,
  ): Promise<RecordFailedPaymentResponse> {
    const payment = await this.repository.withLockedOrder(
      actor.restaurantId,
      { billId },
      async (context) => {
        const bill = this.requireBill(context.bill);
        if (bill.status !== 'OPEN')
          throw new ConflictException('Payments can only be recorded against open bills');
        await context.assertDayOpen(bill.businessDate);
        const attemptedAt = new Date();
        const failed = await context.createPayment({
          paymentMethod: input.paymentMethod,
          amount: new Prisma.Decimal(input.amount),
          tipAmount: new Prisma.Decimal(input.tipAmount ?? '0.00'),
          referenceNumber: input.referenceNumber || null,
          recordedByUserId: actor.userId,
          status: 'FAILED',
          failureReason: input.failureReason,
          paidAt: null,
          businessDate: await context.resolveBusinessDate(attemptedAt),
        });
        await context.addEvent({
          kind: 'PAYMENT_FAILED',
          actorId: actor.userId,
          reason: input.failureReason,
          data: {
            amount: new Prisma.Decimal(input.amount).toFixed(2),
            method: input.paymentMethod,
          },
        });
        return toPayment(failed);
      },
      true,
    );
    return { payment };
  }

  /** Every payment on a bill, newest first, including failed attempts. */
  async listPayments(actor: Actor, billId: string): Promise<BillPayments> {
    this.requireBill(await this.repository.find(actor.restaurantId, { id: billId }));
    const payments = await this.repository.listPayments(actor.restaurantId, billId);
    return payments.map((payment) => toPayment(payment));
  }

  async whatsAppMessages(
    actor: Actor,
    billId: string,
  ): Promise<import('@rms/api-contract').WhatsAppMessage[]> {
    const messages = await this.waRepo.findMessagesForBill(billId);
    return messages.map((m) => ({
      id: m.id,
      sender: m.sender as 'OWN' | 'RESTRO',
      senderReason: m.senderReason,
      toPhone: m.toPhone,
      templateName: m.templateName,
      status: m.status as import('@rms/api-contract').WhatsAppMessage['status'],
      failReason: m.failReason,
      sentAt: m.sentAt?.toISOString() ?? null,
      deliveredAt: m.deliveredAt?.toISOString() ?? null,
      readAt: m.readAt?.toISOString() ?? null,
      failedAt: m.failedAt?.toISOString() ?? null,
      createdAt: m.createdAt.toISOString(),
    }));
  }

  private requireServed(order: NonNullable<LockedBillingContext['order']>): void {
    if (!isOrderServed(order.kots)) throw new ConflictException(ORDER_NOT_SERVED_MESSAGE);
  }

  private requireSentItems(order: LockedBillingContext['order']): void {
    if (
      order?.items.some(
        (item) =>
          item.quantity >
          (item.sentQuantity ?? item.kotItems.reduce((total, sent) => total + sent.quantity, 0)),
      )
    ) {
      throw new ConflictException(
        'Send or remove unsent quantities from the order menu before generating a bill or recording payment',
      );
    }
  }

  private requireBill(record: BillRecord | null): BillRecord {
    if (!record) throw new NotFoundException('Bill not found');
    return record;
  }

  /** The bill's lines must still add up to its subtotal; otherwise it needs a resync first. */
  private requireItemsInSync(bill: BillRecord): void {
    if (!billingSubtotal(bill.order.items).equals(bill.subtotal))
      throw new ConflictException('Order items have changed. Resync the bill first.');
  }

  /**
   * Discount, resync, service charge, comps and cancel: only an open root bill with no payment
   * yet. Once guests split the bill or anyone has paid, the bill is fixed (REST-132).
   */
  private requireEditable(record: BillRecord | null): BillRecord {
    const bill = this.requireBill(record);
    if (bill.status !== 'OPEN') throw new ConflictException('Only open bills can be changed');
    if (bill.parentBillId)
      throw new ConflictException(
        'A guest bill from a split cannot be changed. Unsplit the bill first.',
      );
    if (bill.payments.length) throw new ConflictException('A bill with payments cannot be changed');
    return bill;
  }
}

function zeroTotals(): BillTotals {
  return {
    paidTotal: '0.00',
    paidCount: 0,
    pendingTotal: '0.00',
    pendingCount: 0,
    cancelledCount: 0,
  };
}

function rowTotals(row: TableTotalsRow): BillTotals {
  return {
    paidTotal: row.paidTotal,
    paidCount: row.paidCount,
    pendingTotal: row.pendingTotal,
    pendingCount: row.pendingCount,
    cancelledCount: row.cancelledCount,
  };
}

/** Sums totals with Decimal arithmetic so money never passes through binary floats. */
function addTotals(left: BillTotals, right: BillTotals): BillTotals {
  return {
    paidTotal: new Prisma.Decimal(left.paidTotal).plus(right.paidTotal).toFixed(2),
    paidCount: left.paidCount + right.paidCount,
    pendingTotal: new Prisma.Decimal(left.pendingTotal).plus(right.pendingTotal).toFixed(2),
    pendingCount: left.pendingCount + right.pendingCount,
    cancelledCount: left.cancelledCount + right.cancelledCount,
  };
}

/** Resolves a requested discount to a ₹ amount; a malformed or >100% value is a 400. */
function toDiscountAmount(
  discount: NonNullable<UpdateBillRequest['discount']>,
  subtotal: string,
): string {
  try {
    return discountToAmount(discount, subtotal);
  } catch (error) {
    if (error instanceof BillTotalsError) throw new BadRequestException(error.message);
    throw error;
  }
}
