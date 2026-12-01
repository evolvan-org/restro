import { menuCustomizationsSchema, type MenuItem, menuSetupIssues } from '@rms/api-contract';

import type { MenuItemRecord } from './menu-items.repository';

/** Serialises the same item shape for current responses and immutable revision snapshots. */
export function toMenuItem(record: MenuItemRecord): MenuItem {
  const {
    recipeItems,
    variants,
    price,
    customizations,
    recipeReviewedAt,
    createdAt,
    updatedAt,
    ...rest
  } = record;
  const recipe = recipeItems.map((row) => ({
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
  return {
    ...rest,
    price: price.toFixed(2),
    customizations: menuCustomizationsSchema.parse(customizations),
    variants: variants.map((variant) => ({
      ...variant,
      price: variant.price.toFixed(2),
      portionFactor: variant.portionFactor.toString(),
    })),
    recipeReviewedAt: recipeReviewedAt?.toISOString() ?? null,
    recipe,
    // REST-102: why the dish can't be ordered yet (empty when it can).
    setupIssues: menuSetupIssues({ ...rest, recipeReviewedAt, recipe }),
    createdAt: createdAt.toISOString(),
    updatedAt: updatedAt.toISOString(),
  };
}
