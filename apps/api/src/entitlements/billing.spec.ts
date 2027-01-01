import {
  addTerm,
  isPendingChangePaid,
  prorateUpgrade,
  quote,
  type QuotePackage,
  type QuoteSubscription,
  withGst,
} from '@rms/entitlements';

const NOW = new Date('2026-12-17T10:00:00Z');
const START = new Date('2026-12-08T00:00:00Z');
const END = new Date('2027-01-08T00:00:00Z');
const PAST = new Date('2026-12-11T00:00:00Z');

const pkg = (id: string, sortOrder: number, monthly: number): QuotePackage => ({
  id,
  sortOrder,
  monthlyPricePaise: monthly,
  annualPricePaise: monthly * 10,
});
const SILVER = pkg('silver', 1, 79_900);
const GOLD = pkg('gold', 2, 149_900);
const PLATINUM = pkg('platinum', 3, 249_900);
const DIAMOND = pkg('diamond', 4, 399_900);

function gold(overrides: Partial<QuoteSubscription> = {}): QuoteSubscription {
  return {
    status: 'ACTIVE',
    package: GOLD,
    interval: 'MONTHLY',
    pricePaise: 149_900,
    trialEndsAt: null,
    currentPeriodStart: START,
    currentPeriodEnd: END,
    graceUntil: null,
    pendingPackageId: null,
    pendingChangeAt: null,
    ...overrides,
  };
}
const ask = (
  subscription: QuoteSubscription,
  target: QuotePackage,
  interval: 'MONTHLY' | 'ANNUAL' = 'MONTHLY',
) => quote({ subscription, target, interval, now: NOW });

describe('addTerm', () => {
  it.each([
    ['2027-01-31T10:00:00Z', 'MONTHLY', '2027-02-28T10:00:00.000Z'],
    ['2026-12-22T10:00:00Z', 'MONTHLY', '2027-01-22T10:00:00.000Z'],
    ['2028-02-29T10:00:00Z', 'ANNUAL', '2029-02-28T10:00:00.000Z'],
  ] as const)('%s + %s', (from, interval, expected) => {
    expect(addTerm(new Date(from), interval).toISOString()).toBe(expected);
  });
});

describe('withGst', () => {
  it.each([
    [149_900, 26_982],
    [25, 5], // 4.5 rounds up
    [24, 4], // 4.32 rounds down
    [0, 0],
  ])('%d paise has %d GST', (amountPaise, gstPaise) => {
    expect(withGst(amountPaise)).toEqual({
      amountPaise,
      gstPaise,
      totalPaise: amountPaise + gstPaise,
    });
  });
});

describe('prorateUpgrade', () => {
  const term = {
    oldPricePaise: 100_000,
    newPricePaise: 300_000,
    periodStart: new Date('2026-11-01T00:00:00Z'),
    periodEnd: new Date('2026-12-01T00:00:00Z'),
  };

  it.each([
    ['100%', '2026-11-01T00:00:00Z', 200_000, 100_000],
    ['50%', '2026-11-16T00:00:00Z', 100_000, 50_000],
    ['0%', '2026-12-01T00:00:00Z', 0, 0],
    ['after the end', '2026-12-09T00:00:00Z', 0, 0],
  ])('%s remaining', (_name, now, chargePaise, creditPaise) => {
    expect(prorateUpgrade({ ...term, now: new Date(now) })).toMatchObject({
      chargePaise,
      creditPaise,
    });
  });

  it('is never negative', () => {
    expect(
      prorateUpgrade({ ...term, newPricePaise: 50_000, now: term.periodStart }).chargePaise,
    ).toBe(0);
  });
});

describe('quote', () => {
  it('prorates an upgrade as in the design: 22 of 31 days', () => {
    expect(ask(gold(), PLATINUM)).toEqual({
      ok: true,
      quote: {
        kind: 'UPGRADE',
        interval: 'MONTHLY',
        pricePaise: 249_900,
        amountPaise: 70_968,
        gstPaise: 12_774,
        totalPaise: 83_742,
        creditPaise: 106_381,
        proration: { remainingDays: 22, termDays: 31 },
        periodStart: START,
        periodEnd: END,
      },
    });
  });

  it('keeps the current interval on an upgrade', () => {
    expect(ask(gold(), PLATINUM, 'ANNUAL')).toMatchObject({
      quote: { kind: 'UPGRADE', interval: 'MONTHLY', pricePaise: 249_900 },
    });
  });

  it('charges an upgrade for every paid-up day after an early renewal', () => {
    const renewed = gold({
      currentPeriodStart: END,
      currentPeriodEnd: new Date('2027-02-08T00:00:00Z'),
    });
    expect(ask(renewed, PLATINUM)).toMatchObject({
      quote: { amountPaise: 170_968, proration: { remainingDays: 53, termDays: 31 } },
    });
  });

  it('renews from the current end at the locked price', () => {
    expect(ask(gold({ pricePaise: 99_900 }), GOLD)).toMatchObject({
      quote: {
        kind: 'RENEWAL',
        amountPaise: 99_900,
        periodStart: END,
        periodEnd: new Date('2027-02-08T00:00:00Z'),
      },
    });
  });

  it("renews at today's price when the interval changes", () => {
    expect(ask(gold({ pricePaise: 99_900 }), GOLD, 'ANNUAL')).toMatchObject({
      quote: { kind: 'RENEWAL', interval: 'ANNUAL', amountPaise: 1_499_000 },
    });
  });

  it('starts a purchase during the trial when the free days end', () => {
    const trial = gold({
      status: 'TRIALING',
      package: DIAMOND,
      pricePaise: null,
      currentPeriodEnd: null,
      trialEndsAt: END,
    });
    expect(ask(trial, SILVER)).toMatchObject({
      quote: { kind: 'NEW', amountPaise: SILVER.monthlyPricePaise, periodStart: END },
    });
  });

  it('starts a lapsed renewal now, still at the locked price', () => {
    expect(ask(gold({ currentPeriodEnd: PAST, pricePaise: 99_900 }), GOLD)).toMatchObject({
      quote: { kind: 'RENEWAL', amountPaise: 99_900, periodStart: NOW },
    });
  });

  it.each([
    [
      'an ended trial',
      gold({ status: 'TRIALING', package: DIAMOND, pricePaise: null, trialEndsAt: PAST }),
      SILVER,
    ],
    [
      'keeping the trial package',
      gold({ status: 'TRIALING', package: DIAMOND, pricePaise: null, trialEndsAt: PAST }),
      DIAMOND,
    ],
    ['a lapsed plan, smaller package', gold({ currentPeriodEnd: PAST }), SILVER],
    ['a lapsed plan, larger package', gold({ currentPeriodEnd: PAST }), DIAMOND],
    [
      'a complimentary plan, larger package',
      gold({ status: 'COMPLIMENTARY', currentPeriodEnd: null, pricePaise: null }),
      DIAMOND,
    ],
  ])('is a new full-price term from now: %s', (_name, subscription, target) => {
    expect(ask(subscription, target)).toMatchObject({
      quote: {
        kind: 'NEW',
        amountPaise: target.monthlyPricePaise,
        periodStart: NOW,
        periodEnd: new Date('2027-01-17T10:00:00Z'),
      },
    });
  });

  it('sells a scheduled smaller package as the next term, at its current price', () => {
    const scheduled = gold({ pendingPackageId: 'silver', pendingChangeAt: END });
    expect(ask(scheduled, SILVER)).toMatchObject({
      quote: { kind: 'RENEWAL', amountPaise: 79_900, periodStart: END },
    });
  });

  it('sells any monthly plan from the end of what is paid for', () => {
    expect(ask(gold(), SILVER)).toMatchObject({ quote: { kind: 'RENEWAL', periodStart: END } });
    const nextEnd = addTerm(END, 'MONTHLY');
    const renewed = gold({ currentPeriodStart: END, currentPeriodEnd: nextEnd });
    expect(ask(renewed, GOLD)).toMatchObject({ quote: { periodStart: nextEnd } });
  });

  it('lets a plan in grace be bought again from today', () => {
    const late = gold({ currentPeriodEnd: PAST, graceUntil: END });
    expect(ask(late, GOLD)).toMatchObject({ quote: { kind: 'RENEWAL', periodStart: NOW } });
  });

  it.each<[string, QuoteSubscription, QuotePackage, 'MONTHLY' | 'ANNUAL']>([
    ['DOWNGRADE', gold({ interval: 'ANNUAL' }), SILVER, 'ANNUAL'],
    [
      'ALREADY_RENEWED',
      gold({ currentPeriodStart: END, currentPeriodEnd: addTerm(END, 'MONTHLY') }),
      GOLD,
      'ANNUAL',
    ],
    [
      'CHANGE_PAID',
      gold({
        pendingPackageId: 'silver',
        pendingChangeAt: END,
        currentPeriodEnd: addTerm(END, 'MONTHLY'),
      }),
      PLATINUM,
      'MONTHLY',
    ],
    [
      'ALREADY_INCLUDED',
      gold({ status: 'COMPLIMENTARY', currentPeriodEnd: null }),
      GOLD,
      'MONTHLY',
    ],
    ['NOTHING_TO_PAY', gold({ pricePaise: 300_000 }), PLATINUM, 'MONTHLY'],
  ])('refuses: %s', (reason, subscription, target, interval) => {
    expect(ask(subscription, target, interval)).toEqual({ ok: false, reason });
  });
});

describe('isPendingChangePaid', () => {
  it('is true only when the paid-up period runs past the change', () => {
    const pending = { pendingPackageId: 'silver', pendingChangeAt: END };
    expect(isPendingChangePaid({ ...pending, currentPeriodEnd: END })).toBe(false);
    expect(isPendingChangePaid({ ...pending, currentPeriodEnd: addTerm(END, 'MONTHLY') })).toBe(
      true,
    );
  });
});
