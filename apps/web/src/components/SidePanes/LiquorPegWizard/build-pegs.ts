import { type MenuItemVariantInput, pegPortionFactor, type RecipeRow } from '@rms/api-contract';

/** A peg the owner sells, e.g. 30 ml at ₹250. */
export type PegChoice = { ml: number; price: string };

export type BuildPegPayloadInput = {
  /** ml the base recipe pours: one peg at factor 1. */
  basePegMl: number;
  /** ml in one bottle of the liquor. */
  bottleMl: number;
  pegs: readonly PegChoice[];
  /** The full-bottle portion, or null when it is unticked. */
  bottle: { price: string } | null;
  /** The item's current base recipe (other lines such as mixers are kept). */
  existingBaseRecipe: readonly RecipeRow[];
  stockItemId: string;
};

export type PegPayload = {
  variants: MenuItemVariantInput[];
  recipe: RecipeRow[];
};

/** "30 ml", "22.5 ml". */
export function pegName(ml: number): string {
  return `${Number(ml.toFixed(3))} ml`;
}

/** Never "Full": `portionFactorForVariant` reads "Full" as one peg (REST-158). */
export function bottleName(bottleMl: number): string {
  return `Bottle (${Number(bottleMl.toFixed(3))} ml)`;
}

/**
 * The menu write payload for a liquor sold by the peg and the bottle (REST-158). Every portion
 * carries an explicit factor against the base peg and uses the base recipe (`recipe: []`). The
 * base recipe keeps its other lines; the liquor line is set to the base peg in ml.
 */
export function buildPegPayload(input: BuildPegPayloadInput): PegPayload {
  const { basePegMl, bottleMl, stockItemId } = input;
  const pegs = [...input.pegs].sort((a, b) => a.ml - b.ml);

  const variants: MenuItemVariantInput[] = pegs.map((peg) => ({
    name: pegName(peg.ml),
    price: peg.price,
    portionFactor: pegPortionFactor(peg.ml, basePegMl),
    recipe: [],
  }));
  if (input.bottle) {
    variants.push({
      name: bottleName(bottleMl),
      price: input.bottle.price,
      portionFactor: pegPortionFactor(bottleMl, basePegMl),
      recipe: [],
    });
  }

  const liquorLine = (wasteBufferPct: string | null | undefined): RecipeRow => ({
    stockItemId,
    quantity: String(Number(basePegMl.toFixed(3))),
    unit: 'ML',
    wasteBufferPct: wasteBufferPct ?? null,
  });
  const existing = input.existingBaseRecipe.filter((row) => row.stockItemId !== '');
  const found = existing.some((row) => row.stockItemId === stockItemId);
  const recipe = found
    ? existing.map((row) =>
        row.stockItemId === stockItemId ? liquorLine(row.wasteBufferPct) : { ...row },
      )
    : [...existing.map((row) => ({ ...row })), liquorLine(null)];

  return { variants, recipe };
}

/** ml the existing base recipe pours of `stockItemId`, if it measures it in ml or l. */
export function existingPegMl(recipe: readonly RecipeRow[], stockItemId: string): number | null {
  const line = recipe.find((row) => row.stockItemId === stockItemId);
  if (!line) return null;
  const quantity = Number(line.quantity);
  if (!(quantity > 0)) return null;
  if (line.unit === 'ML') return quantity;
  if (line.unit === 'L') return quantity * 1000;
  return null;
}
