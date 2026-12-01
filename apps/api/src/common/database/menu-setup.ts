import { ConflictException } from '@nestjs/common';
import { MENU_SETUP_ISSUE_LABELS, type MenuSetupIssue, menuSetupIssues } from '@rms/api-contract';
import type { Prisma } from '@rms/db';

/**
 * REST-102: a dish can be ordered only once it is set up — a recipe when one is required, an
 * AI-drafted recipe reviewed by a person, and opening stock for every ingredient — so every sale
 * can deduct real stock. Select this on any menu item an order path is about to accept.
 */
export const menuSetupSelect = {
  recipeRequired: true,
  recipeSource: true,
  recipeReviewedAt: true,
  recipeItems: { select: { stockItem: { select: { openedAt: true } } } },
} satisfies Prisma.MenuItemSelect;

export type MenuSetupRecord = Prisma.MenuItemGetPayload<{ select: typeof menuSetupSelect }>;

export function setupIssuesOf(record: MenuSetupRecord): MenuSetupIssue[] {
  return menuSetupIssues({
    ...record,
    recipe: record.recipeItems.map((line) => ({
      stockItem: { opened: line.stockItem.openedAt !== null },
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
