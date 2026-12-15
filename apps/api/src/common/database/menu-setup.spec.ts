import { ConflictException } from '@nestjs/common';

import { assertOrderable, isOrderable, type MenuSetupRecord, setupIssuesOf } from './menu-setup';

const opened = { variantId: null, stockItem: { openedAt: new Date('2026-11-01T00:00:00Z') } };
const unopened = { variantId: null, stockItem: { openedAt: null } };
const dish = (overrides: Partial<MenuSetupRecord> = {}): MenuSetupRecord => ({
  recipeRequired: true,
  recipeSource: 'MANUAL',
  recipeReviewedAt: null,
  customizations: { groups: [], components: [] },
  recipeItems: [opened],
  modifierRecipeItems: [],
  variants: [],
  ...overrides,
});
const PORTION = '00000000-0000-4000-8000-0000000000a1';

describe('menu setup guard (REST-102)', () => {
  it('lets a set-up dish be ordered', () => {
    expect(isOrderable(dish())).toBe(true);
  });

  it('blocks a dish without a recipe, even one marked "No recipe needed" (REST-151)', () => {
    expect(setupIssuesOf(dish({ recipeRequired: false, recipeItems: [] }))).toEqual([
      'RECIPE_MISSING',
    ]);
  });

  it('lets a combo go without a recipe of its own', () => {
    const combo = dish({
      recipeItems: [],
      customizations: {
        groups: [],
        components: [{ menuItemId: '00000000-0000-4000-8000-0000000000b1', quantity: 1 }],
      },
    });
    expect(isOrderable(combo)).toBe(true);
  });

  it('accepts portions that all have their own recipe instead of a base one', () => {
    const portioned = dish({
      recipeItems: [{ ...opened, variantId: PORTION }],
      variants: [{ id: PORTION }],
    });
    expect(isOrderable(portioned)).toBe(true);
  });

  it('checks opening stock for add-on ingredients too', () => {
    expect(setupIssuesOf(dish({ modifierRecipeItems: [unopened] }))).toEqual([
      'INGREDIENT_NOT_STOCKED',
    ]);
  });

  it('lists every missing step', () => {
    expect(setupIssuesOf(dish({ recipeItems: [] }))).toEqual(['RECIPE_MISSING']);
    expect(setupIssuesOf(dish({ recipeSource: 'AI_DRAFT' }))).toEqual(['RECIPE_UNREVIEWED']);
    expect(setupIssuesOf(dish({ recipeItems: [opened, unopened] }))).toEqual([
      'INGREDIENT_NOT_STOCKED',
    ]);
    expect(isOrderable(dish({ recipeSource: 'AI_DRAFT', recipeReviewedAt: new Date() }))).toBe(
      true,
    );
  });

  it('tells staff what is missing', () => {
    expect(() => assertOrderable(dish({ recipeItems: [unopened] }), 'Dal Makhani')).toThrow(
      new ConflictException(
        'Dal Makhani needs setup before it can be ordered: record opening stock for every ingredient.',
      ),
    );
  });
});
