import { Prisma } from '@rms/db';

import {
  computeVariance,
  splitSales,
  totalLoss,
  type VarianceInput,
  type VarianceSale,
  varianceStatus,
} from './variance';

const D = (value: string | number) => new Prisma.Decimal(value);

function sale(overrides: Partial<VarianceSale> = {}): VarianceSale {
  return {
    kotItemId: 'k1',
    menuItemId: 'paneer-tikka',
    dishName: 'Paneer tikka',
    variantName: null,
    kotQuantity: 1,
    quantity: D(200),
    voids: [],
    ...overrides,
  };
}

function input(overrides: Partial<VarianceInput> = {}): VarianceInput {
  return {
    closing: D(7000),
    countedAt: new Date('2026-12-02T04:00:00Z'),
    previous: {
      lineId: 'prev',
      countedQuantity: D(6000),
      countedAt: new Date('2026-11-01T04:00:00Z'),
    },
    received: D(26000),
    waste: D(400),
    sales: [sale({ kotQuantity: 107, quantity: D(21400) })],
    unitCost: D('0.32'),
    tolerancePct: D(3),
    criticalPct: D(10),
    criticalMinAmount: D(500),
    ...overrides,
  };
}

describe('computeVariance', () => {
  it('works the paneer example: 3.2 kg short is critical', () => {
    const result = computeVariance(input());
    expect(result.actual?.toFixed()).toBe('24600');
    expect(result.theoretical.toFixed()).toBe('21400');
    expect(result.variance?.toFixed()).toBe('3200');
    expect(result.variancePct?.toFixed()).toBe('14.95');
    expect(result.lossAmount?.toFixed()).toBe('1024');
    expect(result.status).toBe('CRITICAL');
    expect(result.windowStart).toEqual(new Date('2026-11-01T04:00:00Z'));
    expect(result.previousLineId).toBe('prev');
    expect(result.dishBreakdown).toEqual([
      {
        menuItemId: 'paneer-tikka',
        name: 'Paneer tikka',
        variantName: null,
        portions: 107,
        quantity: '21400',
      },
    ]);
  });

  it('has no window on a first count', () => {
    const result = computeVariance(input({ previous: null }));
    expect(result).toMatchObject({
      status: 'FIRST_COUNT',
      opening: null,
      actual: null,
      variance: null,
      windowStart: null,
      dishBreakdown: [],
    });
    expect(result.closing.toFixed()).toBe('7000');
  });
});

describe('splitSales', () => {
  it('leaves units voided before cooking out of the per-unit usage', () => {
    // 3 ordered, 1 voided while pending: the 400 g deducted were for 2 dishes.
    const split = splitSales([
      sale({
        kotQuantity: 3,
        quantity: D(400),
        voids: [
          {
            quantity: 1,
            kotStatusAtVoid: 'PENDING',
            resolutionStatus: 'NOT_REQUIRED',
            chargedToGuest: false,
          },
        ],
      }),
    ]);
    expect(split.theoretical.toFixed()).toBe('400');
    expect(split.dishes[0]?.portions).toBe(2);
  });

  it('takes voids after cooking out of theoretical, by outcome', () => {
    const split = splitSales([
      sale({
        kotQuantity: 4,
        quantity: D(800),
        voids: [
          {
            quantity: 1,
            kotStatusAtVoid: 'PREPARING',
            resolutionStatus: 'PENDING_RESOLUTION',
            chargedToGuest: false,
          },
          {
            quantity: 1,
            kotStatusAtVoid: 'READY',
            resolutionStatus: 'SERVED_ELSEWHERE',
            chargedToGuest: false,
          },
          {
            quantity: 1,
            kotStatusAtVoid: 'COMPLETED',
            resolutionStatus: 'LOGGED_AS_WASTE',
            chargedToGuest: false,
          },
        ],
      }),
    ]);
    expect(split.theoretical.toFixed()).toBe('200');
    expect(
      Object.fromEntries(Object.entries(split.outcomes).map(([k, v]) => [k, v.toFixed()])),
    ).toEqual({ unresolved: '200', servedElsewhere: '200', loggedAsWaste: '200', returned: '0' });
  });

  it('counts a void given to the guest as served usage (REST-151)', () => {
    const split = splitSales([
      sale({
        kotQuantity: 2,
        quantity: D(400),
        voids: [
          {
            quantity: 1,
            kotStatusAtVoid: 'READY',
            resolutionStatus: 'GIVEN_TO_GUEST',
            chargedToGuest: false,
          },
        ],
      }),
    ]);
    expect(split.theoretical.toFixed()).toBe('400');
    expect(split.dishes[0]?.portions).toBe(2);
    expect(Object.values(split.outcomes).every((value) => value.isZero())).toBe(true);
  });

  it('counts a charged void as served usage unless its stock was put back or wasted', () => {
    const split = splitSales([
      sale({
        kotQuantity: 3,
        quantity: D(600),
        voids: [
          {
            quantity: 1,
            kotStatusAtVoid: 'COMPLETED',
            resolutionStatus: 'PENDING_RESOLUTION',
            chargedToGuest: true,
          },
          {
            quantity: 1,
            kotStatusAtVoid: 'READY',
            resolutionStatus: 'LOGGED_AS_WASTE',
            chargedToGuest: true,
          },
        ],
      }),
    ]);
    expect(split.theoretical.toFixed()).toBe('400');
    expect(split.outcomes.unresolved.toFixed()).toBe('0');
    expect(split.outcomes.loggedAsWaste.toFixed()).toBe('200');
  });

  it('counts a linked "served elsewhere" as returned, since its stock came back (REST-151)', () => {
    const split = splitSales([
      sale({
        kotQuantity: 2,
        quantity: D(400),
        voids: [
          {
            quantity: 1,
            kotStatusAtVoid: 'READY',
            resolutionStatus: 'SERVED_ELSEWHERE',
            chargedToGuest: true,
            servedToKotItemId: 'ki-t9',
          },
        ],
      }),
    ]);
    expect(split.theoretical.toFixed()).toBe('200');
    expect(split.outcomes.returned.toFixed()).toBe('200');
    expect(split.outcomes.servedElsewhere.toFixed()).toBe('0');
  });

  it('counts the unresolved and served-elsewhere share as voided cooked', () => {
    const result = computeVariance(
      input({
        sales: [
          sale({
            kotQuantity: 2,
            quantity: D(400),
            voids: [
              {
                quantity: 1,
                kotStatusAtVoid: 'READY',
                resolutionStatus: 'PENDING_RESOLUTION',
                chargedToGuest: false,
              },
            ],
          }),
        ],
      }),
    );
    expect(result.voidedCooked.toFixed()).toBe('200');
    expect(result.voidOutcomes.unresolved).toBe('200');
  });

  it('groups dishes by item and variant, largest first', () => {
    const split = splitSales([
      sale({ kotItemId: 'a', variantName: 'Half', quantity: D(100) }),
      sale({ kotItemId: 'b', menuItemId: 'kadai', dishName: 'Kadai paneer', quantity: D(300) }),
      sale({ kotItemId: 'c', variantName: 'Half', quantity: D(100) }),
    ]);
    expect(split.dishes.map((d) => [d.name, d.variantName, d.portions, d.quantity])).toEqual([
      ['Kadai paneer', null, 1, '300'],
      ['Paneer tikka', 'Half', 2, '200'],
    ]);
  });
});

describe('varianceStatus', () => {
  const base = {
    tolerancePct: D(3),
    criticalPct: D(10),
    criticalMinAmount: D(500),
  };

  it('is OK within tolerance and CHECK for a surplus beyond it', () => {
    expect(varianceStatus({ ...base, variance: D(20), variancePct: D(2), lossAmount: D(6) })).toBe(
      'OK',
    );
    expect(
      varianceStatus({ ...base, variance: D(-500), variancePct: D(-8), lossAmount: D(-160) }),
    ).toBe('CHECK');
  });

  it('needs a cost before judging a shortage', () => {
    expect(
      varianceStatus({ ...base, variance: D(500), variancePct: D(20), lossAmount: null }),
    ).toBe('NEEDS_COST');
  });

  it('is WATCH until both the percentage and the amount floor are reached', () => {
    expect(
      varianceStatus({ ...base, variance: D(500), variancePct: D(20), lossAmount: D(160) }),
    ).toBe('WATCH');
    expect(
      varianceStatus({ ...base, variance: D(2000), variancePct: D(6), lossAmount: D(640) }),
    ).toBe('WATCH');
  });

  it('treats a shortage with nothing sold as beyond every percentage', () => {
    expect(
      varianceStatus({ ...base, variance: D(2000), variancePct: null, lossAmount: D(640) }),
    ).toBe('CRITICAL');
  });
});

it('totals only costed shortages', () => {
  expect(
    totalLoss([{ lossAmount: D(1024) }, { lossAmount: D(-160) }, { lossAmount: null }]).toFixed(),
  ).toBe('1024');
});
