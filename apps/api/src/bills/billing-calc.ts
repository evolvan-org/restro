import { BadRequestException } from '@nestjs/common';
import type { UpdateBillRequest } from '@rms/api-contract';
import { Prisma } from '@rms/db';

import { dominantMethod } from '../qr-ordering/qr-billing';

const MAX_MONEY = new Prisma.Decimal('9999999999.99');

export function roundMoney(value: Prisma.Decimal): Prisma.Decimal {
  return value.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
}

/**
 * Σ unit price × billed units. Units voided after sending (REST-115) are not charged, unless the
 * guest still pays for them (REST-151).
 */
export function billingSubtotal(
  lines: readonly {
    quantity: number;
    voidedQuantity?: number;
    chargedVoidQuantity?: number;
    unitPrice: Prisma.Decimal;
  }[],
): Prisma.Decimal {
  return checkedMoney(
    lines.reduce(
      (sum, line) =>
        sum.plus(
          line.unitPrice.mul(
            line.quantity - (line.voidedQuantity ?? 0) + (line.chargedVoidQuantity ?? 0),
          ),
        ),
      new Prisma.Decimal(0),
    ),
  );
}

export function calculateBill(input: {
  subtotal: Prisma.Decimal;
  gstRate: Prisma.Decimal;
  savedDiscount: Prisma.Decimal;
  maxDiscountPercent: Prisma.Decimal;
  discount?: UpdateBillRequest['discount'];
}): {
  subtotal: Prisma.Decimal;
  discountAmount: Prisma.Decimal;
  gstAmount: Prisma.Decimal;
  totalAmount: Prisma.Decimal;
} {
  const { subtotal, gstRate, maxDiscountPercent, discount } = input;
  const value = discount ? new Prisma.Decimal(discount.value) : input.savedDiscount;
  if (discount?.type === 'PERCENT' && value.gt(100)) {
    throw new BadRequestException('Discount percentage cannot exceed 100');
  }
  const discountAmount = roundMoney(
    discount?.type === 'PERCENT' ? subtotal.mul(value).div(100) : value,
  );
  if (
    discountAmount.gt(subtotal) ||
    discountAmount.gt(roundMoney(subtotal.mul(maxDiscountPercent).div(100)))
  ) {
    throw new BadRequestException('Discount exceeds the subtotal or restaurant discount cap');
  }
  const base = subtotal.minus(discountAmount);
  const gstAmount = checkedMoney(roundMoney(base.mul(gstRate).div(100)));
  return {
    subtotal: checkedMoney(subtotal),
    discountAmount: checkedMoney(discountAmount),
    gstAmount,
    totalAmount: checkedMoney(base.plus(gstAmount)),
  };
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
  }[],
): {
  method: TMethod;
  amount: Prisma.Decimal;
  tipAmount: Prisma.Decimal;
  referenceNumber: string | null;
  paidAt: Date | null;
  tenders: unknown[] | undefined;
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
  return {
    method,
    amount,
    tipAmount,
    referenceNumber: payments.length === 1 ? first.referenceNumber : null,
    paidAt: latestPaidAt,
    tenders,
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
