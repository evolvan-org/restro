import { addTerm, extend, periodEndFor, type SubscriptionTerms } from './subscription-change';

const NOW = new Date('2026-12-22T10:00:00Z');
const PAST = new Date('2026-12-01T00:00:00Z');
const FUTURE = new Date('2026-12-30T00:00:00Z');

function terms(overrides: Partial<SubscriptionTerms>): SubscriptionTerms {
  return { status: 'ACTIVE', trialEndsAt: null, currentPeriodEnd: null, ...overrides };
}

describe('addTerm', () => {
  it.each([
    ['2027-01-31T10:00:00Z', 'MONTHLY', '2027-02-28T10:00:00.000Z'],
    ['2026-12-22T10:00:00Z', 'MONTHLY', '2027-01-22T10:00:00.000Z'],
    ['2028-02-29T10:00:00Z', 'ANNUAL', '2029-02-28T10:00:00.000Z'],
  ] as const)('%s + %s', (from, interval, expected) => {
    expect(addTerm(new Date(from), interval).toISOString()).toBe(expected);
  });
});

describe('periodEndFor', () => {
  const nextMonth = new Date('2027-01-22T10:00:00Z');

  it('uses the requested date, including null for no end date', () => {
    const current = terms({ currentPeriodEnd: FUTURE });
    expect(periodEndFor('2027-05-01T00:00:00Z', current, 'MONTHLY', NOW)).toEqual(
      new Date('2027-05-01T00:00:00Z'),
    );
    expect(periodEndFor(null, current, 'MONTHLY', NOW)).toBeNull();
  });

  it.each([
    ['a running term', terms({ currentPeriodEnd: FUTURE }), FUTURE],
    ['a running trial', terms({ status: 'TRIALING', trialEndsAt: FUTURE }), FUTURE],
    ['a lapsed term', terms({ currentPeriodEnd: PAST }), nextMonth],
    ['a complimentary plan', terms({ status: 'COMPLIMENTARY' }), nextMonth],
    ['no subscription', null, nextMonth],
  ])('without one, from %s', (_name, current, expected) => {
    expect(periodEndFor(undefined, current, 'MONTHLY', NOW)).toEqual(expected);
  });
});

describe('extend', () => {
  const day = 86_400_000;
  const after = (from: Date): Date => new Date(from.getTime() + 7 * day);

  it.each([
    [
      'running trial',
      terms({ status: 'TRIALING', trialEndsAt: FUTURE }),
      { status: 'TRIALING', trialEndsAt: after(FUTURE) },
    ],
    [
      'ended trial, from now',
      terms({ status: 'TRIALING', trialEndsAt: PAST }),
      { status: 'TRIALING', trialEndsAt: after(NOW) },
    ],
    [
      'expired trial',
      terms({ status: 'EXPIRED', trialEndsAt: PAST }),
      { status: 'TRIALING', trialEndsAt: after(NOW) },
    ],
    [
      'paid term',
      terms({ currentPeriodEnd: FUTURE }),
      { status: 'ACTIVE', currentPeriodEnd: after(FUTURE) },
    ],
    [
      'expired paid term',
      terms({ status: 'EXPIRED', currentPeriodEnd: PAST }),
      { status: 'ACTIVE', currentPeriodEnd: after(NOW) },
    ],
    ['complimentary', terms({ status: 'COMPLIMENTARY' }), null],
    ['active without an end date', terms({}), null],
  ])('%s', (_name, current, expected) => {
    expect(extend(current, 7, NOW)).toEqual(expected);
  });
});
