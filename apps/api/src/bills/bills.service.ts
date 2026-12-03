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
  BillSectionTotals,
  BillTableTotalsResponse,
  BillTimeline,
  BillTimelineQuery,
  BillTotals,
  BillTotalsQuery,
  CancelBillRequest,
  PaymentTender,
  RecordPaymentRequest,
  RecordPaymentResponse,
  SettledPaymentMethod,
  TipBreakdownEntry,
  UpdateBillRequest,
} from '@rms/api-contract';
import { paymentTendersSchema, tipBreakdownSchema } from '@rms/api-contract';
import { Prisma } from '@rms/db';
import { Permission } from '@rms/permissions';
import { buildPageMeta } from '@rms/shared';

import { actorCan } from '../common/auth/actor-permissions';
import type { Actor } from '../common/auth/authenticated-request';
import { QrRealtimePublisher } from '../notifications/qr-realtime.publisher';
import { billingSubtotal, calculateBill, financialYear, roundMoney } from './billing-calc';
import { toBill, toPayment } from './bills.mapper';
import {
  type BillRecord,
  BillsRepository,
  type LockedBillingContext,
  PaymentConflictError,
  type TableTotalsRow,
} from './bills.repository';

/** Who is acting on a bill. `userId` is null when a guest or the payment gateway settles it. */
export type BillingActor = Pick<Actor, 'restaurantId'> & { userId: string | null };

/** A settlement request: the manual input, or an online (Razorpay) payment. */
export type SettlementInput = Omit<RecordPaymentRequest, 'paymentMethod'> & {
  paymentMethod: SettledPaymentMethod;
  tipBreakdown?: TipBreakdownEntry[];
};

@Injectable()
export class BillsService {
  private readonly logger = new Logger(BillsService.name);

  constructor(
    private readonly repository: BillsRepository,
    private readonly qrRealtime: QrRealtimePublisher,
  ) {}

  cancellationReasons(actor: Actor): Promise<BillCancellationReasonsResponse> {
    return this.repository.cancellationReasons(actor.restaurantId);
  }

  generate(actor: Pick<Actor, 'restaurantId' | 'userId'>, orderId: string): Promise<Bill> {
    return this.repository.withLockedOrder(actor.restaurantId, { orderId }, async (context) => {
      if (!context.order) throw new NotFoundException('Order not found');
      if (context.order.status !== 'SUBMITTED')
        throw new ConflictException('Only a submitted order can be billed');
      this.requireSentItems(context.order);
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
      if (context.bill)
        return toBill(
          await context.update({ ...amounts, status: 'OPEN', cancellationReason: null }),
        );
      const generatedAt = new Date();
      const billNumber = await context.nextNumber(financialYear(generatedAt, restaurant.timezone));
      return toBill(
        await context.create({
          ...amounts,
          gstRate,
          billNumber,
          generatedAt,
          generatedByUserId: actor.userId,
        }),
      );
    });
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

  update(actor: Actor, billId: string, input: UpdateBillRequest): Promise<Bill> {
    if (input.discount && !actorCan(actor, Permission.BILL_DISCOUNT))
      throw new ForbiddenException('Missing bill discount permission');
    return this.repository.withLockedOrder(actor.restaurantId, { billId }, async (context) => {
      const bill = this.requireOpen(context.bill);
      const restaurant = await context.restaurant();
      const amounts = calculateBill({
        subtotal: input.resyncItems ? billingSubtotal(bill.order.items) : bill.subtotal,
        gstRate: bill.gstRate,
        savedDiscount: bill.discountAmount,
        maxDiscountPercent: restaurant.maxDiscountPercent,
        discount: input.discount,
      });
      return toBill(await context.update(amounts));
    });
  }

  cancel(actor: Actor, billId: string, input: CancelBillRequest): Promise<Bill> {
    return this.repository.withLockedOrder(actor.restaurantId, { billId }, async (context) => {
      this.requireOpen(context.bill);
      return toBill(
        await context.update({ status: 'CANCELLED', cancellationReason: input.reason || null }),
      );
    });
  }

  async recordPayment(
    actor: BillingActor,
    billId: string,
    input: SettlementInput,
    qrSessionId?: string,
  ): Promise<RecordPaymentResponse> {
    const { response, closedSessions } = await this.settle(actor, billId, input, qrSessionId);
    if (closedSessions.length) {
      // Guest phones at a QR table move to "All paid"; the table session is over.
      await this.qrRealtime.publish(actor.restaurantId, closedSessions, {
        kind: 'session.closed',
        tableId: response.bill.table.id,
      });
    }
    return response;
  }

  /**
   * Settles a QR table's bill from its paid shares (manual and online). The shares decide the
   * method, allocations and tips, so no amount is passed in.
   */
  settleQrSession(
    actor: BillingActor,
    billId: string,
    qrSessionId: string,
  ): Promise<RecordPaymentResponse> {
    return this.recordPayment(
      actor,
      billId,
      { paymentMethod: 'CASH', amount: '0.00' },
      qrSessionId,
    );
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
      const current = this.requireOpen(context.bill);
      if (billingSubtotal(current.order.items).equals(current.subtotal)) return toBill(current);
      const restaurant = await context.restaurant();
      return toBill(
        await context.update(
          calculateBill({
            subtotal: billingSubtotal(current.order.items),
            gstRate: current.gstRate,
            savedDiscount: current.discountAmount,
            maxDiscountPercent: restaurant.maxDiscountPercent,
          }),
        ),
      );
    });
  }

  private settle(
    actor: BillingActor,
    billId: string,
    input: SettlementInput,
    qrSessionId?: string,
  ): Promise<{ response: RecordPaymentResponse; closedSessions: string[] }> {
    return this.repository.withLockedOrder(
      actor.restaurantId,
      { billId },
      async (context) => {
        const bill = this.requireBill(context.bill);
        if (bill.status === 'PAID') throw new ConflictException('Bill is already paid');
        if (bill.status !== 'OPEN')
          throw new ConflictException('Payments can only be recorded against open bills');
        const { order } = context;
        if (order?.status !== 'SUBMITTED')
          throw new ConflictException('Only a submitted order can be settled');
        this.requireSentItems(order);
        if (!billingSubtotal(order.items).equals(bill.subtotal))
          throw new ConflictException(
            'Order items have changed. Resync the bill before recording payment.',
          );
        const paidShares = await context.paidQrShares(qrSessionId);
        if (!qrSessionId && paidShares.length) {
          throw new ConflictException('This bill has QR payments. Finish collecting in QR orders.');
        }
        let tip = new Prisma.Decimal(input.tipAmount ?? '0.00');
        let paymentTotal = bill.totalAmount.plus(tip);
        let tipBreakdown = input.tipBreakdown;
        let tenders: PaymentTender[] | undefined;
        if (qrSessionId) {
          // Shares carry the bill (rounded to the rupee, as guests see it) and, separately, tips.
          let base = new Prisma.Decimal(0);
          tip = new Prisma.Decimal(0);
          tipBreakdown = [];
          tenders = paidShares.map((share) => {
            if (!share.paymentMethod || !share.paidAmount?.gt(0)) {
              throw new ConflictException('A recorded QR payment is missing its amount or method');
            }
            base = base.plus(share.paidAmount);
            tip = tip.plus(share.tipAmount);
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
          const rounded = bill.totalAmount.toDecimalPlaces(0, Prisma.Decimal.ROUND_HALF_UP);
          if (!tenders.length || !(base.equals(bill.totalAmount) || base.equals(rounded))) {
            throw new BadRequestException('The tender amounts must add up to the full amount due');
          }
          paymentTotal = base.plus(tip);
        } else {
          if (paymentTotal.greaterThan('9999999999.99')) {
            throw new BadRequestException({
              message: ['tipAmount: Total with tip exceeds the payment limit'],
            });
          }
          if (!new Prisma.Decimal(input.amount).equals(paymentTotal))
            throw new BadRequestException({
              message: ['amount: Payment must equal the bill total plus the optional tip'],
            });
          tenders = input.tenders?.map((line) => ({
            method: line.method,
            amount: new Prisma.Decimal(line.amount).toFixed(2),
            referenceNumber: line.method === 'CASH' ? null : line.referenceNumber || null,
          }));
        }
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
          if (!tenders.length || !sum.equals(paymentTotal)) {
            throw new BadRequestException('The tender amounts must add up to the full amount due');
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
              ...(tipBreakdown?.length && { tipBreakdown }),
              amount: paymentTotal,
              ...((input.tipAmount !== undefined || qrSessionId) && { tipAmount: tip }),
              referenceNumber:
                tenders || paymentMethod === 'CASH' ? null : input.referenceNumber || null,
              recordedByUserId: actor.userId,
              status: 'COMPLETED',
              paidAt,
            }),
          );
        } catch (error) {
          if (error instanceof PaymentConflictError) throw new ConflictException(error.message);
          throw error;
        }
        const updated = await context.update({ status: 'PAID', paidAt });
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
    );
  }

  private async markTableForCleaning(
    context: LockedBillingContext,
    tableId: string,
  ): Promise<void> {
    const failure = await context.withTableStatusSavepoint(async () => {
      const status = await context.getTableStatus();
      if (status?.code !== 'OCCUPIED') return;
      if (!(await context.updateTableStatus(status.id, 'NEEDS_CLEANING'))) {
        throw new Error('Table status changed before cleaning could be scheduled');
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
    if (!billingSubtotal(bill.order.items).equals(bill.subtotal))
      throw new ConflictException(
        'Order items have changed. Resync the open bill before printing.',
      );
    const splitRate = bill.gstRate.div(2);
    const formattedRate = splitRate.toFixed(Math.max(2, splitRate.decimalPlaces()));
    const cgst = roundMoney(bill.gstAmount.div(2));
    const payment = bill.status === 'PAID' ? record?.payments[0] : undefined;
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
            method: payment.paymentMethod,
            ...(payment.tenders && { tenders: paymentTendersSchema.parse(payment.tenders) }),
            ...(payment.tipBreakdown && {
              tipBreakdown: tipBreakdownSchema.parse(payment.tipBreakdown),
            }),
            tipAmount: payment.tipAmount?.toFixed(2) ?? '0.00',
            amount: payment.amount?.toFixed(2) ?? bill.totalAmount.toFixed(2),
            referenceNumber: payment.referenceNumber,
            paidAt: payment.paidAt?.toISOString() ?? null,
          }
        : null,
    };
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

  private requireOpen(record: BillRecord | null): BillRecord {
    const bill = this.requireBill(record);
    if (bill.status !== 'OPEN') throw new ConflictException('Only open bills can be changed');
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
