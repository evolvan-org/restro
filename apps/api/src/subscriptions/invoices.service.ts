import { ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { SubscriptionInvoice, SubscriptionInvoiceListResponse } from '@rms/api-contract';
import type { Prisma } from '@rms/db';
import {
  type BillingInterval,
  type DueInvoice,
  quote,
  type QuoteKind,
  type TermEnd,
  termEnd,
} from '@rms/entitlements';

import { planAccess } from '../common/auth/plan-access';
import {
  endOfTerm,
  localDate,
  paymentDueAt,
  testDueReminderAt,
} from '../common/billing/billing-terms';
import { errorDiagnostics } from '../common/logging/error-diagnostics';
import { renderInvoicePdf } from './invoice-pdf';
import {
  type InvoiceRecord,
  InvoicesRepository,
  type NewInvoice,
  type OpenInvoiceRecord,
} from './invoices.repository';
import { lastDayOf, planDate, PlanMessagesService } from './plan-messages.service';
import { reminderMilestone } from './reminder-milestone';
import { type SubscriptionRecord, SubscriptionsRepository } from './subscriptions.repository';

/** Restro bills in India, so its financial year follows the Indian calendar. */
const SELLER_TIMEZONE = 'Asia/Kolkata';
/** Well past the 7 days to pay; the exact end is checked per restaurant. */
const BILLABLE_FOR_DAYS = 9;
const DAY_MS = 24 * 60 * 60_000;
const DUE_MILESTONES = [1, 3] as const;
/** Key of the "invoice is ready" message; the countdown ones use their number of days. */
const READY = 7;

/** "26-27" for anything from 1 April 2026 to 31 March 2027. */
export function financialYear(at: Date): string {
  const [year, month] = localDate(at, SELLER_TIMEZONE).split('-').map(Number) as [number, number];
  const start = month >= 4 ? year : year - 1;
  return `${String(start % 100).padStart(2, '0')}-${String((start + 1) % 100).padStart(2, '0')}`;
}

export function termEndFor(sub: SubscriptionRecord): TermEnd {
  const { billingDay, restaurant } = sub;
  return (start, interval) =>
    endOfTerm(start, interval, { timezone: restaurant.timezone, billingDay });
}

/** What a payment bought, as `SubscriptionsService` settled it. */
export interface PaidPurchase {
  kind: QuoteKind;
  interval: BillingInterval;
  package: { id: string; name: string };
  pricePaise: number;
  amountPaise: number;
  gstPaise: number;
  totalPaise: number;
  periodStart: Date;
  periodEnd: Date;
}

/**
 * Invoices for Restro plans. The first comes the day after the trial, then one every term on the
 * same day. The restaurant has 7 days to pay; the lock itself is read from dates (`planAccess`).
 */
@Injectable()
export class InvoicesService {
  private readonly logger = new Logger(InvoicesService.name);

  constructor(
    private readonly invoices: InvoicesRepository,
    private readonly subscriptions: SubscriptionsRepository,
    private readonly messages: PlanMessagesService,
    private readonly config: ConfigService,
  ) {}

  async list(restaurantId: string): Promise<SubscriptionInvoiceListResponse> {
    const now = new Date();
    // The page already says a payment is due, so its invoice can't wait for the hourly job.
    if (!(await this.invoices.findOpen(restaurantId))) await this.billEnded(now, restaurantId);
    const [rows, sub] = await Promise.all([
      this.invoices.list(restaurantId),
      this.subscriptions.findByRestaurant(restaurantId),
    ]);
    return {
      data: rows.map((row) => toInvoice(row, sub !== null && isPayable(row, sub, now), now)),
    };
  }

  async pdf(restaurantId: string, id: string): Promise<{ fileName: string; file: Buffer }> {
    const invoice = await this.invoices.find(restaurantId, id);
    if (!invoice) throw new NotFoundException('Invoice not found');
    return {
      fileName: `${invoice.number.replaceAll('/', '-')}.pdf`,
      file: await renderInvoicePdf(invoice, SELLER_TIMEZONE),
    };
  }

  /** The open invoice for what follows the ended term; null once its month has passed. */
  async findDue(
    restaurantId: string,
    sub: SubscriptionRecord,
    now: Date,
    tx?: Prisma.TransactionClient,
  ): Promise<InvoiceRecord | null> {
    const open = await this.invoices.findOpen(restaurantId, tx);
    return open && isPayable(open, sub, now) ? open : null;
  }

  async requirePayable(
    restaurantId: string,
    id: string,
  ): Promise<{ packageId: string; interval: BillingInterval }> {
    const invoice = await this.invoices.find(restaurantId, id);
    if (!invoice) throw new NotFoundException('Invoice not found');
    const sub = await this.subscriptions.findByRestaurant(restaurantId);
    if (!sub || !isPayable(invoice, sub, new Date())) {
      throw new ConflictException(
        invoice.status === 'PAID'
          ? 'This invoice is already paid.'
          : "This invoice can't be paid any more. Choose a plan to start a new month.",
      );
    }
    return invoice;
  }

  /**
   * Puts a payment on its invoice: the open one when that is what was paid for, otherwise a new
   * paid one, which replaces the open one. Runs in the settlement transaction.
   */
  async recordPayment(
    tx: Prisma.TransactionClient,
    restaurantId: string,
    due: InvoiceRecord | null,
    paid: PaidPurchase,
    now: Date,
  ): Promise<string> {
    if (due && isFor(due, paid)) {
      await this.invoices.markPaid(tx, due.id, now);
      return due.id;
    }
    const open = await this.invoices.findOpen(restaurantId, tx);
    if (open) {
      await this.invoices.cancel(tx, open.id, `Replaced: ${paid.package.name} was bought`, now);
    }
    const { id } = await this.create(tx, restaurantId, {
      ...invoiceTerms(paid),
      packageId: paid.package.id,
      packageName: paid.package.name,
      status: 'PAID',
      issuedAt: now,
      paidAt: now,
    });
    return id;
  }

  /** The hourly job: retires invoices that no longer apply, bills ended terms, then reminds. */
  async run(now = new Date()): Promise<void> {
    const open = await this.invoices.findAllOpen();
    await this.each(open, ({ restaurantId }) => this.retire(restaurantId, now));
    await this.billEnded(now);
    await this.each(await this.invoices.findAllOpen(), (invoice) => this.remind(invoice, now));
  }

  /** Every restaurant whose trial or term has ended, or only the given one. */
  private async billEnded(now: Date, only?: string): Promise<void> {
    const since = new Date(now.getTime() - BILLABLE_FOR_DAYS * DAY_MS);
    const ended = await this.invoices.findToBill(now, since, only);
    await this.each(
      ended.map((restaurantId) => ({ restaurantId })),
      ({ restaurantId }) => this.bill(restaurantId, now),
    );
  }

  /** One restaurant's failure must not hold back the others; the next run tries again. */
  private async each<T extends { restaurantId: string }>(
    rows: T[],
    work: (row: T) => Promise<void>,
  ): Promise<void> {
    for (const row of rows) {
      try {
        await work(row);
      } catch (error) {
        this.logger.error('Plan invoicing failed', {
          restaurantId: row.restaurantId,
          ...errorDiagnostics(error),
        });
      }
    }
  }

  private async retire(restaurantId: string, now: Date): Promise<void> {
    await this.subscriptions.transaction(async (tx) => {
      await this.subscriptions.lockRestaurant(tx, restaurantId);
      const open = await this.invoices.findOpen(restaurantId, tx);
      const sub = await this.subscriptions.findByRestaurant(restaurantId, tx);
      if (!open || (sub && isPayable(open, sub, now))) return;
      const moved = !sub || termEnd(sub)?.getTime() !== open.periodStart.getTime();
      const reason = moved ? 'Restro changed the plan' : 'Not paid in time';
      await this.invoices.cancel(tx, open.id, reason, now);
    });
  }

  private async bill(restaurantId: string, now: Date): Promise<void> {
    await this.subscriptions.transaction(async (tx) => {
      await this.subscriptions.lockRestaurant(tx, restaurantId);
      const sub = await this.subscriptions.findByRestaurant(restaurantId, tx);
      const periodStart = sub && termEnd(sub);
      if (!sub || !periodStart || periodStart > now) return;
      // Auto-debit collects it, or it is locked: then a new month starts when they come back.
      if ((sub.graceUntil && sub.graceUntil > now) || planAccess(sub, now).state === 'LAPSED') {
        return;
      }
      if (await this.invoices.existsForPeriod(tx, restaurantId, periodStart)) return;

      const target =
        sub.pendingPackageId === null
          ? sub.package
          : await this.subscriptions.findPackage(sub.pendingPackageId, tx);
      if (!target) return;
      const result = quote({
        subscription: sub,
        target,
        interval: sub.interval ?? 'MONTHLY',
        now,
        // Not an invoice yet, only the date the new one starts from.
        due: { packageId: '', interval: 'MONTHLY', pricePaise: 0, periodStart },
        endOfTerm: termEndFor(sub),
      });
      if (!result.ok || result.quote.totalPaise === 0) return;
      await this.create(tx, restaurantId, {
        ...invoiceTerms(result.quote),
        packageId: target.id,
        packageName: target.name,
        issuedAt: now,
        dueAt: paymentDueAt(periodStart, sub.restaurant.timezone),
      });
    });
  }

  private async create(
    tx: Prisma.TransactionClient,
    restaurantId: string,
    data: Omit<NewInvoice, 'restaurantId' | 'issuedAt' | `buyer${string}` | `seller${string}`> & {
      issuedAt: Date;
    },
  ): Promise<InvoiceRecord> {
    const buyer = await this.invoices.findBuyer(tx, restaurantId);
    return this.invoices.create(tx, financialYear(data.issuedAt), {
      ...data,
      restaurantId,
      buyerName: buyer.name,
      buyerAddress: buyer.address,
      buyerGstin: buyer.gstNumber,
      sellerName: this.config.get<string>('INVOICE_SELLER_NAME') ?? 'Restro',
      sellerAddress: this.config.get<string>('INVOICE_SELLER_ADDRESS') ?? null,
      sellerGstin: this.config.get<string>('INVOICE_SELLER_GSTIN') ?? null,
      sacCode: this.config.get<string>('INVOICE_SAC_CODE') ?? null,
    });
  }

  /** Thanks the owners for a payment. The money is already settled, so a failure is only logged. */
  async announcePaid(restaurantId: string, invoiceId: string): Promise<void> {
    try {
      const [invoice, contact] = await Promise.all([
        this.invoices.find(restaurantId, invoiceId),
        this.subscriptions.findContact(restaurantId),
      ]);
      if (!invoice?.paidAt || !contact || contact.users.length === 0) return;
      const { timezone } = contact;
      const amount = formatInr(invoice.totalPaise);
      const coversFrom = planDate(invoice.periodStart, timezone);
      const coversTo = planDate(lastDayOf(invoice.periodEnd), timezone);
      await this.messages.send(
        contact,
        {
          title: `Payment received for your ${invoice.packageName} plan`,
          body: `${amount} paid. It covers ${coversFrom} to ${coversTo}.`,
          tag: 'subscription-payment-received',
        },
        {
          template: 'SUBSCRIPTION_PAYMENT_RECEIVED',
          variables: {
            invoiceNumber: invoice.number,
            plan: `${invoice.packageName} plan`,
            amount,
            paidOn: planDate(invoice.paidAt, timezone),
            coversFrom,
            coversTo,
          },
          key: invoice.number,
        },
      );
    } catch (error) {
      this.logger.error('Payment message failed', { restaurantId, ...errorDiagnostics(error) });
    }
  }

  /** When the invoice is ready, then 3 days and 1 day before it has to be paid. */
  private async remind(invoice: OpenInvoiceRecord, now: Date): Promise<void> {
    const { restaurant, dueAt } = invoice;
    if (!dueAt || dueAt <= now || restaurant.users.length === 0) return;
    const claim = (key: number): Promise<boolean> =>
      this.subscriptions.claimReminder(restaurant.id, dueAt, key);
    const dueOn = planDate(lastDayOf(dueAt), restaurant.timezone);
    const amount = formatInr(invoice.totalPaise);
    const variables = {
      invoiceNumber: invoice.number,
      plan: `${invoice.packageName} plan`,
      amount,
      dueOn,
    };

    if (await claim(READY)) {
      await this.messages.send(
        restaurant,
        {
          title: `Your ${invoice.packageName} invoice is ready`,
          body: `${amount}, to pay by ${dueOn}. Everything keeps working until then.`,
          tag: 'subscription-invoice',
        },
        { template: 'SUBSCRIPTION_INVOICE_READY', variables, key: invoice.number },
      );
      return;
    }
    const testReminderAt = testDueReminderAt(dueAt);
    const milestone =
      testReminderAt && testReminderAt > now ? null : reminderMilestone(dueAt, now, DUE_MILESTONES);
    if (milestone === null || !(await claim(milestone))) return;
    await this.messages.send(
      restaurant,
      {
        title: `Pay your ${invoice.packageName} invoice by ${dueOn}`,
        body: `${amount} is still unpaid. Restro locks for your whole team after that day.`,
        tag: 'subscription-invoice-due',
      },
      {
        template: 'SUBSCRIPTION_INVOICE_DUE',
        variables,
        key: `${invoice.number}-${milestone}`,
      },
    );
  }
}

/** Field by field: a whole payment row or quote has columns an invoice doesn't. */
function invoiceTerms(source: Omit<PaidPurchase, 'package'>): Omit<PaidPurchase, 'package'> {
  const { kind, interval, pricePaise, amountPaise, gstPaise, totalPaise } = source;
  const { periodStart, periodEnd } = source;
  return {
    kind,
    interval,
    pricePaise,
    amountPaise,
    gstPaise,
    totalPaise,
    periodStart,
    periodEnd,
  };
}

/** Only for the term it was issued for, and only until a month of it has gone by. */
function isPayable(invoice: InvoiceRecord, sub: SubscriptionRecord, now: Date): boolean {
  if (invoice.status !== 'OPEN') return false;
  if (termEnd(sub)?.getTime() !== invoice.periodStart.getTime()) return false;
  const monthEnd = termEndFor(sub)(invoice.periodStart, 'MONTHLY');
  return monthEnd > now || planAccess(sub, now).state !== 'LAPSED';
}

function isFor(due: DueInvoice & { totalPaise: number }, paid: PaidPurchase): boolean {
  return (
    due.packageId === paid.package.id &&
    due.interval === paid.interval &&
    due.totalPaise === paid.totalPaise
  );
}

function toInvoice(row: InvoiceRecord, payable: boolean, now: Date): SubscriptionInvoice {
  const overdue = row.status === 'OPEN' && row.dueAt !== null && row.dueAt <= now;
  return {
    id: row.id,
    number: row.number,
    status: overdue ? 'OVERDUE' : row.status,
    kind: row.kind,
    packageName: row.packageName,
    interval: row.interval,
    amountPaise: row.amountPaise,
    gstPaise: row.gstPaise,
    totalPaise: row.totalPaise,
    periodStart: row.periodStart.toISOString(),
    periodEnd: row.periodEnd.toISOString(),
    issuedAt: row.issuedAt.toISOString(),
    dueAt: row.dueAt?.toISOString() ?? null,
    paidAt: row.paidAt?.toISOString() ?? null,
    cancelReason: row.cancelReason,
    payable,
    failedPayments: row.payments.flatMap(({ failedAt, failureReason }) =>
      failedAt ? [{ failedAt: failedAt.toISOString(), reason: failureReason }] : [],
    ),
  };
}

function formatInr(paise: number): string {
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(paise / 100);
}
