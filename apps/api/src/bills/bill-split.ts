import { BadRequestException } from '@nestjs/common';
import type { SplitBillRequest } from '@rms/api-contract';
import { Prisma } from '@rms/db';

import { money, splitEqually } from '../qr-ordering/qr-billing';

type Decimal = Prisma.Decimal;
const ZERO = new Prisma.Decimal(0);

/** The root bill being divided. Totals are the stored, already-calculated amounts. */
export type SplitRoot = {
  subtotal: Decimal;
  discountAmount: Decimal;
  gstTaxableAmount: Decimal;
  gstAmount: Decimal;
  vatTaxableAmount: Decimal;
  vatAmount: Decimal;
  serviceChargeAmount: Decimal;
  totalAmount: Decimal;
};

/** One order line, with the units that are billable (same rule as `billingSubtotal`). */
export type SplitLine = {
  id: string;
  unitPrice: Decimal;
  quantity: number;
  voidedQuantity: number;
  chargedVoidQuantity: number;
  /** Free units (REST-133): not claimable, since nobody pays for them. */
  compedQuantity: number;
};

/**
 * A child bill to create. Its totals satisfy
 * `totalAmount = subtotal − discount + gst + vat + service charge`.
 */
export type SplitChild = {
  label: string;
  subtotal: Decimal;
  discountAmount: Decimal;
  gstTaxableAmount: Decimal;
  gstAmount: Decimal;
  vatTaxableAmount: Decimal;
  vatAmount: Decimal;
  serviceChargeAmount: Decimal;
  totalAmount: Decimal;
  /** BY_ITEM children only: the units this child claims. */
  claimedItems: { orderItemId: string; quantity: number }[] | null;
};

/**
 * Divides `amount` (in whole paise) across `weights` so the parts add up to it exactly. Each part
 * gets the floor of its exact share; the leftover paise go to the largest fractions (ties to the
 * earlier part). Zero weights fall back to an equal split.
 */
export function allocate(amount: Decimal, weights: readonly Decimal[]): Decimal[] {
  if (!weights.length) return [];
  const weightSum = weights.reduce((sum, weight) => sum.plus(weight), ZERO);
  const effective = weightSum.isZero() ? weights.map(() => new Prisma.Decimal(1)) : weights;
  const effectiveSum = weightSum.isZero() ? new Prisma.Decimal(weights.length) : weightSum;
  const paise = amount.mul(100);
  const exact = effective.map((weight) => paise.mul(weight).div(effectiveSum));
  const floors = exact.map((value) => value.floor());
  const leftover = paise.minus(floors.reduce((sum, floor) => sum.plus(floor), ZERO)).toNumber();
  const byFraction = exact
    .map((value, index) => ({ index, fraction: value.minus(floors[index] ?? ZERO) }))
    .sort((a, b) => b.fraction.comparedTo(a.fraction) || a.index - b.index);
  const parts = [...floors];
  for (let step = 0; step < leftover; step += 1) {
    const target = byFraction[step]?.index ?? 0;
    parts[target] = (parts[target] ?? ZERO).plus(1);
  }
  return parts.map((part) => part.div(100));
}

/** Plans the child bills for a split request. Pure: nothing is written here. */
export function planSplit(
  root: SplitRoot,
  request: SplitBillRequest,
  lines: readonly SplitLine[],
): SplitChild[] {
  if (request.mode === 'EQUAL') return planEqual(root, request);
  if (request.mode === 'CUSTOM') return planCustom(root, request.shares);
  return planByItem(root, lines, request.shares);
}

function planEqual(
  root: SplitRoot,
  request: Extract<SplitBillRequest, { mode: 'EQUAL' }>,
): SplitChild[] {
  const labels =
    request.labels ?? Array.from({ length: request.guests }, (_, index) => `Guest ${index + 1}`);
  if (labels.length !== request.guests) {
    throw new BadRequestException('Give one label for each guest');
  }
  const totals = splitEqually(requireDivisibleTotal(root), request.guests);
  return buildChildren(
    root,
    labels.map((label, index) => ({
      label,
      totalAmount: totals[index] ?? ZERO,
      claimedItems: null,
    })),
  );
}

function planCustom(
  root: SplitRoot,
  shares: readonly { label: string; amount: string }[],
): SplitChild[] {
  const totals = shares.map((share) => money(new Prisma.Decimal(share.amount)));
  const sum = totals.reduce((total, amount) => total.plus(amount), ZERO);
  if (!sum.equals(root.totalAmount)) {
    throw new BadRequestException(
      `The shares must add up to the bill total of ${root.totalAmount.toFixed(2)}`,
    );
  }
  return buildChildren(
    root,
    shares.map((share, index) => ({
      label: share.label,
      totalAmount: totals[index] ?? ZERO,
      claimedItems: null,
    })),
  );
}

function planByItem(
  root: SplitRoot,
  lines: readonly SplitLine[],
  shares: readonly {
    label: string;
    items: readonly { orderItemId: string; quantity: number }[];
  }[],
): SplitChild[] {
  const byId = new Map(lines.map((line) => [line.id, line]));
  const claimed = new Map<string, number>();
  for (const share of shares) {
    for (const item of share.items) {
      if (!byId.has(item.orderItemId)) {
        throw new BadRequestException('A claimed item is not on this order');
      }
      claimed.set(item.orderItemId, (claimed.get(item.orderItemId) ?? 0) + item.quantity);
    }
  }
  for (const line of lines) {
    const billable = billableUnits(line);
    const assigned = claimed.get(line.id) ?? 0;
    if (assigned > billable) {
      throw new BadRequestException(`More units are assigned than were ordered: ${line.id}`);
    }
    if (assigned < billable) {
      throw new BadRequestException(`Some units are not assigned to a guest: ${line.id}`);
    }
  }

  const subtotalOf = (items: readonly { orderItemId: string; quantity: number }[]): Decimal =>
    items.reduce((sum, item) => {
      const line = byId.get(item.orderItemId);
      return sum.plus((line?.unitPrice ?? ZERO).mul(item.quantity));
    }, ZERO);

  // Every child but the last pays its share of the total; the last one takes the remainder so the
  // children add up to the bill to the paisa.
  const claims = shares.map((share) => mergeClaims(share.items));
  const totals: Decimal[] = [];
  let runningTotal = ZERO;
  claims.forEach((items, index) => {
    if (index === claims.length - 1) {
      totals.push(root.totalAmount.minus(runningTotal));
      return;
    }
    const part = proRata(subtotalOf(items), root);
    totals.push(part);
    runningTotal = runningTotal.plus(part);
  });

  return buildChildren(
    root,
    shares.map((share, index) => ({
      label: share.label,
      totalAmount: totals[index] ?? ZERO,
      claimedItems: claims[index] ?? null,
    })),
  );
}

/**
 * Each child's total, with its share of the discount, GST, VAT and service charge (in proportion
 * to its total), adding up to the root.
 */
function buildChildren(
  root: SplitRoot,
  parts: readonly {
    label: string;
    totalAmount: Decimal;
    claimedItems: SplitChild['claimedItems'];
  }[],
): SplitChild[] {
  for (const part of parts) {
    if (!part.totalAmount.gt(0)) {
      throw new BadRequestException(`Every share must be above zero: ${part.label}`);
    }
  }
  const totals = parts.map((part) => part.totalAmount);
  const discounts = allocate(root.discountAmount, totals);
  const gstTaxables = allocate(root.gstTaxableAmount, totals);
  const gsts = allocate(root.gstAmount, totals);
  const vatTaxables = allocate(root.vatTaxableAmount, totals);
  const vats = allocate(root.vatAmount, totals);
  const serviceCharges = allocate(root.serviceChargeAmount, totals);
  return parts.map((part, index) => {
    const discountAmount = discounts[index] ?? ZERO;
    const gstAmount = gsts[index] ?? ZERO;
    const vatAmount = vats[index] ?? ZERO;
    const serviceChargeAmount = serviceCharges[index] ?? ZERO;
    return {
      label: part.label,
      // subtotal − discount + gst + vat + service charge = total, so the children's subtotals add
      // up to the root's.
      subtotal: part.totalAmount
        .plus(discountAmount)
        .minus(gstAmount)
        .minus(vatAmount)
        .minus(serviceChargeAmount),
      discountAmount,
      gstTaxableAmount: gstTaxables[index] ?? ZERO,
      gstAmount,
      vatTaxableAmount: vatTaxables[index] ?? ZERO,
      vatAmount,
      serviceChargeAmount,
      totalAmount: part.totalAmount,
      claimedItems: part.claimedItems,
    };
  });
}

function requireDivisibleTotal(root: SplitRoot): Decimal {
  if (!root.totalAmount.gt(0)) {
    throw new BadRequestException('Nothing to split: the bill total is zero');
  }
  return root.totalAmount;
}

/** Units a guest pays for: billed units (as `billedUnits`) less comped ones. */
function billableUnits(line: SplitLine): number {
  return line.quantity - line.voidedQuantity + line.chargedVoidQuantity - line.compedQuantity;
}

function mergeClaims(
  items: readonly { orderItemId: string; quantity: number }[],
): { orderItemId: string; quantity: number }[] {
  const merged = new Map<string, number>();
  for (const item of items) {
    merged.set(item.orderItemId, (merged.get(item.orderItemId) ?? 0) + item.quantity);
  }
  return [...merged].map(([orderItemId, quantity]) => ({ orderItemId, quantity }));
}

/** A claimed subtotal's share of the bill total, to the paisa (same ratio as `itemShareAmount`). */
function proRata(claimedSubtotal: Decimal, root: SplitRoot): Decimal {
  if (root.subtotal.isZero()) return ZERO;
  return money(claimedSubtotal.mul(root.totalAmount).div(root.subtotal));
}
