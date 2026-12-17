import { comparisonRange } from './shared';

const range = (from: string, to: string) => ({ from, to, tz: 'Asia/Kolkata' });

describe('comparisonRange', () => {
  it('previous is the same number of days directly before, with no overlap', () => {
    expect(comparisonRange(range('2026-12-01', '2026-12-17'), 'previous')).toMatchObject({
      from: '2026-11-14',
      to: '2026-11-30',
    });
  });

  it('lastMonth compares the same calendar days, not the days before', () => {
    expect(comparisonRange(range('2026-12-01', '2026-12-17'), 'lastMonth')).toMatchObject({
      from: '2026-11-01',
      to: '2026-11-17',
    });
  });

  it('lastMonth of a full month is the full previous month', () => {
    expect(comparisonRange(range('2026-12-01', '2026-12-31'), 'lastMonth')).toMatchObject({
      from: '2026-11-01',
      to: '2026-11-30',
    });
    expect(comparisonRange(range('2026-03-01', '2026-03-31'), 'lastMonth')).toMatchObject({
      from: '2026-02-01',
      to: '2026-02-28',
    });
  });

  it('lastMonth clamps a day the earlier month does not have', () => {
    expect(comparisonRange(range('2026-03-29', '2026-03-31'), 'lastMonth')).toMatchObject({
      from: '2026-02-28',
      to: '2026-02-28',
    });
  });

  it('crosses a year boundary', () => {
    expect(comparisonRange(range('2026-01-01', '2026-01-10'), 'lastMonth')).toMatchObject({
      from: '2025-12-01',
      to: '2025-12-10',
    });
  });

  it('lastYear keeps the same days, and a leap day lands on 28 Feb', () => {
    expect(comparisonRange(range('2026-12-01', '2026-12-17'), 'lastYear')).toMatchObject({
      from: '2025-12-01',
      to: '2025-12-17',
    });
    expect(comparisonRange(range('2028-02-29', '2028-02-29'), 'lastYear')).toMatchObject({
      from: '2027-02-28',
      to: '2027-02-28',
    });
  });

  it('keeps the restaurant time zone', () => {
    expect(comparisonRange(range('2026-12-01', '2026-12-17'), 'lastMonth').tz).toBe('Asia/Kolkata');
  });
});
