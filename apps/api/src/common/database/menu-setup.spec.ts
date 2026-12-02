import { ConflictException } from '@nestjs/common';

import { assertOrderable, isOrderable, type MenuSetupRecord, setupIssuesOf } from './menu-setup';

const opened = { stockItem: { openedAt: new Date('2026-11-01T00:00:00Z') } };
const unopened = { stockItem: { openedAt: null } };
const dish = (overrides: Partial<MenuSetupRecord> = {}): MenuSetupRecord => ({
  recipeRequired: true,
  recipeSource: 'MANUAL',
  recipeReviewedAt: null,
  recipeItems: [opened],
  ...overrides,
});

describe('menu setup guard (REST-102)', () => {
  it('lets a set-up dish be ordered', () => {
    expect(isOrderable(dish())).toBe(true);
  });

  it('never blocks a "No recipe needed" item', () => {
    expect(isOrderable(dish({ recipeRequired: false, recipeItems: [] }))).toBe(true);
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
