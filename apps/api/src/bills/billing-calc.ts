import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@rms/db';
import { type BillTotals, BillTotalsError, computeBillTotals, type TaxClass } from '@rms/shared';

import { dominantMethod } from '../qr-ordering/qr-billing';

const MAX_MONEY = new Prisma.Decimal('9999999999.99');

export function roundMoney(value: Prisma.Decimal): Prisma.Decimal {
  return value.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
}

/** An order line as billing sees it (REST-133: comps and the tax class are optional for callers). */
export type BillingLine = {
  unitPrice: Prisma.Decimal;
  quantity: number;
  voidedQuantity?: number;
  chargedVoidQuantity?: number;
  compedQuantity?: number;
  taxClassSnapshot?: TaxClass | null;
  menuItem?: { category: { taxClass: TaxClass } };
};

/** Units on the bill: quantity − voided + voids the guest still pays for (REST-115/151). */
export function billedUnits(line: BillingLine): number {
  return line.quantity - (line.voidedQuantity ?? 0) + (line.chargedVoidQuantity ?? 0);
}

function lineTaxClass(line: BillingLine): TaxClass {
  return line.taxClassSnapshot ?? line.menuItem?.category.taxClass ?? 'GST';
}

/**
 * Σ unit price × chargeable units. Units voided after sending (REST-115) are not charged, unless the
 * guest still pays for them (REST-151); comped units (REST-133) are free.
 */
export function billingSubtotal(lines: readonly BillingLine[]): Prisma.Decimal {
  return checkedMoney(
    lines.reduce(
      (sum, line) => sum.plus(line.unitPrice.mul(billedUnits(line) - (line.compedQuantity ?? 0))),
      new Prisma.Decimal(0),
    ),
  );
}

export type BillRates = {
  gstRate: Prisma.Decimal;
  vatRate: Prisma.Decimal;
  serviceChargeRate: Prisma.Decimal;
};

/** Current restaurant rates, for a new bill or a guest total before a bill exists. */
export function restaurantBillRates(restaurant: {
  defaultGstRate: Prisma.Decimal;
  liquorVatRate: Prisma.Decimal;
  serviceChargeEnabled: boolean;
  serviceChargePercent: Prisma.Decimal;
}): BillRates {
  return {
    gstRate: restaurant.defaultGstRate,
    vatRate: restaurant.liquorVatRate,
    serviceChargeRate: restaurant.serviceChargeEnabled
      ? restaurant.serviceChargePercent
      : new Prisma.Decimal(0),
  };
}

/** A bill's snapshotted rates; the service charge is 0 while the guest has it removed. */
export function billRates(bill: {
  gstRate: Prisma.Decimal;
  vatRate: Prisma.Decimal;
  serviceChargeRate: Prisma.Decimal;
  serviceChargeRemoved: boolean;
}): BillRates {
  return {
    gstRate: bill.gstRate,
    vatRate: bill.vatRate,
    serviceChargeRate: bill.serviceChargeRemoved ? new Prisma.Decimal(0) : bill.serviceChargeRate,
  };
}

export type BillAmounts = {
  subtotal: Prisma.Decimal;
  compAmount: Prisma.Decimal;
  discountAmount: Prisma.Decimal;
  gstTaxableAmount: Prisma.Decimal;
  gstAmount: Prisma.Decimal;
  vatTaxableAmount: Prisma.Decimal;
  vatAmount: Prisma.Decimal;
  serviceChargeAmount: Prisma.Decimal;
  totalAmount: Prisma.Decimal;
};

/**
 * Totals a bill with the shared calculator. The rates themselves are written at generation and are
 * not part of the result. The staff discount limit is checked by the caller, not here.
 */
export function calculateBill(input: {
  lines: readonly BillingLine[];
  rates: BillRates;
  discountAmount: Prisma.Decimal;
}): BillAmounts {
  let totals: BillTotals;
  try {
    totals = computeBillTotals({
      lines: input.lines.map((line) => ({
        unitPrice: line.unitPrice.toFixed(2),
        billedUnits: billedUnits(line),
        compedUnits: line.compedQuantity ?? 0,
        taxClass: lineTaxClass(line),
      })),
      discountAmount: roundMoney(input.discountAmount).toFixed(2),
      gstRate: input.rates.gstRate.toFixed(2),
      vatRate: input.rates.vatRate.toFixed(2),
      serviceChargeRate: input.rates.serviceChargeRate.toFixed(2),
    });
  } catch (error) {
    if (error instanceof BillTotalsError) throw new BadRequestException(error.message);
    throw error;
  }
  const money = (value: string): Prisma.Decimal => checkedMoney(new Prisma.Decimal(value));
  return {
    subtotal: money(totals.subtotal),
    compAmount: money(totals.compAmount),
    discountAmount: money(totals.discountAmount),
    gstTaxableAmount: money(totals.gstTaxableAmount),
    gstAmount: money(totals.gstAmount),
    vatTaxableAmount: money(totals.vatTaxableAmount),
    vatAmount: money(totals.vatAmount),
    serviceChargeAmount: money(totals.serviceChargeAmount),
    totalAmount: money(totals.totalAmount),
  };
}

/** The most a staff member may discount without approval. */
export function staffDiscountCap(
  subtotal: Prisma.Decimal,
  maxDiscountPercent: Prisma.Decimal,
): Prisma.Decimal {
  return roundMoney(subtotal.mul(maxDiscountPercent).div(100));
}

/** Above the staff limit, or the whole subtotal, needs bill:approve-discount or a manager. */
export function needsDiscountApproval(
  amount: Prisma.Decimal,
  subtotal: Prisma.Decimal,
  maxDiscountPercent: Prisma.Decimal,
): boolean {
  return (
    amount.gt(0) &&
    (amount.gte(subtotal) || amount.gt(staffDiscountCap(subtotal, maxDiscountPercent)))
  );
}

/**
 * A saved discount re-applied after the subtotal changed (resync, void, comp). An approved discount
 * only shrinks to the subtotal; an unapproved one also to the staff cap.
 */
export function clampSavedDiscount(
  saved: Prisma.Decimal,
  subtotal: Prisma.Decimal,
  maxDiscountPercent: Prisma.Decimal,
  approved: boolean,
): Prisma.Decimal {
  const limit = approved ? subtotal : staffDiscountCap(subtotal, maxDiscountPercent);
  return Prisma.Decimal.min(saved, limit);
}

function checkedMoney(value: Prisma.Decimal): Prisma.Decimal {
  if (!value.isFinite() || value.isNegative() || value.gt(MAX_MONEY)) {
    throw new BadRequestException('Bill amount is outside the supported range');
  }
  return value;
}

/** What a COMPLETED payment applies to the bill: the amount received less the tip on it. */
export function appliedAmount(payment: {
  amount: Prisma.Decimal;
  tipAmount: Prisma.Decimal | null;
}): Prisma.Decimal {
  return payment.amount.minus(payment.tipAmount ?? 0);
}

/** Sum of the applied amounts of the given (COMPLETED) payments. */
export function paidAmount(
  payments: readonly { amount: Prisma.Decimal; tipAmount: Prisma.Decimal | null }[],
): Prisma.Decimal {
  return payments.reduce((sum, payment) => sum.plus(appliedAmount(payment)), new Prisma.Decimal(0));
}

/** What is still owed on a bill: total less applied payments, never below zero. */
export function balanceDue(
  totalAmount: Prisma.Decimal,
  payments: readonly { amount: Prisma.Decimal; tipAmount: Prisma.Decimal | null }[],
): Prisma.Decimal {
  const balance = totalAmount.minus(paidAmount(payments));
  return balance.isNegative() ? new Prisma.Decimal(0) : balance;
}

/**
 * One settlement for the invoice: several partial payments read as a single payment. The method
 * is the one that covered the most money; the reference is kept only for a single payment.
 */
export function summarizePayments<TMethod extends string>(
  payments: readonly {
    paymentMethod: TMethod;
    amount: Prisma.Decimal;
    tipAmount: Prisma.Decimal | null;
    referenceNumber: string | null;
    paidAt: Date | null;
    tenders: unknown;
    tipBreakdown?: unknown;
  }[],
): {
  method: TMethod;
  amount: Prisma.Decimal;
  tipAmount: Prisma.Decimal;
  referenceNumber: string | null;
  paidAt: Date | null;
  tenders: unknown[] | undefined;
  tipBreakdown: unknown[] | undefined;
} | null {
  const [first] = payments;
  if (!first) return null;
  const zero = new Prisma.Decimal(0);
  const amount = payments.reduce((sum, p) => sum.plus(p.amount), zero);
  const tipAmount = payments.reduce((sum, p) => sum.plus(p.tipAmount ?? 0), zero);
  const method =
    dominantMethod(payments.map((p) => ({ method: p.paymentMethod, amount: p.amount }))) ??
    first.paymentMethod;
  const latestPaidAt = payments.reduce<Date | null>(
    (latest, p) => (p.paidAt && (!latest || p.paidAt > latest) ? p.paidAt : latest),
    null,
  );
  const tenders = payments.some((p) => Array.isArray(p.tenders))
    ? payments.flatMap((p) =>
        Array.isArray(p.tenders)
          ? (p.tenders as unknown[])
          : [
              {
                method: p.paymentMethod,
                amount: p.amount.toFixed(2),
                referenceNumber: p.referenceNumber,
              },
            ],
      )
    : undefined;
  const tipBreakdown = payments.flatMap((p) =>
    Array.isArray(p.tipBreakdown) ? (p.tipBreakdown as unknown[]) : [],
  );
  return {
    method,
    amount,
    tipAmount,
    referenceNumber: payments.length === 1 ? first.referenceNumber : null,
    paidAt: latestPaidAt,
    tenders,
    tipBreakdown: tipBreakdown.length ? tipBreakdown : undefined,
  };
}

export function financialYear(date: Date, timezone: string): number {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(date);
  const year = Number(parts.find((part) => part.type === 'year')?.value);
  const month = Number(parts.find((part) => part.type === 'month')?.value);
  return month >= 4 ? year : year - 1;
}

/**
 * A bill may only be requested, generated or paid once the food is served: every KOT on the
 * order is COMPLETED. Sent quantities are fixed on their KOTs, so no ticket can be left behind.
 */
export function isOrderServed(kots: readonly { status: string }[]): boolean {
  return kots.every((kot) => kot.status === 'COMPLETED');
}

export const ORDER_NOT_SERVED_MESSAGE =
  'The bill can be generated only after every item on the order has been served';
