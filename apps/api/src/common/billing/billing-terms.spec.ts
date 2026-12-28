import { planAccess, type PlanAccessRecord } from '../auth/plan-access';
import { configureTestTerms, endOfTerm, paymentDueAt } from './billing-terms';

const IST = 'Asia/Kolkata';
/** Midnight in India at the start of `date`. */
const day = (date: string): Date => new Date(`${date}T00:00:00+05:30`);

describe('endOfTerm', () => {
  it.each([
    ['the usual month', '2026-12-25', 25, '2027-01-25'],
    ['the 1st, which is still the 28th in UTC', '2027-03-01', 1, '2027-04-01'],
    ['31 Jan', '2027-01-31', 31, '2027-02-28'],
    ['back to the 31st', '2027-02-28', 31, '2027-03-31'],
    ['30 days', '2027-03-31', 31, '2027-04-30'],
    ['no billing day yet', '2027-02-28', null, '2027-03-28'],
    ['a fresh start on another day', '2027-01-10', 25, '2027-02-10'],
  ])('%s', (_name, start, billingDay, expected) => {
    const end = endOfTerm(day(start), 'MONTHLY', { timezone: IST, billingDay });
    expect(end).toEqual(day(expected));
  });

  it('handles a year, and 29 February', () => {
    const terms = { timezone: IST, billingDay: 29 };
    expect(endOfTerm(day('2028-02-29'), 'ANNUAL', terms)).toEqual(day('2029-02-28'));
    expect(endOfTerm(day('2026-12-29'), 'ANNUAL', terms)).toEqual(day('2027-12-29'));
  });
});

describe('time to pay', () => {
  const trial: PlanAccessRecord = {
    status: 'TRIALING',
    trialEndsAt: day('2026-12-25'),
    currentPeriodEnd: null,
    graceUntil: null,
    fullLockAt: null,
    restaurant: { timezone: IST, dayClosingCutoffMinute: 240 },
  };
  const at = (time: string): string => planAccess(trial, new Date(`${time}+05:30`)).lock;

  it('is until the end of the 1st for an invoice from the 25th', () => {
    expect(paymentDueAt(day('2026-12-25'), IST)).toEqual(day('2027-01-02'));
    // The same day, whatever time the term ended.
    expect(paymentDueAt(new Date('2026-12-25T15:20:00+05:30'), IST)).toEqual(day('2027-01-02'));
  });

  it('locks when the last day to pay closes, not before', () => {
    expect(at('2026-12-26T12:00:00')).toBe('NONE');
    expect(at('2027-01-01T23:59:00')).toBe('NONE');
    expect(at('2027-01-02T03:59:00')).toBe('NONE');
    expect(at('2027-01-02T04:00:00')).toBe('FULL');
  });

  it('follows shortened test periods to the second', () => {
    configureTestTerms({ monthMs: 600_000, dueMs: 180_000 });
    try {
      expect(at('2026-12-25T00:02:59')).toBe('NONE');
      expect(at('2026-12-25T00:03:00')).toBe('FULL');
      const terms = { timezone: IST, billingDay: 25 };
      expect(endOfTerm(day('2026-12-25'), 'MONTHLY', terms)).toEqual(
        new Date('2026-12-25T00:10:00+05:30'),
      );
    } finally {
      configureTestTerms({ monthMs: null, dueMs: null });
    }
  });
});
