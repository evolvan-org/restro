import { ALL_FEATURES, Feature, resolveFeatures, subscriptionState } from '@rms/entitlements';

const NOW = new Date('2026-12-21T06:00:00Z');
const PAST = new Date('2026-12-20T06:00:00Z');
const FUTURE = new Date('2026-12-22T06:00:00Z');

describe('resolveFeatures', () => {
  it('gives an all-access package the whole catalog, whatever keys are stored', () => {
    expect(resolveFeatures({ isAllAccess: true, keys: [] })).toEqual([...ALL_FEATURES]);
  });

  it('keeps only catalog keys, deduplicated, for other packages', () => {
    expect(
      resolveFeatures({
        isAllAccess: false,
        keys: [Feature.INVENTORY, 'retired-module', Feature.INVENTORY, Feature.WASTE],
      }),
    ).toEqual([Feature.INVENTORY, Feature.WASTE]);
  });
});

describe('subscriptionState', () => {
  const base = { trialEndsAt: null, currentPeriodEnd: null, graceUntil: null };

  it.each([
    ['trial still running', { status: 'TRIALING', trialEndsAt: FUTURE }, 'TRIAL'],
    ['trial ended', { status: 'TRIALING', trialEndsAt: PAST }, 'LAPSED'],
    [
      'trial waiting for its first charge',
      { status: 'TRIALING', trialEndsAt: PAST, graceUntil: FUTURE },
      'TRIAL',
    ],
    ['trial with no end date', { status: 'TRIALING' }, 'LAPSED'],
    ['paid term running', { status: 'ACTIVE', currentPeriodEnd: FUTURE }, 'ACTIVE'],
    ['paid term ended', { status: 'ACTIVE', currentPeriodEnd: PAST }, 'LAPSED'],
    [
      'renewal charge late, in grace',
      { status: 'ACTIVE', currentPeriodEnd: PAST, graceUntil: FUTURE },
      'ACTIVE',
    ],
    ['grace over', { status: 'ACTIVE', currentPeriodEnd: PAST, graceUntil: PAST }, 'LAPSED'],
    ['complimentary never lapses', { status: 'COMPLIMENTARY', currentPeriodEnd: PAST }, 'ACTIVE'],
    ['expired', { status: 'EXPIRED', currentPeriodEnd: FUTURE }, 'LAPSED'],
    ['canceled', { status: 'CANCELED' }, 'LAPSED'],
  ] as const)('%s', (_name, sub, expected) => {
    expect(subscriptionState({ ...base, ...sub }, NOW)).toBe(expected);
  });
});
