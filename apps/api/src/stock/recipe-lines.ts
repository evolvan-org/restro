import { Prisma, type Unit } from '@rms/db';

import { Decimal, ZERO } from './stock-ledger';

const UNIT_FACTOR: Record<Unit, number> = { G: 1, KG: 1000, ML: 1, L: 1000, UNIT: 1 };

const ingredientSelect = { select: { id: true, wasteBufferPct: true, baseUnit: true } } as const;

/**
 * Everything a dish's stock use depends on (REST-151): the base recipe, each portion's own recipe
 * (`variantId`), and the ingredients each add-on uses. Select it on the menu item.
 */
export const dishRecipeSelect = {
  recipeItems: {
    where: { isActive: true },
    select: {
      quantity: true,
      unit: true,
      wasteBufferPct: true,
      variantId: true,
      stockItem: ingredientSelect,
    },
  },
  modifierRecipeItems: {
    select: { modifierId: true, quantity: true, unit: true, stockItem: ingredientSelect },
  },
} satisfies Prisma.MenuItemSelect;

export type DishRecipe = Prisma.MenuItemGetPayload<{ select: typeof dishRecipeSelect }>;

/** One ingredient one unit of the dish uses, in its base unit (g, ml or unit). */
export type RecipeNeed = {
  stockItemId: string;
  quantity: Prisma.Decimal;
  /** The part of `quantity` inside the waste buffer (REST-102). */
  bufferQuantity: Prisma.Decimal;
};

/** Quantity in the ingredient's base unit (g, ml or unit), unrounded. */
function toBase(quantity: Prisma.Decimal.Value, unit: Unit): Prisma.Decimal {
  return new Decimal(quantity).mul(UNIT_FACTOR[unit]);
}

/**
 * What one unit of a dish takes from stock: the portion's own recipe when it has one, else the base
 * recipe × the portion factor, plus every chosen add-on's ingredients. Lines for the same ingredient
 * are added up. An ingredient with no base unit is skipped (it can't be stocked yet).
 */
export function dishRecipeLines(
  dish: DishRecipe,
  choice: {
    variantId?: string | null;
    portionFactor?: Prisma.Decimal.Value | null;
    modifierIds?: readonly string[];
  } = {},
): RecipeNeed[] {
  const own = choice.variantId
    ? dish.recipeItems.filter((line) => line.variantId === choice.variantId)
    : [];
  const factor = own.length ? new Decimal(1) : new Decimal(choice.portionFactor ?? 1);
  const lines = (own.length ? own : dish.recipeItems.filter((line) => line.variantId === null)).map(
    (line) => ({
      stockItem: line.stockItem,
      quantity: toBase(line.quantity, line.unit).mul(factor),
      bufferPct: new Decimal(line.wasteBufferPct ?? line.stockItem.wasteBufferPct),
    }),
  );
  for (const modifierId of choice.modifierIds ?? []) {
    for (const line of dish.modifierRecipeItems) {
      if (line.modifierId !== modifierId) continue;
      lines.push({
        stockItem: line.stockItem,
        quantity: toBase(line.quantity, line.unit),
        bufferPct: new Decimal(line.stockItem.wasteBufferPct),
      });
    }
  }

  const needs = new Map<string, RecipeNeed>();
  for (const line of lines) {
    if (!line.stockItem.baseUnit || line.quantity.lte(ZERO)) continue;
    const need = needs.get(line.stockItem.id) ?? {
      stockItemId: line.stockItem.id,
      quantity: ZERO,
      bufferQuantity: ZERO,
    };
    need.quantity = need.quantity.plus(line.quantity);
    need.bufferQuantity = need.bufferQuantity.plus(line.quantity.mul(line.bufferPct).div(100));
    needs.set(line.stockItem.id, need);
  }
  return [...needs.values()];
}

/** `need` × `units`, rounded to the stored 3 places. */
export function scaleNeed(
  need: RecipeNeed,
  units: Prisma.Decimal.Value,
): { quantity: Prisma.Decimal; bufferQuantity: Prisma.Decimal } {
  return {
    quantity: need.quantity.mul(units).toDecimalPlaces(3, Decimal.ROUND_HALF_UP),
    bufferQuantity: need.bufferQuantity.mul(units).toDecimalPlaces(3, Decimal.ROUND_HALF_UP),
  };
}
