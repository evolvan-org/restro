/**
 * Bill arithmetic shared by the API (staff bills, void retotals, QR guest totals) and the web (void
 * preview), so they can never disagree (REST-133).
 *
 * Money is handled as integer paise and rates as basis points (1% = 100) using `bigint`, so there
 * is no floating point and no Decimal dependency. Inputs and outputs are 2dp strings.
 *
 * For a bill with only GST lines and no service charge this reduces exactly to the original
 * `(subtotal − discount) × gstRate` formula.
 */

export type TaxClass = 'GST' | 'LIQUOR_VAT';

export type BillTotalsLine = {
  /** ₹ price of one unit, 2dp string. */
  unitPrice: string;
  /** Units on the bill: quantity − voided + charged voids. */
  billedUnits: number;
  /** Billed units given free. Chargeable = billed − comped. */
  compedUnits: number;
  taxClass: TaxClass;
};

export type BillTotalsInput = {
  lines: readonly BillTotalsLine[];
  /** Resolved ₹ discount, 2dp string. Must not exceed the subtotal. */
  discountAmount: string;
  /** Percent strings, `'0.00'` = off. */
  gstRate: string;
  vatRate: string;
  serviceChargeRate: string;
};

export type BillTotals = {
  /** Σ unit price × chargeable units (comped units excluded). */
  subtotal: string;
  /** Σ unit price × comped units (information only). */
  compAmount: string;
  discountAmount: string;
  gstTaxableAmount: string;
  gstAmount: string;
  cgstAmount: string;
  sgstAmount: string;
  vatTaxableAmount: string;
  vatAmount: string;
  serviceChargeAmount: string;
  totalAmount: string;
};

export class BillTotalsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BillTotalsError';
  }
}

const MONEY_PATTERN = /^\d+(\.\d{1,2})?$/;

/** Parses a non-negative 2dp decimal string into hundredths (paise, or basis points for rates). */
function toHundredths(value: string, label: string): bigint {
  const trimmed = value.trim();
  if (!MONEY_PATTERN.test(trimmed)) {
    throw new BillTotalsError(`${label} must be a non-negative amount with up to 2 decimals`);
  }
  const [whole = '0', fraction = ''] = trimmed.split('.');
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
}

function formatHundredths(value: bigint): string {
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const whole = abs / 100n;
  const fraction = (abs % 100n).toString().padStart(2, '0');
  return `${negative ? '-' : ''}${whole.toString()}.${fraction}`;
}

/** num / den rounded half-up; both non-negative, den > 0. */
function divRound(num: bigint, den: bigint): bigint {
  return (2n * num + den) / (2n * den);
}

/** Applies a basis-point rate (1% = 100) to an amount in paise, rounded half-up. */
function applyRate(amount: bigint, rateBp: bigint): bigint {
  return divRound(amount * rateBp, 10_000n);
}

function toUnits(value: number, label: string): bigint {
  if (!Number.isInteger(value) || value < 0) {
    throw new BillTotalsError(`${label} must be a whole number of units`);
  }
  return BigInt(value);
}

export function computeBillTotals(input: BillTotalsInput): BillTotals {
  const gstBp = toHundredths(input.gstRate, 'GST rate');
  const vatBp = toHundredths(input.vatRate, 'VAT rate');
  const serviceBp = toHundredths(input.serviceChargeRate, 'Service charge rate');
  const discount = toHundredths(input.discountAmount, 'Discount');

  let gstSubtotal = 0n;
  let vatSubtotal = 0n;
  let compAmount = 0n;
  for (const line of input.lines) {
    const price = toHundredths(line.unitPrice, 'Unit price');
    const billed = toUnits(line.billedUnits, 'Billed units');
    const comped = toUnits(line.compedUnits, 'Complimentary units');
    if (comped > billed) {
      throw new BillTotalsError('Complimentary units cannot exceed the billed units');
    }
    const amount = price * (billed - comped);
    compAmount += price * comped;
    if (line.taxClass === 'LIQUOR_VAT') vatSubtotal += amount;
    else gstSubtotal += amount;
  }

  const subtotal = gstSubtotal + vatSubtotal;
  if (discount > subtotal) {
    throw new BillTotalsError('Discount cannot exceed the bill subtotal');
  }

  // Apportion the discount by subtotal share; VAT takes the remainder so the parts add up.
  const gstDiscount = subtotal === 0n ? 0n : divRound(discount * gstSubtotal, subtotal);
  const vatDiscount = discount - gstDiscount;
  const gstTaxable = gstSubtotal - gstDiscount;
  const vatTaxable = vatSubtotal - vatDiscount;

  const gst = applyRate(gstTaxable, gstBp);
  const cgst = divRound(gst, 2n);
  const sgst = gst - cgst;
  const vat = applyRate(vatTaxable, vatBp);
  // Service charge is voluntary and never taxed (CCPA 2022).
  const serviceCharge = applyRate(subtotal - discount, serviceBp);
  const total = subtotal - discount + gst + vat + serviceCharge;

  return {
    subtotal: formatHundredths(subtotal),
    compAmount: formatHundredths(compAmount),
    discountAmount: formatHundredths(discount),
    gstTaxableAmount: formatHundredths(gstTaxable),
    gstAmount: formatHundredths(gst),
    cgstAmount: formatHundredths(cgst),
    sgstAmount: formatHundredths(sgst),
    vatTaxableAmount: formatHundredths(vatTaxable),
    vatAmount: formatHundredths(vat),
    serviceChargeAmount: formatHundredths(serviceCharge),
    totalAmount: formatHundredths(total),
  };
}

/** Resolves a discount to a ₹ amount (2dp). PERCENT discounts above 100 throw. */
export function discountToAmount(
  discount: { type: 'AMOUNT' | 'PERCENT'; value: string },
  subtotal: string,
): string {
  const base = toHundredths(subtotal, 'Subtotal');
  if (discount.type === 'AMOUNT') {
    return formatHundredths(toHundredths(discount.value, 'Discount'));
  }
  const pctBp = toHundredths(discount.value, 'Discount percent');
  if (pctBp > 10_000n) {
    throw new BillTotalsError('Discount percent cannot exceed 100');
  }
  return formatHundredths(applyRate(base, pctBp));
}

/** `amount` as a percent of `subtotal`, 2dp; `'0.00'` when the subtotal is 0. */
export function percentRateOf(amount: string, subtotal: string): string {
  const base = toHundredths(subtotal, 'Subtotal');
  if (base === 0n) return '0.00';
  const value = toHundredths(amount, 'Amount');
  return formatHundredths(divRound(value * 10_000n, base));
}
