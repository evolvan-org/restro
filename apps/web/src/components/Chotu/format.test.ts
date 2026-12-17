import { stepLabel } from './format';

describe('step chips', () => {
  it('keeps the plain label for an ordinary lookup', () => {
    expect(stepLabel('sales', { from: '2026-12-01', to: '2026-12-11' })).toBe(
      'Reading bills · 1–11 Dec 2026',
    );
  });

  it('says what makes a step different: grouping, filter and comparison', () => {
    expect(
      stepLabel('dishes', {
        from: '2026-12-01',
        to: '2026-12-17',
        groupBy: 'category',
        compareTo: 'lastMonth',
      }),
    ).toBe('Comparing orders · 1–17 Dec 2026 · by category · vs last month');
    expect(
      stepLabel('dishes', {
        from: '2026-12-01',
        to: '2026-12-17',
        groupBy: 'dish',
        filters: { category: 'Main Course' },
        compareTo: 'lastMonth',
      }),
    ).toBe('Comparing orders · 1–17 Dec 2026 · by dish · Main Course · vs last month');
  });

  it('splits a camelCase grouping into words and still understands compareWithPrevious', () => {
    expect(
      stepLabel('sales', {
        from: '2026-12-01',
        to: '2026-12-17',
        groupBy: 'servicePeriod',
        compareWithPrevious: true,
      }),
    ).toBe('Comparing bills · 1–17 Dec 2026 · by service period · vs the days before');
  });
});
