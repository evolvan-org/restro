import type { WasteDay, WasteEntryStatus, WasteEscalation } from '@rms/api-contract';
import { Prisma } from '@rms/db';

/*
 * Pure waste arithmetic (REST-102), shared by the estimate and the real write so the warning a cook
 * sees before submitting is the outcome they get.
 */

export const Decimal = Prisma.Decimal.clone({ precision: 50 });
export const ZERO = new Decimal(0);
type Value = Prisma.Decimal.Value;

export const money = (value: Value): string =>
  new Decimal(value).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2);

/** Counted waste as % of food cost; null before the day's first sale. */
export function percentOf(counted: Value, foodCost: Value): Prisma.Decimal | null {
  const cost = new Decimal(foodCost);
  if (cost.lte(0)) return null;
  return new Decimal(counted).mul(100).div(cost);
}

export type DayFigures = {
  day: string;
  foodCost: Prisma.Decimal;
  counted: Prisma.Decimal;
  thresholdPct: Prisma.Decimal;
};

export function toWasteDay({ day, foodCost, counted, thresholdPct }: DayFigures): WasteDay {
  const percent = percentOf(counted, foodCost);
  const allowed = foodCost.gt(0) ? foodCost.mul(thresholdPct).div(100) : null;
  return {
    day,
    foodCost: money(foodCost),
    countedCost: money(counted),
    percent: percent ? percent.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2) : null,
    thresholdPct: new Decimal(thresholdPct).toFixed(2),
    headroom: allowed ? money(Decimal.max(ZERO, allowed.minus(counted))) : null,
  };
}

export type Decision = {
  status: Extract<WasteEntryStatus, 'LOGGED' | 'IN_BUFFER' | 'NEEDS_REVIEW'>;
  escalation: WasteEscalation | null;
};

/**
 * - In buffer: a buffer-covered reason whose whole cost fits today's allowance.
 * - Needs review: the counted cost is over the single-entry limit, or this entry takes the day from
 *   at or under the threshold to over it. Later entries on a day already over don't re-escalate.
 * - Logged: everything else.
 */
export function decide(input: {
  coveredByBuffer: boolean;
  countedCost: Prisma.Decimal;
  singleEntryLimit: Prisma.Decimal;
  foodCost: Prisma.Decimal;
  countedBefore: Prisma.Decimal;
  thresholdPct: Prisma.Decimal;
}): Decision {
  const counted = input.countedCost.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  if (counted.gt(input.singleEntryLimit))
    return { status: 'NEEDS_REVIEW', escalation: 'SINGLE_ENTRY' };
  const before = percentOf(input.countedBefore, input.foodCost);
  const after = percentOf(input.countedBefore.plus(counted), input.foodCost);
  if (
    counted.gt(0) &&
    before !== null &&
    after !== null &&
    before.lte(input.thresholdPct) &&
    after.gt(input.thresholdPct)
  ) {
    return { status: 'NEEDS_REVIEW', escalation: 'DAILY_THRESHOLD' };
  }
  if (input.coveredByBuffer && counted.isZero()) return { status: 'IN_BUFFER', escalation: null };
  return { status: 'LOGGED', escalation: null };
}

/** What removing `quantity` oldest-first would cost, without writing (the estimate). */
export function previewFifo(
  batches: readonly { quantityRemaining: Value; unitCost: Value; batchNumber: string }[],
  quantity: Prisma.Decimal,
  fallbackUnitCost: Prisma.Decimal | null,
): { cost: Prisma.Decimal; batchNumbers: string[] } {
  let remaining = quantity;
  let cost = ZERO;
  const batchNumbers: string[] = [];
  for (const batch of batches) {
    if (remaining.lte(0)) break;
    const used = Decimal.min(remaining, batch.quantityRemaining);
    if (used.lte(0)) continue;
    cost = cost.plus(used.mul(batch.unitCost));
    batchNumbers.push(batch.batchNumber);
    remaining = remaining.minus(used);
  }
  if (remaining.gt(0) && fallbackUnitCost) cost = cost.plus(remaining.mul(fallbackUnitCost));
  return { cost, batchNumbers };
}

/** Covered part of a line: what's left of today's allowance for that ingredient. */
export function coveredQuantity(
  quantity: Prisma.Decimal,
  allowance: Prisma.Decimal,
  alreadyCovered: Prisma.Decimal,
): Prisma.Decimal {
  const left = Decimal.max(ZERO, allowance.minus(alreadyCovered));
  return Decimal.min(quantity, left);
}
