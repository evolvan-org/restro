import { type FollowUpContext, suggestFollowUps } from './follow-ups';

const base = (over: Partial<FollowUpContext>): FollowUpContext => ({
  dataset: 'sales',
  compared: false,
  range: { from: '2026-12-01', to: '2026-12-17' },
  ...over,
});

describe('suggestFollowUps', () => {
  it('never offers more than two, and never repeats one', () => {
    for (const dataset of ['sales', 'dishes', 'reservations', 'voidsAndLoss', 'waste', 'stock']) {
      const out = suggestFollowUps(base({ dataset }));
      expect(out.length).toBeLessThanOrEqual(2);
      expect(new Set(out).size).toBe(out.length);
    }
  });

  it('pairs a new view with a comparison, worded for the range just shown', () => {
    expect(suggestFollowUps(base({}))).toEqual([
      'Show it day by day',
      'How does that compare with last month?',
    ]);
    expect(suggestFollowUps(base({ range: { from: '2026-12-17', to: '2026-12-17' } }))[1]).toBe(
      'How does that compare with the day before?',
    );
    expect(suggestFollowUps(base({ range: { from: '2026-12-11', to: '2026-12-17' } }))[1]).toBe(
      'How does that compare with the days before?',
    );
    expect(suggestFollowUps(base({ range: { from: '2026-01-01', to: '2026-12-17' } }))[1]).toBe(
      'How does that compare with last year?',
    );
  });

  it('does not suggest what the answer already showed', () => {
    const out = suggestFollowUps(base({ groupBy: 'paymentMethod' }));
    expect(out).not.toContain('Split it by payment method');
    expect(suggestFollowUps(base({ groupBy: 'day' })).join()).not.toContain('day by day');
    expect(suggestFollowUps(base({ compared: true })).join()).not.toContain('compare with');
  });

  it('drills into the biggest mover after a category comparison', () => {
    expect(
      suggestFollowUps(
        base({ dataset: 'dishes', groupBy: 'category', compared: true, topLabel: 'Main Course' }),
      )[0],
    ).toBe('Which dishes drove the change in Main Course?');
    expect(suggestFollowUps(base({ dataset: 'dishes', groupBy: 'dish', compared: true }))[0]).toBe(
      'Show the same by category',
    );
  });

  it('follows a top-dishes answer with the opposite end or the category view', () => {
    expect(suggestFollowUps(base({ dataset: 'dishes', groupBy: 'dish' }))[0]).toBe(
      'Which category sold the most?',
    );
    expect(
      suggestFollowUps(
        base({ dataset: 'dishes', groupBy: 'dish', fromBottom: true, range: null }),
      ).join(),
    ).toContain('best sellers');
  });

  it('offers no comparison for lists, stock or time series', () => {
    expect(suggestFollowUps(base({ mode: 'list' })).join()).not.toContain('compare with');
    expect(suggestFollowUps(base({ dataset: 'stock', range: null }))).toEqual([
      'What is running low?',
      'How much is our stock worth?',
    ]);
    expect(suggestFollowUps(base({ groupBy: 'week' })).join()).not.toContain('compare with');
  });

  it('gives each data set its own next questions', () => {
    expect(suggestFollowUps(base({ dataset: 'waste' }))[0]).toBe('Break the waste down by reason');
    expect(suggestFollowUps(base({ dataset: 'waste', groupBy: 'reason' }))[0]).toBe(
      'Which items did we waste the most?',
    );
    expect(suggestFollowUps(base({ dataset: 'voidsAndLoss', groupBy: 'dish' }))[0]).toBe(
      'Which staff voided the most?',
    );
    expect(suggestFollowUps(base({ dataset: 'reservations' }))[0]).toBe('Bookings by party size');
  });
});
