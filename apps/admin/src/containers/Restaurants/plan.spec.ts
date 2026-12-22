import { formatDate } from '@/lib/dates';

import { canExtend, extendedEnd, planDates, runningEnd } from './plan';

const NOW = new Date('2026-12-17T10:00:00.000Z');
const TRIAL = {
  status: 'TRIALING',
  state: 'TRIAL',
  interval: null,
  trialEndsAt: '2026-12-19T09:00:00.000Z',
  currentPeriodEnd: null,
  complimentary: false,
} as const;
const LAPSED = {
  ...TRIAL,
  status: 'ACTIVE',
  state: 'LAPSED',
  interval: 'MONTHLY',
  currentPeriodEnd: '2026-12-11T09:00:00.000Z',
} as const;
const COMPLIMENTARY = {
  ...TRIAL,
  status: 'COMPLIMENTARY',
  state: 'ACTIVE',
  trialEndsAt: null,
  complimentary: true,
} as const;

describe('plan dates', () => {
  it('flags a trial with under 3 days left', () => {
    expect(planDates(TRIAL, NOW)).toMatchObject({ note: '2 days left', urgent: true });
    const later = { ...TRIAL, trialEndsAt: '2026-12-26T09:00:00.000Z' };
    expect(planDates(later, NOW)).toMatchObject({ note: '9 days left', urgent: false });
  });

  it('counts read-only days after a lapse', () => {
    expect(planDates(LAPSED, NOW)).toMatchObject({
      name: 'Lapsed',
      date: '11 Dec 2026',
      note: 'Read-only 6 days',
    });
  });

  it('gives complimentary plans no expiry and nothing to extend', () => {
    expect(planDates(COMPLIMENTARY, NOW).date).toBe('No expiry');
    expect(canExtend(COMPLIMENTARY)).toBe(false);
  });

  it('extends from the end date, or from now once lapsed', () => {
    expect(formatDate(extendedEnd(TRIAL, 7, NOW))).toBe('26 Dec 2026');
    expect(formatDate(extendedEnd(LAPSED, 7, NOW))).toBe('24 Dec 2026');
  });

  it('has a term end to wait for only while the plan is running', () => {
    expect(runningEnd(TRIAL, NOW)).toEqual(new Date(TRIAL.trialEndsAt));
    expect(runningEnd(LAPSED, NOW)).toBeNull();
    expect(runningEnd(COMPLIMENTARY, NOW)).toBeNull();
  });
});
