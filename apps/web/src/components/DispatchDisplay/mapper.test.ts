import type { DispatchOrder, KotItem } from '@rms/api-contract';

import {
  assignColumns,
  filterBySections,
  isFullyVoided,
  slipHeight,
  slipUrgency,
  stillCookingText,
} from './mapper';

const NOW = Date.parse('2026-12-24T12:00:00.000Z');
const ago = (seconds: number): string => new Date(NOW - seconds * 1000).toISOString();

function dish(overrides: Partial<KotItem> = {}): KotItem {
  return {
    id: 'item',
    orderItemId: 'line',
    menuItemId: 'menu',
    name: 'Dal Makhani',
    quantity: 1,
    specialInstructions: null,
    status: 'READY',
    voidedQuantity: 0,
    voidReason: null,
    coveredBy: [],
    ...overrides,
  };
}

function order(orderId: string, items: KotItem[] = [dish()], sectionId = 'ground'): DispatchOrder {
  return {
    orderId,
    table: {
      id: `table-${orderId}`,
      tableNumber: orderId,
      mergedTableNumbers: [],
      section: { id: sectionId, name: sectionId },
    },
    captainName: null,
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

describe('isFullyVoided', () => {
  it('is true only when no dish is left to carry', () => {
    const voided = dish({ quantity: 2, voidedQuantity: 2 });
    expect(isFullyVoided(order('1', [voided]))).toBe(true);
    expect(isFullyVoided(order('1', [voided, dish()]))).toBe(false);
  });
});

describe('stillCookingText', () => {
  const cooking = (orderId: string, destination: 'KITCHEN' | 'BAR') => ({
    kotId: `${orderId}-${destination}`,
    orderId,
    table: order(orderId).table,
    destination,
    status: 'PREPARING' as const,
    sentAt: ago(60),
  });

  it('counts only the tickets of that order, by station', () => {
    const rows = [cooking('1', 'BAR'), cooking('1', 'BAR'), cooking('1', 'KITCHEN')];
    expect(stillCookingText('1', rows)).toBe('1 kitchen ticket, 2 bar tickets');
    expect(stillCookingText('2', rows)).toBeNull();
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
