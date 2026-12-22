import { menuCustomizationsSchema, type MenuItem, menuSetupIssues } from '@rms/api-contract';
import type { Prisma } from '@rms/db';

import type { MenuItemRecord } from './menu-items.repository';

type RecipeRecord = {
  quantity: Prisma.Decimal;
  unit: MenuItem['recipe'][number]['unit'];
  wasteBufferPct?: Prisma.Decimal | null;
  stockItem: { id: string; name: string; wasteBufferPct: Prisma.Decimal; openedAt: Date | null };
};

function toRecipe(rows: readonly RecipeRecord[]): MenuItem['recipe'] {
  return rows.map((row) => ({
    stockItem: {
      id: row.stockItem.id,
      name: row.stockItem.name,
      wasteBufferPct: row.stockItem.wasteBufferPct.toFixed(),
      opened: row.stockItem.openedAt !== null,
    },
    quantity: row.quantity.toFixed(3),
    unit: row.unit,
    wasteBufferPct: row.wasteBufferPct?.toFixed() ?? null,
  }));
}

/** Serialises the same item shape for current responses and immutable revision snapshots. */
/** `tracksStock`: the package includes inventory, so the REST-102 setup checks apply (REST-167). */
export function toMenuItem(record: MenuItemRecord, tracksStock: boolean): MenuItem {
  const {
    recipeItems,
    modifierRecipeItems,
    variants,
    price,
    customizations,
    recipeReviewedAt,
    createdAt,
    updatedAt,
    ...rest
  } = record;
  const config = menuCustomizationsSchema.parse(customizations);
  const recipe = toRecipe(recipeItems);
  const addOns = new Map<string, RecipeRecord[]>();
  for (const row of modifierRecipeItems) {
    addOns.set(row.modifierId, [...(addOns.get(row.modifierId) ?? []), row]);
  }
  const allLines = [
    ...recipeItems,
    ...variants.flatMap((variant) => variant.recipeItems),
    ...modifierRecipeItems,
  ];
  return {
    ...rest,
    price: price.toFixed(2),
    customizations: config,
    variants: variants.map(({ recipeItems: own, ...variant }) => ({
      ...variant,
      price: variant.price.toFixed(2),
      portionFactor: variant.portionFactor.toString(),
      recipe: toRecipe(own),
    })),
    addOnRecipes: [...addOns].map(([modifierId, rows]) => ({ modifierId, recipe: toRecipe(rows) })),
    recipeReviewedAt: recipeReviewedAt?.toISOString() ?? null,
    recipe,
    // REST-102: why the dish can't be ordered yet (empty when it can).
    setupIssues: menuSetupIssues(
      {
        isCombo: config.components.length > 0,
        recipeSource: rest.recipeSource,
        recipeReviewedAt,
        recipe,
        portionsHaveOwnRecipes:
          variants.length > 0 && variants.every((variant) => variant.recipeItems.length > 0),
        ingredients: allLines.map((line) => ({ opened: line.stockItem.openedAt !== null })),
      },
      { tracksStock },
    ),
    createdAt: createdAt.toISOString(),
    updatedAt: updatedAt.toISOString(),
  };
}
