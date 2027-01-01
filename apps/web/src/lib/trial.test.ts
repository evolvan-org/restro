import { trialDaysLeft } from './trial';

describe('trialDaysLeft', () => {
  const now = new Date('2026-12-17T10:00:00.000Z');

  it('rounds a part day up', () => {
    expect(trialDaysLeft('2026-12-26T09:00:00.000Z', now)).toBe(9);
    expect(trialDaysLeft('2026-12-17T11:00:00.000Z', now)).toBe(1);
  });

  it('starts at 14, although signup day is free too', () => {
    expect(trialDaysLeft('2026-12-31T18:30:00.000Z', now)).toBe(14);
  });

  it('never goes below zero', () => {
    expect(trialDaysLeft('2026-12-16T10:00:00.000Z', now)).toBe(0);
  });
});
