import { ConflictException } from '@nestjs/common';
import {
  MENU_SETUP_ISSUE_LABELS,
  menuCustomizationsSchema,
  type MenuSetupIssue,
  menuSetupIssues,
} from '@rms/api-contract';
import type { Prisma } from '@rms/db';

/**
 * REST-102: a dish can be ordered only once it is set up — a recipe, an AI-drafted recipe reviewed
 * by a person, and opening stock for every ingredient — so every sale can deduct real stock.
 * REST-151: only a combo goes without a recipe; portion and add-on ingredients are checked too.
 * Select this on any menu item an order path is about to accept.
 */
const opened = { select: { openedAt: true } } as const;
export const menuSetupSelect = {
  recipeRequired: true,
  recipeSource: true,
  recipeReviewedAt: true,
  customizations: true,
  recipeItems: { where: { isActive: true }, select: { variantId: true, stockItem: opened } },
  modifierRecipeItems: { select: { stockItem: opened } },
  variants: { where: { isActive: true }, select: { id: true } },
} satisfies Prisma.MenuItemSelect;

export type MenuSetupRecord = Prisma.MenuItemGetPayload<{ select: typeof menuSetupSelect }>;

/** A combo's parts carry the recipes; the combo itself has none. */
export function isCombo(customizations: Prisma.JsonValue): boolean {
  return menuCustomizationsSchema.safeParse(customizations).data?.components.length ? true : false;
}

export function setupIssuesOf(record: MenuSetupRecord): MenuSetupIssue[] {
  const ownRecipe = new Set(record.recipeItems.flatMap((line) => line.variantId ?? []));
  return menuSetupIssues({
    isCombo: isCombo(record.customizations),
    recipeSource: record.recipeSource,
    recipeReviewedAt: record.recipeReviewedAt,
    recipe: record.recipeItems.filter((line) => line.variantId === null),
    portionsHaveOwnRecipes:
      record.variants.length > 0 && record.variants.every((variant) => ownRecipe.has(variant.id)),
    ingredients: [...record.recipeItems, ...record.modifierRecipeItems].map((line) => ({
      opened: line.stockItem.openedAt !== null,
    })),
  });
}

export function isOrderable(record: MenuSetupRecord): boolean {
  return setupIssuesOf(record).length === 0;
}

/** Staff-facing refusal naming what is missing. */
export function assertOrderable(record: MenuSetupRecord, name: string): void {
  const issues = setupIssuesOf(record);
  if (issues.length === 0) return;
  throw new ConflictException(
    `${name} needs setup before it can be ordered: ${issues
      .map((issue) => MENU_SETUP_ISSUE_LABELS[issue].toLowerCase())
      .join('; ')}.`,
  );
}
