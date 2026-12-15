import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type {
  Bill,
  BillCancellationReasonsResponse,
  BillInvoice,
  BillListQuery,
  BillListResponse,
  BillPayments,
  BillReceiptRecipient,
  BillSectionTotals,
  BillTableTotalsResponse,
  BillTimeline,
  BillTimelineQuery,
  BillTotals,
  BillTotalsQuery,
  CancelBillRequest,
  PaymentTender,
  RecordFailedPaymentRequest,
  RecordFailedPaymentResponse,
  RecordPaymentRequest,
  RecordPaymentResponse,
  SplitBillRequest,
  SplitBillResponse,
  UpdateBillRequest,
  WaPaymentExtension,
} from '@rms/api-contract';
import { paymentTendersSchema } from '@rms/api-contract';
import { Prisma } from '@rms/db';
import { Permission } from '@rms/permissions';
import { buildPageMeta } from '@rms/shared';

import { actorCan } from '../common/auth/actor-permissions';
import type { Actor } from '../common/auth/authenticated-request';
import { LossFlagService } from '../loss/loss-flag.service';
import { QrRealtimePublisher } from '../notifications/qr-realtime.publisher';
import { WhatsAppSettingsRepository } from '../restaurant/whatsapp-settings.repository';
import { WhatsAppService } from '../whatsapp/whatsapp.service';
import { planSplit } from './bill-split';
import {
  balanceDue,
  billingSubtotal,
  calculateBill,
  financialYear,
  isOrderServed,
  ORDER_NOT_SERVED_MESSAGE,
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
import { pickReceiptRecipient, qrSettlementRecipients } from './receipt-recipients';

@Injectable()
export class BillsService {
  private readonly logger = new Logger(BillsService.name);

  constructor(
    private readonly repository: BillsRepository,
    private readonly qrRealtime: QrRealtimePublisher,
    private readonly flags: LossFlagService,
    private readonly whatsApp: WhatsAppService,
    private readonly waRepo: WhatsAppSettingsRepository,
  ) {}

  cancellationReasons(actor: Actor): Promise<BillCancellationReasonsResponse> {
    return this.repository.cancellationReasons(actor.restaurantId);
  }

  generate(actor: Actor, orderId: string, outer?: Prisma.TransactionClient): Promise<Bill> {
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
        const gstRate = context.bill?.gstRate ?? restaurant.defaultGstRate;
        const amounts = calculateBill({
          subtotal: billingSubtotal(context.order.items),
          gstRate,
          savedDiscount: new Prisma.Decimal(0),
          maxDiscountPercent: restaurant.maxDiscountPercent,
        });
        if (context.bill) {
          const regenerated = await context.update({
            ...amounts,
            status: 'OPEN',
            cancellationReason: null,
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
          gstRate,
          billNumber,
          generatedAt,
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
    const { bill, discountChanged } = await this.repository.withLockedOrder(
      actor.restaurantId,
      { billId },
      async (context) => {
        const current = this.requireEditable(context.bill);
        const restaurant = await context.restaurant();
        const amounts = calculateBill({
          subtotal: input.resyncItems ? billingSubtotal(current.order.items) : current.subtotal,
          gstRate: current.gstRate,
          savedDiscount: current.discountAmount,
          maxDiscountPercent: restaurant.maxDiscountPercent,
          discount: input.discount,
        });
        const updated = await context.update(amounts);
        const changed = !amounts.discountAmount.equals(current.discountAmount);
        if (changed) {
          await context.addEvent({
            kind: 'DISCOUNT_CHANGED',
            actorId: actor.userId,
            reason: input.discountReason || null,
            data: {
              subtotal: amounts.subtotal.toFixed(2),
              discountBefore: current.discountAmount.toFixed(2),
              discountAfter: amounts.discountAmount.toFixed(2),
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

  async cancel(actor: Actor, billId: string, input: CancelBillRequest): Promise<Bill> {
    const cancelled = await this.repository.withLockedOrder(
      actor.restaurantId,
      { billId },
      async (context) => {
        const bill = this.requireEditable(context.bill);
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
    actor: Actor,
    billId: string,
    input: RecordPaymentRequest & WaPaymentExtension,
    qrSessionId?: string,
  ): Promise<RecordPaymentResponse> {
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
  async sendQrSettlementReceipts(actor: Actor, billId: string): Promise<void> {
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
    actor: Actor,
    billId: string,
    recipients: () => Promise<Array<{ phone: string; name: string }>>,
  ): Promise<void> {
    try {
      const waSettings = await this.waRepo.findByRestaurant(actor.restaurantId);
      if (!waSettings?.waGuestReceiptsEnabled) return;
      const targets = await recipients();
      if (!targets.length) return;

      const invoice = await this.invoice(actor, billId);
      const pdf = {
        bytes: await renderReceiptPdf(invoice),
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

  /**
   * Settles a QR table's bill from its paid shares inside the caller's transaction, so the last
   * share payment and the settlement commit or roll back together: a guest never sees "Paid" while
   * the bill stays open. Generates the bill first when there is none. Call
   * `announceClosedSessions` with the result once the transaction has committed.
   */
  async settleQrSession(
    actor: Actor,
    tx: Prisma.TransactionClient,
    orderId: string,
    qrSessionId: string,
    tip?: Prisma.Decimal,
  ): Promise<{ billId: string; tableId: string; closedSessions: string[] }> {
    const bill = await this.generate(actor, orderId, tx);
    const tipAmount = tip?.gt(0) ? tip.toFixed(2) : undefined;
    const { response, closedSessions } = await this.settle(
      actor,
      bill.id,
      // The settlement derives the method and allocations from the paid shares.
      {
        paymentMethod: 'CASH',
        amount: new Prisma.Decimal(bill.totalAmount).plus(tip ?? 0).toFixed(2),
        ...(tipAmount && { tipAmount }),
      },
      qrSessionId,
      tx,
    );
    return { billId: bill.id, tableId: response.bill.table.id, closedSessions };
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

  private settle(
    actor: Actor,
    billId: string,
    input: RecordPaymentRequest,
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
        const tip = new Prisma.Decimal(input.tipAmount ?? '0.00');
        // `amount` is what the guest hands over, tip included. A payment may clear the balance or
        // only part of it (REST-132).
        const received = new Prisma.Decimal(input.amount);
        if (received.greaterThan('9999999999.99')) {
          throw new BadRequestException({
            message: ['tipAmount: Total with tip exceeds the payment limit'],
          });
        }
        const balance = balanceDue(bill.totalAmount, bill.payments);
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
        if (qrSessionId && bill.payments.length) {
          throw new ConflictException(
            'This bill already has payments. Collect the rest at the table.',
          );
        }
        const paidShares = await context.paidQrShares(qrSessionId);
        if (!qrSessionId && paidShares.length) {
          throw new ConflictException('This bill has QR payments. Finish collecting in QR orders.');
        }
        const tenders: PaymentTender[] | undefined = qrSessionId
          ? paidShares.map((share) => {
              if (!share.paymentMethod || !share.paidAmount?.gt(0)) {
                throw new ConflictException(
                  'A recorded QR payment is missing its amount or method',
                );
              }
              return {
                method: share.paymentMethod,
                amount: share.paidAmount.toFixed(2),
                referenceNumber: share.paymentMethod === 'CASH' ? null : share.referenceNumber,
                qrShareId: share.id,
                ...(share.recordedByUserId && { recordedByUserId: share.recordedByUserId }),
                ...(share.paidAt && { paidAt: share.paidAt.toISOString() }),
              };
            })
          : input.tenders?.map((line) => ({
              method: line.method,
              amount: new Prisma.Decimal(line.amount).toFixed(2),
              referenceNumber: line.method === 'CASH' ? null : line.referenceNumber || null,
            }));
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
        let payment: RecordPaymentResponse['payment'];
        try {
          payment = toPayment(
            await context.createPayment({
              paymentMethod,
              ...(tenders && { tenders }),
              amount: received,
              ...(input.tipAmount !== undefined && { tipAmount: tip }),
              referenceNumber:
                tenders || paymentMethod === 'CASH' ? null : input.referenceNumber || null,
              recordedByUserId: actor.userId,
              status: 'COMPLETED',
              paidAt,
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
            actorId: actor.userId,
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
        const updated = await context.update({ status: 'PAID', paidAt });
        await context.addEvent({
          kind: 'PAID',
          actorId: actor.userId,
          data: { amount: received.toFixed(2), method: paymentMethod },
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
        await this.markTableForCleaning(context, order.table.id);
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

  async invoice(actor: Actor, id: string): Promise<BillInvoice> {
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
      payment: payment
        ? {
            method: payment.method,
            ...(payment.tenders && { tenders: paymentTendersSchema.parse(payment.tenders) }),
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
    return this.repository.withLockedOrder(
      actor.restaurantId,
      { billId },
      async (context) => {
        const bill = this.requireBill(context.bill);
        if (bill.parentBillId) throw new ConflictException('Split from the original bill');
        if (bill.status !== 'OPEN') throw new ConflictException('Only an open bill can be split');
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
            gstAmount: bill.gstAmount,
            totalAmount: bill.totalAmount,
          },
          input,
          order.items.map((item) => ({
            id: item.id,
            unitPrice: item.unitPrice,
            quantity: item.quantity,
            voidedQuantity: item.voidedQuantity,
            chargedVoidQuantity: item.chargedVoidQuantity,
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
              gstRate: bill.gstRate,
              gstAmount: plan.gstAmount,
              totalAmount: plan.totalAmount,
              generatedByUserId: actor.userId,
              generatedAt,
              billNumber,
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
        const failed = await context.createPayment({
          paymentMethod: input.paymentMethod,
          amount: new Prisma.Decimal(input.amount),
          tipAmount: new Prisma.Decimal(input.tipAmount ?? '0.00'),
          referenceNumber: input.referenceNumber || null,
          recordedByUserId: actor.userId,
          status: 'FAILED',
          failureReason: input.failureReason,
          paidAt: null,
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

  /**
   * Discount, resync and cancel: only an open root bill with no payment yet. Once guests split
   * the bill or anyone has paid, the bill is fixed (REST-132).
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
