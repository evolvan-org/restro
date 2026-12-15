import { Prisma } from '@rms/db';

import { type MenuItemStockRecord, toMenuItemStock } from './menu-item-stock';

const D = (value: Prisma.Decimal.Value): Prisma.Decimal => new Prisma.Decimal(value);
const OPENED = new Date('2026-11-01T00:00:00Z');

type Line = MenuItemStockRecord['recipeItems'][number];
type Stock = Line['stockItem'];

const line = (
  stock: Partial<Stock> & Pick<Stock, 'id' | 'name'>,
  overrides: Partial<Omit<Line, 'stockItem'>> = {},
): Line => ({
  quantity: D(100),
  unit: 'G',
  wasteBufferPct: null,
  ...overrides,
  stockItem: {
    wasteBufferPct: D(0),
    baseUnit: 'G',
    openedAt: OPENED,
    isActive: true,
    currentStock: D(1000),
    reorderLevel: D(0),
    ...stock,
  },
});

const dish = (recipeItems: Line[], recipeRequired = true): MenuItemStockRecord => ({
  id: '11111111-1111-4111-8111-111111111111',
  recipeRequired,
  recipeItems,
});

const PANEER = '22222222-2222-4222-8222-222222222222';
const CREAM = '33333333-3333-4333-8333-333333333333';

describe('menu item stock (REST-152)', () => {
  it('finds the ingredient that limits how many portions can be made', () => {
    const stock = toMenuItemStock(
      dish([
        line({ id: PANEER, name: 'Paneer', currentStock: D(2000) }, { quantity: D(150) }),
        line({ id: CREAM, name: 'Cream', baseUnit: 'ML', currentStock: D(500) }, { unit: 'ML' }),
      ]),
      true,
    );
    expect(stock.lines.map((l) => l.portions)).toEqual([13, 5]);
    expect(stock.portions).toBe(5);
    expect(stock.limitingStockItemId).toBe(CREAM);
  });

  it('converts kg and l to the base unit and counts the waste buffer', () => {
    const stock = toMenuItemStock(
      dish([
        line(
          { id: PANEER, name: 'Paneer', currentStock: D(2100), wasteBufferPct: D(5) },
          { quantity: D('0.2'), unit: 'KG' },
        ),
      ]),
      true,
    );
    // 200 g + 5% = 210 g a portion; 2100 g makes 10.
    expect(stock.lines[0]).toMatchObject({ perPortion: '210', bufferPct: '5', portions: 10 });
  });

  it('uses the line buffer over the ingredient default', () => {
    const stock = toMenuItemStock(
      dish([
        line(
          { id: PANEER, name: 'Paneer', wasteBufferPct: D(50) },
          { wasteBufferPct: D(0), quantity: D(100) },
        ),
      ]),
      true,
    );
    expect(stock.lines[0]).toMatchObject({ bufferPct: '0', perPortion: '100', portions: 10 });
  });

  it('counts an ingredient without opening stock, or below zero, as none', () => {
    const stock = toMenuItemStock(
      dish([
        line({ id: PANEER, name: 'Paneer', openedAt: null }),
        line({ id: CREAM, name: 'Cream', currentStock: D(-50) }),
      ]),
      true,
    );
    expect(stock.lines.map((l) => l.portions)).toEqual([0, 0]);
    expect(stock.lines[0]?.lowStock).toBe(false);
    expect(stock.portions).toBe(0);
  });

  it('flags stock at or below the reorder level', () => {
    const stock = toMenuItemStock(
      dish([line({ id: PANEER, name: 'Paneer', currentStock: D(300), reorderLevel: D(300) })]),
      true,
    );
    expect(stock.lines[0]?.lowStock).toBe(true);
  });

  it('hides stock numbers from callers without stock access', () => {
    const stock = toMenuItemStock(dish([line({ id: PANEER, name: 'Paneer' })]), false);
    expect(stock.stockVisible).toBe(false);
    expect(stock.portions).toBeNull();
    expect(stock.lines[0]).toMatchObject({
      name: 'Paneer',
      quantity: '100',
      perPortion: '100',
      currentStock: null,
      lowStock: null,
      portions: null,
    });
  });

  it('skips lines whose ingredient has no base unit, and items sold as bought', () => {
    expect(
      toMenuItemStock(dish([line({ id: PANEER, name: 'Paneer', baseUnit: null })]), true),
    ).toMatchObject({ portions: null, limitingStockItemId: null });
    expect(toMenuItemStock(dish([], false), true)).toMatchObject({
      recipeRequired: false,
      portions: null,
      lines: [],
    });
  });
});
