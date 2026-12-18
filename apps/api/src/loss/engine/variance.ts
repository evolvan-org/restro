import type { KotStatus, LossVarianceStatus, Prisma, VoidResolutionStatus } from '@rms/db';

import { Decimal, ZERO } from '../../stock/stock-ledger';

/*
 * Variance engine (REST-94 plan §4.1). Pure: plain data in, numbers out. All quantities are in the
 * ingredient's base unit (g, ml, unit) and positive.
 *
 *   actual      = opening + received − waste − closing   (OPENING / ADJUSTMENT movements ignored)
 *   theoretical = what the cooked, not-voided dishes used (their SALE movements)
 *   variance    = actual − theoretical                    (positive = short)
 */

type D = Prisma.Decimal;

const COOKED: ReadonlySet<KotStatus> = new Set(['PREPARING', 'READY', 'COMPLETED']);

export type VarianceVoid = {
  quantity: number;
  kotStatusAtVoid: KotStatus | null;
  resolutionStatus: VoidResolutionStatus;
  /** The guest still paid for it (REST-151). */
  chargedToGuest: boolean;
  /**
   * Served to another table's ticket line (REST-151): its stock was put back, since that ticket
   * deducts the dish itself.
   */
  servedToKotItemId?: string | null;
};

/** Its stock came back: put back, or served to a table whose own ticket deducts it. */
export const stockReturned = (
  entry: Pick<VarianceVoid, 'resolutionStatus' | 'servedToKotItemId'>,
): boolean => entry.resolutionStatus === 'RETURNED_TO_STOCK' || Boolean(entry.servedToKotItemId);

/** One KOT line's SALE deduction of this ingredient inside the window. */
export type VarianceSale = {
  /** Null when the KOT line no longer exists (the movement stays). */
  kotItemId: string | null;
  menuItemId: string | null;
  dishName: string;
  variantName: string | null;
  /** Units on the KOT line. */
  kotQuantity: number;
  /** Σ |SALE| for this line and ingredient. */
  quantity: D;
  voids: readonly VarianceVoid[];
};

export type VarianceInput = {
  closing: D;
  countedAt: Date;
  previous: { lineId: string; countedQuantity: D; countedAt: Date } | null;
  received: D;
  waste: D;
  sales: readonly VarianceSale[];
  unitCost: D | null;
  tolerancePct: D;
  criticalPct: D;
  criticalMinAmount: D;
};

export type VoidOutcomes = {
  unresolved: string;
  servedElsewhere: string;
  loggedAsWaste: string;
  returned: string;
};

export type DishUsage = {
  menuItemId: string | null;
  name: string;
  variantName: string | null;
  /** Cooked, not-voided units. */
  portions: number;
  quantity: string;
};

export type VarianceResult = {
  previousLineId: string | null;
  windowStart: Date | null;
  windowEnd: Date;
  opening: D | null;
  received: D;
  waste: D;
  closing: D;
  actual: D | null;
  theoretical: D;
  voidedCooked: D;
  variance: D | null;
  variancePct: D | null;
  tolerancePct: D;
  unitCost: D | null;
  lossAmount: D | null;
  status: LossVarianceStatus;
  voidOutcomes: VoidOutcomes;
  dishBreakdown: DishUsage[];
};

const q3 = (value: D): D => value.toDecimalPlaces(3, Decimal.ROUND_HALF_UP);

/** A cooked dish the guest paid for and that left the kitchen with no stock movement of its own. */
export const isPaidAway = (
  entry: Pick<VarianceVoid, 'resolutionStatus' | 'chargedToGuest' | 'servedToKotItemId'>,
): boolean =>
  entry.resolutionStatus === 'GIVEN_TO_GUEST' ||
  (entry.chargedToGuest && entry.resolutionStatus !== 'LOGGED_AS_WASTE' && !stockReturned(entry));

export const isCookedVoid = (entry: Pick<VarianceVoid, 'kotStatusAtVoid'>): boolean =>
  entry.kotStatusAtVoid !== null && COOKED.has(entry.kotStatusAtVoid);

/**
 * Usage per cooked unit of a KOT line. Units voided while the ticket was pending were never
 * deducted, so the sale is spread over the units actually cooked. Null when nothing was cooked.
 */
export function usagePerUnit(
  sale: Pick<VarianceSale, 'kotItemId' | 'kotQuantity' | 'quantity' | 'voids'>,
): { perUnit: D; cooked: number } | null {
  const pendingVoided = sale.voids
    .filter((v) => v.kotStatusAtVoid === 'PENDING')
    .reduce((sum, v) => sum + v.quantity, 0);
  const cooked = sale.kotItemId === null ? 1 : sale.kotQuantity - pendingVoided;
  if (cooked <= 0 || sale.quantity.lte(0)) return null;
  return { perUnit: sale.quantity.div(cooked), cooked };
}

type SalesSplit = {
  theoretical: D;
  outcomes: Record<keyof VoidOutcomes, D>;
  dishes: DishUsage[];
};

/**
 * Splits each KOT line's sale into what was served (theoretical) and what was cooked then voided,
 * by outcome. Units voided while the ticket was pending were never deducted, so the per-unit
 * usage is the sale over the units actually cooked.
 */
export function splitSales(sales: readonly VarianceSale[]): SalesSplit {
  const outcomes = { unresolved: ZERO, servedElsewhere: ZERO, loggedAsWaste: ZERO, returned: ZERO };
  const dishes = new Map<string, { usage: DishUsage; quantity: D }>();
  let theoretical: D = ZERO;

  for (const sale of sales) {
    const usage = usagePerUnit(sale);
    if (!usage) continue;
    const { perUnit, cooked } = usage;

    let voidedAfter = 0;
    for (const entry of sale.voids) {
      // The guest paid for it (REST-151): the dish left as a sale, so it counts as served usage
      // unless its stock was put back or logged as waste, which their own movements account for.
      if (!isCookedVoid(entry) || isPaidAway(entry)) continue;
      const units = Math.min(entry.quantity, cooked - voidedAfter);
      if (units <= 0) continue;
      voidedAfter += units;
      const used = perUnit.mul(units);
      const bucket: keyof VoidOutcomes =
        entry.resolutionStatus === 'LOGGED_AS_WASTE'
          ? 'loggedAsWaste'
          : stockReturned(entry)
            ? 'returned'
            : entry.resolutionStatus === 'SERVED_ELSEWHERE'
              ? 'servedElsewhere'
              : 'unresolved';
      outcomes[bucket] = outcomes[bucket].plus(used);
    }

    const served = sale.quantity.minus(perUnit.mul(voidedAfter));
    theoretical = theoretical.plus(served);
    const key = `${sale.menuItemId ?? sale.dishName}::${sale.variantName ?? ''}`;
    const dish = dishes.get(key) ?? {
      usage: {
        menuItemId: sale.menuItemId,
        name: sale.dishName,
        variantName: sale.variantName,
        portions: 0,
        quantity: '0',
      },
      quantity: ZERO,
    };
    dish.usage.portions += cooked - voidedAfter;
    dish.quantity = dish.quantity.plus(served);
    dishes.set(key, dish);
  }

  return {
    theoretical: q3(theoretical),
    outcomes: {
      unresolved: q3(outcomes.unresolved),
      servedElsewhere: q3(outcomes.servedElsewhere),
      loggedAsWaste: q3(outcomes.loggedAsWaste),
      returned: q3(outcomes.returned),
    },
    dishes: [...dishes.values()]
      .sort((a, b) => b.quantity.comparedTo(a.quantity) || a.usage.name.localeCompare(b.usage.name))
      .map(({ usage, quantity }) => ({ ...usage, quantity: q3(quantity).toFixed() })),
  };
}

/**
 * OK within tolerance; a surplus beyond it is CHECK (never a case); a shortage beyond it is
 * NEEDS_COST without a cost, CRITICAL at ≥ critical % and ≥ the amount floor, else WATCH.
 * With nothing sold, any difference counts as beyond every percentage.
 */
export function varianceStatus(input: {
  variance: D;
  variancePct: D | null;
  lossAmount: D | null;
  tolerancePct: D;
  criticalPct: D;
  criticalMinAmount: D;
}): LossVarianceStatus {
  const { variance, variancePct, lossAmount } = input;
  if (variance.isZero()) return 'OK';
  const beyond = (limit: D) => variancePct === null || variancePct.abs().gt(limit);
  if (!beyond(input.tolerancePct)) return 'OK';
  if (variance.isNegative()) return 'CHECK';
  if (lossAmount === null) return 'NEEDS_COST';
  const critical =
    (variancePct === null || variancePct.gte(input.criticalPct)) &&
    lossAmount.gte(input.criticalMinAmount);
  return critical ? 'CRITICAL' : 'WATCH';
}

export function computeVariance(input: VarianceInput): VarianceResult {
  const voidOutcomes = (split: SalesSplit): VoidOutcomes => ({
    unresolved: split.outcomes.unresolved.toFixed(),
    servedElsewhere: split.outcomes.servedElsewhere.toFixed(),
    loggedAsWaste: split.outcomes.loggedAsWaste.toFixed(),
    returned: split.outcomes.returned.toFixed(),
  });

  if (!input.previous) {
    const empty = splitSales([]);
    return {
      previousLineId: null,
      windowStart: null,
      windowEnd: input.countedAt,
      opening: null,
      received: ZERO,
      waste: ZERO,
      closing: input.closing,
      actual: null,
      theoretical: ZERO,
      voidedCooked: ZERO,
      variance: null,
      variancePct: null,
      tolerancePct: input.tolerancePct,
      unitCost: input.unitCost,
      lossAmount: null,
      status: 'FIRST_COUNT',
      voidOutcomes: voidOutcomes(empty),
      dishBreakdown: [],
    };
  }

  const split = splitSales(input.sales);
  const opening = input.previous.countedQuantity;
  const actual = q3(opening.plus(input.received).minus(input.waste).minus(input.closing));
  const variance = q3(actual.minus(split.theoretical));
  const variancePct = split.theoretical.isZero()
    ? null
    : variance.div(split.theoretical).mul(100).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  const lossAmount = input.unitCost
    ? variance.mul(input.unitCost).toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
    : null;

  return {
    previousLineId: input.previous.lineId,
    windowStart: input.previous.countedAt,
    windowEnd: input.countedAt,
    opening,
    received: input.received,
    waste: input.waste,
    closing: input.closing,
    actual,
    theoretical: split.theoretical,
    voidedCooked: split.outcomes.unresolved.plus(split.outcomes.servedElsewhere),
    variance,
    variancePct,
    tolerancePct: input.tolerancePct,
    unitCost: input.unitCost,
    lossAmount,
    status: varianceStatus({
      variance,
      variancePct,
      lossAmount,
      tolerancePct: input.tolerancePct,
      criticalPct: input.criticalPct,
      criticalMinAmount: input.criticalMinAmount,
    }),
    voidOutcomes: voidOutcomes(split),
    dishBreakdown: split.dishes,
  };
}

/** Shortage at cost over every costed ingredient that came out short. */
export function totalLoss(results: readonly Pick<VarianceResult, 'lossAmount'>[]): D {
  return results.reduce(
    (sum, result) => (result.lossAmount?.gt(0) ? sum.plus(result.lossAmount) : sum),
    ZERO,
  );
}
