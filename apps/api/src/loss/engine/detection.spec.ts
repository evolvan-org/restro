import { Prisma } from '@rms/db';

import {
  type CaseEvidence,
  confidenceOf,
  type EvidenceBill,
  type EvidenceVoid,
  isSuspicious,
  receiptMatch,
  runDetection,
  shiftOf,
} from './detection';

const D = (value: string | number) => new Prisma.Decimal(value);
const KOLKATA = 'Asia/Kolkata';
const PERIODS = [
  { name: 'Lunch', startMinute: 660, endMinute: 960 },
  { name: 'Evening', startMinute: 1080, endMinute: 0 },
];
const ravi = { id: 'u-ravi', name: 'Ravi' };
const meera = { id: 'u-meera', name: 'Meera' };

/** 20:30 IST on a given UTC date (15:00Z). */
const evening = (date: string) => new Date(`${date}T15:00:00Z`);

function voidOf(n: number, overrides: Partial<EvidenceVoid> = {}): EvidenceVoid {
  return {
    id: `v${n}`,
    kotId: `k${n}`,
    kotNumber: `K-22${n}`,
    orderId: `o${n}`,
    dishName: 'Paneer tikka',
    quantity: 2,
    usage: D(380),
    value: D(640),
    // Tuesdays and Fridays in Nov 2026: 3, 6, 10, 13, 17, 20.
    voidedAt: evening(
      ['2026-11-03', '2026-11-06', '2026-11-10', '2026-11-13', '2026-11-17', '2026-11-20'][n - 1] ??
        '2026-11-24',
    ),
    cookingStartedAt: new Date(evening('2026-11-03').getTime() - 12 * 60_000),
    reasonName: 'Guest changed mind',
    innocent: false,
    voidedBy: meera,
    captain: ravi,
    resolution: 'PENDING_RESOLUTION',
    resolvedBy: null,
    wasteEntryId: null,
    chargedToGuest: false,
    ...overrides,
  };
}

function bill(n: number, overrides: Partial<EvidenceBill> = {}): EvidenceBill {
  return {
    billId: `b${n}`,
    billNumber: `B-118${n}`,
    orderId: `o${n}`,
    status: 'PAID',
    subtotal: D(1200),
    totalAmount: D(1260),
    guestCount: 2,
    paymentMethods: ['CASH'],
    cooked: true,
    discounts: [],
    ...overrides,
  };
}

function evidence(overrides: Partial<CaseEvidence> = {}): CaseEvidence {
  return {
    ingredient: { id: 'paneer', name: 'Paneer', baseUnit: 'G', unitCost: D('0.32') },
    window: { start: new Date('2026-11-01T04:00:00Z'), end: new Date('2026-12-01T04:00:00Z') },
    timeZone: KOLKATA,
    servicePeriods: PERIODS,
    variance: {
      id: 'var1',
      variance: D(3200),
      variancePct: D('14.95'),
      lossAmount: D(1024),
      opening: D(6000),
      received: D(26000),
      waste: D(400),
      closing: D(7000),
      actual: D(24600),
      theoretical: D(21400),
      voidedCooked: D(2280),
      voidOutcomes: { unresolved: '2280', servedElsewhere: '0', loggedAsWaste: '0', returned: '0' },
      dishBreakdown: [],
    },
    counts: {
      previous: { type: 'count', id: 'l0', label: 'CS-0030' },
      current: { type: 'count', id: 'l1', label: 'CS-0031' },
    },
    sales: [],
    voids: [1, 2, 3, 4, 5, 6].map((n) => voidOf(n)),
    receipts: [
      {
        receiptId: 'r1',
        label: 'GRN-12',
        lineId: 'rl1',
        quantity: D(26000),
        receivedAt: new Date('2026-11-05T04:00:00Z'),
        purchaseOrderLine: { quantity: D(26), quantityReceived: D(26) },
      },
    ],
    wasteRecords: [],
    windowVoids: [1, 2, 3, 4, 5, 6].map(() => ({ voidedById: meera.id, captainId: ravi.id })),
    baselineVoids: [{ voidedById: meera.id, captainId: ravi.id }],
    bills: [1, 2, 3, 4, 5, 6].map((n) => bill(n)),
    recounted: false,
    ...overrides,
  };
}

const step = (findings: ReturnType<typeof runDetection>, type: string) =>
  findings.steps.find((s) => s.type === type)?.numbers ?? {};

describe('runDetection', () => {
  it('finds the paneer pattern: 71 % of the gap in evening voids on one captain', () => {
    const findings = runDetection(evidence());
    expect(step(findings, 'voidShareOfGap')).toMatchObject({
      suspiciousVoids: 6,
      suspiciousUsage: '2280',
      sharePct: 71.3,
    });
    expect(step(findings, 'shiftConcentration')).toMatchObject({
      topSlots: [
        { weekday: 'Tue', period: 'Evening', usage: '1140', sharePct: 50 },
        { weekday: 'Fri', period: 'Evening', usage: '1140', sharePct: 50 },
      ],
      topSlotsSharePct: 100,
    });
    const staff = step(findings, 'staffConcentration') as {
      staff: { person: { name: string }; sharePct: number; asCaptain: { voids: number } }[];
    };
    expect(staff.staff.map((row) => [row.person.name, row.sharePct])).toEqual([
      ['Meera', 100],
      ['Ravi', 100],
    ]);
    expect(staff.staff.find((row) => row.person.name === 'Ravi')?.asCaptain.voids).toBe(6);
    expect(step(findings, 'billPatterns')).toMatchObject({ flaggedBills: 6, cashSharePct: 100 });
    expect(step(findings, 'supplierMatch')).toMatchObject({ matched: 1, ruledOut: true });
    expect(step(findings, 'ruledOut')).toMatchObject({
      supplier: 'RULED_OUT',
      waste: 'LOGGED',
      otherShifts: 'NORMAL',
      countError: 'NOT_YET_CHECKED',
    });
    expect(findings.confidence).toBe('HIGH');
    expect(findings.people.map((p) => p.name).sort()).toEqual(['Meera', 'Ravi']);
    // 2280 g × ₹0.32 over a 30-day window.
    expect(findings.estimates).toEqual({ monthlyFoodCost: '729.60', monthlyUnbilled: '3840.00' });
    expect(findings.steps.map((s) => s.id)).toEqual(
      Array.from({ length: 12 }, (_, i) => `F${i + 1}`),
    );
  });

  it('does not count innocent reasons or voids logged as waste or put back', () => {
    const findings = runDetection(
      evidence({
        voids: [
          voidOf(1, { innocent: true }),
          voidOf(2, { resolution: 'LOGGED_AS_WASTE', wasteEntryId: 'w2' }),
          voidOf(3, { resolution: 'RETURNED_TO_STOCK' }),
          voidOf(4, { resolution: 'SERVED_ELSEWHERE' }),
        ],
      }),
    );
    expect(step(findings, 'voidShareOfGap')).toMatchObject({ suspiciousVoids: 1, sharePct: 11.9 });
    expect(findings.confidence).toBe('LOW');
    const resolutionRecords = findings.steps.find((s) => s.type === 'resolutions')?.records ?? [];
    expect(resolutionRecords).toContainEqual({
      type: 'waste',
      id: 'w2',
      label: 'Waste · KOT K-222',
    });
  });

  it('flags cooked orders whose bill was never paid', () => {
    const findings = runDetection(
      evidence({ bills: [bill(1), bill(7, { orderId: 'o7', status: 'CANCELLED' })] }),
    );
    expect(step(findings, 'billPatterns')).toMatchObject({
      cookedNotPaid: [{ bill: 'Bill B-1187', status: 'CANCELLED' }],
    });
  });

  it('scales estimates to 30 days', () => {
    const findings = runDetection(
      evidence({
        window: { start: new Date('2026-11-16T04:00:00Z'), end: new Date('2026-12-01T04:00:00Z') },
      }),
    );
    expect(findings.window.days).toBe(15);
    expect(findings.estimates.monthlyFoodCost).toBe('1459.20');
  });
});

describe('isSuspicious', () => {
  it('flags unresolved and served-elsewhere voids nobody paid for', () => {
    expect(isSuspicious(voidOf(1))).toBe(true);
    expect(isSuspicious(voidOf(1, { resolution: 'SERVED_ELSEWHERE' }))).toBe(true);
  });

  it('excludes voids the guest still paid for, whatever their resolution (REST-151)', () => {
    expect(isSuspicious(voidOf(1, { chargedToGuest: true }))).toBe(false);
    expect(isSuspicious(voidOf(1, { chargedToGuest: true, resolution: 'SERVED_ELSEWHERE' }))).toBe(
      false,
    );
  });

  it('trusts "served elsewhere" linked to the other table\'s ticket (REST-151)', () => {
    expect(
      isSuspicious(voidOf(1, { resolution: 'SERVED_ELSEWHERE', servedToKotItemId: 'ki-t9' })),
    ).toBe(false);
  });

  it('treats "given to guest" as accounted for, like waste', () => {
    expect(isSuspicious(voidOf(1, { resolution: 'GIVEN_TO_GUEST', chargedToGuest: true }))).toBe(
      false,
    );
    expect(isSuspicious(voidOf(1, { resolution: 'LOGGED_AS_WASTE' }))).toBe(false);
  });
});

describe('helpers', () => {
  it('matches receipts against their purchase order line', () => {
    const receipt = (quantity: number | null) => ({
      receiptId: 'r',
      label: 'GRN-1',
      lineId: 'l',
      quantity: D(1),
      receivedAt: new Date(),
      purchaseOrderLine:
        quantity === null ? null : { quantity: D(10), quantityReceived: D(quantity) },
    });
    expect(receiptMatch(receipt(10))).toBe('MATCHED');
    expect(receiptMatch(receipt(8))).toBe('SHORT');
    expect(receiptMatch(receipt(12))).toBe('OVER');
    expect(receiptMatch(receipt(null))).toBe('NO_PO');
  });

  it('places a moment in the local day and service period, across midnight', () => {
    expect(shiftOf(new Date('2026-11-03T15:00:00Z'), KOLKATA, PERIODS)).toEqual({
      day: '2026-11-03',
      weekday: 'Tue',
      period: 'Evening',
    });
    expect(shiftOf(new Date('2026-11-03T07:00:00Z'), KOLKATA, PERIODS).period).toBe('Lunch');
    expect(shiftOf(new Date('2026-11-03T03:00:00Z'), KOLKATA, PERIODS).period).toBe('Other');
  });

  it('rates confidence from void share and one person', () => {
    expect(confidenceOf(71, 100)).toBe('HIGH');
    expect(confidenceOf(71, 60)).toBe('MEDIUM');
    expect(confidenceOf(20, 100)).toBe('LOW');
  });
});
