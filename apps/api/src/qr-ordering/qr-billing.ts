import type { QrMoneyTotals } from '@rms/api-contract';
import { Prisma } from '@rms/db';
import { computeBillTotals, type TaxClass } from '@rms/shared';

import type { BillRates } from '../bills/billing-calc';

type Decimal = Prisma.Decimal;
const ZERO = new Prisma.Decimal(0);

export type QrTotals = {
  subtotal: Decimal;
  discount: Decimal;
  gstRate: Decimal;
  cgst: Decimal;
  sgst: Decimal;
  /** Liquor VAT (REST-133). */
  vatRate: Decimal;
  vat: Decimal;
  /** Optional, untaxed service charge (REST-133); 0 when off or removed. */
  serviceChargeRate: Decimal;
  serviceCharge: Decimal;
  /** Exactly what the staff bill stores as `totalAmount`, in paise. */
  exactTotal: Decimal;
  /**
   * Always zero. QR bills are not rounded to the rupee: the staff bill (`calculateBill`) settles
   * to the paisa, so any round-off would make the guests' shares disagree with the amount due.
   */
  roundOff: Decimal;
  /** What guests pay: equal to `exactTotal`, to the paisa. */
  payable: Decimal;
};

/** A guest-visible line: units ordered (or billed), optionally some comped, and its tax class. */
export type QrTotalsLine = {
  unitPrice: Decimal;
  quantity: number;
  compedQuantity?: number;
  taxClass: TaxClass;
};

export function money(value: Decimal): Decimal {
  return value.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
}

export function lineSubtotal(lines: readonly { quantity: number; unitPrice: Decimal }[]): Decimal {
  return lines.reduce((sum, line) => sum.plus(line.unitPrice.mul(line.quantity)), ZERO);
}

/**
 * The staff bill's arithmetic (`computeBillTotals`, REST-133): GST and liquor VAT by tax class,
 * the discount apportioned between them, and the untaxed service charge. No rupee round-off: the
 * payable amount must equal the staff bill's `totalAmount` to the paisa or settlement is refused.
 */
export function computeTotals(input: {
  lines: readonly QrTotalsLine[];
  rates: BillRates;
  discount?: Decimal;
}): QrTotals {
  const chargeable = input.lines.reduce(
    (sum, line) => sum.plus(line.unitPrice.mul(line.quantity - (line.compedQuantity ?? 0))),
    ZERO,
  );
  // Defensive: a saved discount never exceeds what is on the table now.
  const discount = Prisma.Decimal.min(money(input.discount ?? ZERO), money(chargeable));
  const totals = computeBillTotals({
    lines: input.lines.map((line) => ({
      unitPrice: line.unitPrice.toFixed(2),
      billedUnits: line.quantity,
      compedUnits: line.compedQuantity ?? 0,
      taxClass: line.taxClass,
    })),
    discountAmount: discount.toFixed(2),
    gstRate: input.rates.gstRate.toFixed(2),
    vatRate: input.rates.vatRate.toFixed(2),
    serviceChargeRate: input.rates.serviceChargeRate.toFixed(2),
  });
  const exactTotal = new Prisma.Decimal(totals.totalAmount);
  return {
    subtotal: new Prisma.Decimal(totals.subtotal),
    discount: new Prisma.Decimal(totals.discountAmount),
    gstRate: input.rates.gstRate,
    cgst: new Prisma.Decimal(totals.cgstAmount),
    sgst: new Prisma.Decimal(totals.sgstAmount),
    vatRate: input.rates.vatRate,
    vat: new Prisma.Decimal(totals.vatAmount),
    serviceChargeRate: input.rates.serviceChargeRate,
    serviceCharge: new Prisma.Decimal(totals.serviceChargeAmount),
    exactTotal,
    roundOff: ZERO,
    payable: exactTotal,
  };
}

/** Wire shape for `qrMoneyTotalsSchema`; `total` is the payable amount (to the paisa). */
export function toTotalsDto(totals: QrTotals): QrMoneyTotals {
  return {
    subtotal: totals.subtotal.toFixed(2),
    discount: totals.discount.toFixed(2),
    gstRate: totals.gstRate.toFixed(2),
    cgst: totals.cgst.toFixed(2),
    sgst: totals.sgst.toFixed(2),
    vatRate: totals.vatRate.toFixed(2),
    vat: totals.vat.toFixed(2),
    serviceChargeRate: totals.serviceChargeRate.toFixed(2),
    serviceCharge: totals.serviceCharge.toFixed(2),
    roundOff: totals.roundOff.toFixed(2),
    total: totals.payable.toFixed(2),
  };
}

/**
 * Splits an amount into `people` shares, in paise, that add up to it exactly: everyone pays the
 * floor and the first shares carry one extra paisa each for the remainder.
 */
export function splitEqually(payable: Decimal, people: number): Decimal[] {
  if (!Number.isInteger(people) || people < 1) throw new RangeError('people must be ≥ 1');
  const paise = money(payable).mul(100);
  const base = paise.div(people).floor();
  const remainder = paise.minus(base.mul(people)).toNumber();
  return Array.from({ length: people }, (_, index) =>
    (index < remainder ? base.plus(1) : base).div(100),
  );
}

/**
 * A by-item share: the claimed lines' subtotal scaled by payable/subtotal so it carries its part of
 * GST and discount; rounded to the paisa (half up).
 */
export function itemShareAmount(claimedSubtotal: Decimal, totals: QrTotals): Decimal {
  if (totals.subtotal.isZero()) return ZERO;
  return money(claimedSubtotal.mul(totals.payable).div(totals.subtotal));
}

/** How many units of each order line are already claimed by other shares. */
export function claimedUnits(
  shares: readonly { claimedItems: readonly { orderItemId: string; quantity: number }[] | null }[],
): Map<string, number> {
  const claimed = new Map<string, number>();
  for (const share of shares) {
    for (const item of share.claimedItems ?? []) {
      claimed.set(item.orderItemId, (claimed.get(item.orderItemId) ?? 0) + item.quantity);
    }
  }
  return claimed;
}

/**
 * The settlement payment method for the staff bill: the method that covered the most money
 * (ties go to the first one recorded). The bill's single payment row cannot hold a mix.
 */
export function dominantMethod<TMethod extends string>(
  payments: readonly { method: TMethod; amount: Decimal }[],
): TMethod | null {
  const totals = new Map<TMethod, Decimal>();
  for (const payment of payments) {
    totals.set(payment.method, (totals.get(payment.method) ?? ZERO).plus(payment.amount));
  }
  let best: TMethod | null = null;
  let bestAmount = ZERO;
  for (const [method, amount] of totals) {
    if (best === null || amount.gt(bestAmount)) {
      best = method;
      bestAmount = amount;
    }
  }
  return best;
}
