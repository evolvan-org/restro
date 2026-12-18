import { comparisonCaveats, comparisonRange } from './shared';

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

describe('comparing this week with last week', () => {
  const tz = 'Asia/Kolkata';
  // Thursday 17 Dec 2026; this week so far is Mon 14 – Thu 17.
  it('compares the same weekdays one week earlier, not the days right before', () => {
    const range = { from: '2026-12-14', to: '2026-12-17', tz };
    expect(comparisonRange(range, 'lastWeek')).toEqual({
      from: '2026-12-07',
      to: '2026-12-10',
      tz,
    });
    expect(comparisonRange(range, 'previous')).toEqual({
      from: '2026-12-10',
      to: '2026-12-13',
      tz,
    });
  });

  it('says that today is partial', () => {
    const range = { from: '2026-12-14', to: '2026-12-17', tz };
    const notes = comparisonCaveats(range, comparisonRange(range, 'lastWeek'), '2026-12-17');
    expect(notes).toEqual(['Today (17 Dec) is still in progress, so its figures are partial.']);
  });

  it('warns when the two windows start on different weekdays', () => {
    const range = { from: '2026-12-14', to: '2026-12-17', tz };
    const notes = comparisonCaveats(range, comparisonRange(range, 'previous'), '2026-12-20');
    expect(notes).toEqual([
      'The two periods start on different weekdays (Mon and Thu), so their mix of weekdays differs.',
    ]);
  });

  it('has nothing to add for a whole past week against the week before', () => {
    const range = { from: '2026-12-07', to: '2026-12-13', tz };
    expect(comparisonCaveats(range, comparisonRange(range, 'lastWeek'), '2026-12-17')).toEqual([]);
  });
});
