import { ConflictException } from '@nestjs/common';
import { Feature } from '@rms/entitlements';

import {
  assertOrderable,
  isOrderable,
  type MenuSetupRecord,
  setupIssuesOf,
  tracksStock,
} from './menu-setup';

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
    expect(isOrderable(dish(), true)).toBe(true);
  });

  it('blocks a dish without a recipe, even one marked "No recipe needed" (REST-151)', () => {
    expect(setupIssuesOf(dish({ recipeRequired: false, recipeItems: [] }), true)).toEqual([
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
    expect(isOrderable(combo, true)).toBe(true);
  });

  it('accepts portions that all have their own recipe instead of a base one', () => {
    const portioned = dish({
      recipeItems: [{ ...opened, variantId: PORTION }],
      variants: [{ id: PORTION }],
    });
    expect(isOrderable(portioned, true)).toBe(true);
  });

  it('checks opening stock for add-on ingredients too', () => {
    expect(setupIssuesOf(dish({ modifierRecipeItems: [unopened] }), true)).toEqual([
      'INGREDIENT_NOT_STOCKED',
    ]);
  });

  it('lists every missing step', () => {
    expect(setupIssuesOf(dish({ recipeItems: [] }), true)).toEqual(['RECIPE_MISSING']);
    expect(setupIssuesOf(dish({ recipeSource: 'AI_DRAFT' }), true)).toEqual(['RECIPE_UNREVIEWED']);
    expect(setupIssuesOf(dish({ recipeItems: [opened, unopened] }), true)).toEqual([
      'INGREDIENT_NOT_STOCKED',
    ]);
    expect(
      isOrderable(dish({ recipeSource: 'AI_DRAFT', recipeReviewedAt: new Date() }), true),
    ).toBe(true);
  });

  it('tells staff what is missing', () => {
    expect(() => assertOrderable(dish({ recipeItems: [unopened] }), 'Dal Makhani', true)).toThrow(
      new ConflictException(
        'Dal Makhani needs setup before it can be ordered: record opening stock for every ingredient.',
      ),
    );
  });

  describe('without inventory in the package (REST-167)', () => {
    it('lets a recipe-less dish be ordered and never asks for setup', () => {
      const bare = dish({ recipeItems: [], recipeSource: 'AI_DRAFT' });
      expect(setupIssuesOf(bare, false)).toEqual([]);
      expect(isOrderable(bare, false)).toBe(true);
      expect(() => assertOrderable(dish({ recipeItems: [unopened] }), 'Dal', false)).not.toThrow();
    });

    it('tracks stock only when the package includes inventory', () => {
      expect(tracksStock([Feature.INVENTORY, Feature.WASTE])).toBe(true);
      expect(tracksStock([Feature.QR_ORDERING])).toBe(false);
      expect(tracksStock([])).toBe(false);
    });
  });
});
