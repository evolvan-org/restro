import { Prisma } from '@rms/db';

import { type DishRecipe, dishRecipeLines, scaleNeed } from './recipe-lines';

const D = (value: string | number): Prisma.Decimal => new Prisma.Decimal(value);

const paneer = { id: 'paneer', wasteBufferPct: D(0), baseUnit: 'G' as const };
const chicken = { id: 'chicken', wasteBufferPct: D(0), baseUnit: 'G' as const };
const gravy = { id: 'gravy', wasteBufferPct: D(10), baseUnit: 'ML' as const };
const cheese = { id: 'cheese', wasteBufferPct: D(0), baseUnit: 'G' as const };

const line = (
  stockItem: DishRecipe['recipeItems'][number]['stockItem'],
  quantity: string,
  unit: 'G' | 'KG' | 'ML' | 'L' | 'UNIT',
  variantId: string | null = null,
): DishRecipe['recipeItems'][number] => ({
  quantity: D(quantity),
  unit,
  wasteBufferPct: null,
  variantId,
  stockItem,
});

/** Base: 200 g paneer + 0.1 L gravy. "Chicken" portion has its own recipe; Extra cheese = 30 g. */
const dish: DishRecipe = {
  recipeItems: [
    line(paneer, '200', 'G'),
    line(gravy, '0.1', 'L'),
    line(chicken, '180', 'G', 'v-chicken'),
    line(gravy, '100', 'ML', 'v-chicken'),
  ],
  modifierRecipeItems: [
    { modifierId: 'extra-cheese', quantity: D('30'), unit: 'G', stockItem: cheese },
    { modifierId: 'extra-paneer', quantity: D('50'), unit: 'G', stockItem: paneer },
  ],
};

const asMap = (needs: ReturnType<typeof dishRecipeLines>): Record<string, string> =>
  Object.fromEntries(needs.map((need) => [need.stockItemId, need.quantity.toFixed()]));

describe('dishRecipeLines (REST-151)', () => {
  it('uses the base recipe in base units, with the buffer share of each line', () => {
    const needs = dishRecipeLines(dish);
    expect(asMap(needs)).toEqual({ paneer: '200', gravy: '100' });
    expect(needs.find((need) => need.stockItemId === 'gravy')?.bufferQuantity.toFixed()).toBe('10');
  });

  it('scales the base recipe by the portion factor', () => {
    expect(asMap(dishRecipeLines(dish, { variantId: 'v-half', portionFactor: '0.5' }))).toEqual({
      paneer: '100',
      gravy: '50',
    });
  });

  it("uses a portion's own recipe at one portion, ignoring the factor", () => {
    expect(asMap(dishRecipeLines(dish, { variantId: 'v-chicken', portionFactor: '0.5' }))).toEqual({
      chicken: '180',
      gravy: '100',
    });
  });

  it("adds the chosen add-ons' ingredients and merges the same ingredient", () => {
    expect(asMap(dishRecipeLines(dish, { modifierIds: ['extra-cheese', 'extra-paneer'] }))).toEqual(
      { paneer: '250', gravy: '100', cheese: '30' },
    );
  });

  it('skips an ingredient that has no base unit yet', () => {
    const unstocked = { id: 'saffron', wasteBufferPct: D(0), baseUnit: null };
    expect(asMap(dishRecipeLines({ ...dish, recipeItems: [line(unstocked, '1', 'G')] }))).toEqual(
      {},
    );
  });

  it('scales a need by units, rounded to 3 places', () => {
    const [need] = dishRecipeLines({ ...dish, recipeItems: [line(paneer, '33.3333', 'G')] });
    expect(scaleNeed(need!, 3).quantity.toFixed()).toBe('100');
  });
});

describe('liquor sold by the peg and bottle (REST-158)', () => {
  const whisky = { id: 'whisky', wasteBufferPct: D(0), baseUnit: 'ML' as const };
  /** Base recipe: one 60 ml peg. */
  const liquor: DishRecipe = { recipeItems: [line(whisky, '60', 'ML')], modifierRecipeItems: [] };
  const deducted = (portionFactor: string, units: number): string => {
    const [need] = dishRecipeLines(liquor, { variantId: 'v', portionFactor });
    return need ? scaleNeed(need, units).quantity.toFixed() : '0';
  };

  it('deducts a full 750 ml bottle at factor 12.5, as consumeKot does', () => {
    expect(deducted('12.5', 1)).toBe('750');
    expect(deducted('12.5', 2)).toBe('1500');
  });

  it('deducts each peg at its factor', () => {
    expect(deducted('0.5', 1)).toBe('30');
    expect(deducted('1', 1)).toBe('60');
    expect(deducted('1.5', 1)).toBe('90');
  });
});
