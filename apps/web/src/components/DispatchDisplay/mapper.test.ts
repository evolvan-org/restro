import type { DispatchItem, DispatchOrder } from '@rms/api-contract';

import {
  assignColumns,
  filterBySections,
  slipHeight,
  slipServingGroups,
  slipUrgency,
  stillCookingText,
} from './mapper';

const NOW = Date.parse('2026-12-24T12:00:00.000Z');
const ago = (seconds: number): string => new Date(NOW - seconds * 1000).toISOString();

function dish(overrides: Partial<DispatchItem> = {}): DispatchItem {
  return {
    kotItemId: 'item',
    name: 'Dal Makhani',
    quantity: 1,
    totalQuantity: 1,
    servingGroup: 1,
    specialInstructions: null,
    coveredBy: [],
    ...overrides,
  };
}

function order(
  orderId: string,
  items: DispatchItem[] = [dish()],
  sectionId = 'ground',
): DispatchOrder {
  return {
    orderId,
    table: {
      id: `table-${orderId}`,
      tableNumber: orderId,
      mergedTableNumbers: [],
      section: { id: sectionId, name: sectionId },
    },
    captainName: null,
    cookingCount: 0,
    readySince: ago(0),
    tickets: [{ id: `kot-${orderId}`, kotNumber: 'KOT-000001', destination: 'KITCHEN', items }],
  };
}

describe('slipUrgency', () => {
  it.each([
    [179, 'ok'],
    [180, 'warn'],
    [359, 'warn'],
    [360, 'late'],
  ])('is right after %i seconds', (seconds, expected) => {
    expect(slipUrgency(ago(seconds), NOW)).toBe(expected);
  });
});

describe('filterBySections', () => {
  const rows = [order('1', [], 'ground'), order('2', [], 'rooftop'), order('3', [], 'garden')];
  const shown = (ids: string[]) => filterBySections(rows, ids).map(({ orderId }) => orderId);

  it('shows every section when none is picked, else only the picked ones', () => {
    expect(shown([])).toEqual(['1', '2', '3']);
    expect(shown(['rooftop', 'garden'])).toEqual(['2', '3']);
  });
});

describe('slipServingGroups', () => {
  it('names each group on the slip once, in serving order', () => {
    const items = [dish({ servingGroup: 2 }), dish(), dish({ servingGroup: 2 })];
    expect(slipServingGroups(order('1', items))).toBe('1st+2nd');
  });
});

describe('stillCookingText', () => {
  it('counts the dishes still cooking', () => {
    expect(stillCookingText(0)).toBeNull();
    expect(stillCookingText(1)).toBe('1 more dish still cooking');
    expect(stillCookingText(3)).toBe('3 more dishes still cooking');
  });
});

describe('assignColumns', () => {
  it('fills the shortest column first', () => {
    const long = order('1', [dish(), dish(), dish(), dish()]);
    expect(slipHeight(long)).toBeGreaterThan(slipHeight(order('2')));
    const columns = assignColumns(new Map(), [long, order('2'), order('3')], 2);
    expect([...columns]).toEqual([
      ['1', 0],
      ['2', 1],
      ['3', 1],
    ]);
  });

  it('keeps every other slip in its column when one is sent', () => {
    const orders = ['1', '2', '3', '4', '5'].map((id) => order(id));
    const before = assignColumns(new Map(), orders, 3);
    const after = assignColumns(
      before,
      orders.filter(({ orderId }) => orderId !== '1'),
      3,
    );
    for (const [id, column] of after) expect(column).toBe(before.get(id));
    // The freed space goes to the next new slip.
    const next = assignColumns(after, [...orders.slice(1), order('6')], 3);
    expect(next.get('6')).toBe(before.get('1'));
    expect(next.get('4')).toBe(before.get('4'));
  });

  it('places slips again when their column no longer exists', () => {
    const columns = assignColumns(new Map([['1', 3]]), [order('1')], 2);
    expect(columns.get('1')).toBe(0);
  });
});
