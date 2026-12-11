import { Prisma } from '@rms/db';

import { lossNarrativePrompt } from '../../ai/prompts/prompts';
import { FakeProvider } from '../../ai/provider/fake.provider';
import {
  type CaseEvidence,
  type CaseFindings,
  type EvidenceBill,
  type EvidenceVoid,
  runDetection,
} from './detection';
import { validateCountSummary, validateNarrative } from './narrative-validator';

const D = (value: string | number) => new Prisma.Decimal(value);
const KOLKATA = 'Asia/Kolkata';
const PERIODS = [
  { name: 'Lunch', startMinute: 660, endMinute: 960 },
  { name: 'Evening', startMinute: 1080, endMinute: 0 },
];
const ravi = { id: 'u-ravi', name: 'Ravi' };
const meera = { id: 'u-meera', name: 'Meera' };
const evening = (date: string) => new Date(`${date}T15:00:00Z`);

function voidOf(n: number): EvidenceVoid {
  return {
    id: `v${n}`,
    kotId: `k${n}`,
    kotNumber: `K-22${n}`,
    orderId: `o${n}`,
    dishName: 'Paneer tikka',
    quantity: 2,
    usage: D(380),
    value: D(640),
    voidedAt: evening(
      ['2026-11-03', '2026-11-06', '2026-11-10', '2026-11-13', '2026-11-17', '2026-11-20'][n - 1]!,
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
  };
}

function billOf(n: number): EvidenceBill {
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
  };
}

function sampleFindings(): CaseFindings {
  const evidence: CaseEvidence = {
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
      dishBreakdown: [
        {
          menuItemId: 'm1',
          name: 'Paneer tikka',
          variantName: null,
          portions: 107,
          quantity: '21400',
        },
      ],
    },
    counts: {
      previous: { type: 'count', id: 'l0', label: 'CS-0030' },
      current: { type: 'count', id: 'l1', label: 'CS-0031' },
    },
    sales: [],
    voids: [1, 2, 3, 4, 5, 6].map(voidOf),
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
    bills: [1, 2, 3, 4, 5, 6].map(billOf),
    recounted: false,
  };
  return runDetection(evidence);
}

describe('validateNarrative', () => {
  const findings = sampleFindings();

  it('accepts the FakeProvider narrative generated from findings', async () => {
    const provider = new FakeProvider('ok', 0);
    const { text } = await provider.generate({
      task: 'loss-narrative',
      model: 'fake',
      system: '',
      prompt: lossNarrativePrompt(findings),
      responseSchema: {},
    });
    const result = validateNarrative(JSON.parse(text), findings);
    expect(result).toEqual({ ok: true, narrative: JSON.parse(text) });
  });

  it('accepts kg/g conversions, rounded %, ₹ amounts, number words and record labels from findings', () => {
    const result = validateNarrative(
      {
        headline:
          'Paneer is 3.2 kg short (₹1,024); six voids after cooking equal 2.28 kg (71%) linked to Ravi.',
        steps: [
          {
            findingId: 'F1',
            sentence: 'CS-0030 to CS-0031 shows 400 g waste and 24.6 kg actual usage.',
          },
          {
            findingId: 'F4',
            sentence: 'KOT K-221 was voided 12 minutes after cooking started by Meera.',
          },
        ],
        innocentExplanations: ['Portioning drift may explain 920 g over the window.'],
      },
      findings,
    );
    expect(result.ok).toBe(true);
  });

  it('rejects unknown findingId', () => {
    const result = validateNarrative(
      {
        headline: 'Paneer is 3.2 kg short, for your review.',
        steps: [{ findingId: 'F99', sentence: 'Six voids were recorded.' }],
        innocentExplanations: [],
      },
      findings,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reasons.join(' ')).toContain('F99');
  });

  it('rejects invented digits, %, ₹, kg/g, number words and clock times', () => {
    const badInputs = [
      'Paneer is 3.2 kg short across 42 orders.',
      'Voids explain 85% of the shortage.',
      'Estimated loss is ₹9,500.',
      'Shortage is 4.5 kg.',
      'Waste was 350 g.',
      'Eight voids happened on Tuesday.',
      'Voids occurred at 20:30.',
      'Voids occurred at 8:30 pm.',
      'Spike seen on 2026-10-15.',
    ];
    for (const sentence of badInputs) {
      const result = validateNarrative(
        {
          headline: sentence,
          steps: [{ findingId: 'F1', sentence: 'Gap is 3.2 kg.' }],
          innocentExplanations: [],
        },
        findings,
      );
      expect(result.ok).toBe(false);
    }
  });

  it('rejects unknown record labels and unknown staff names', () => {
    const badLabels = ['KOT K-999 was voided.', 'Bill B-9999 was paid.', 'Receipt GRN-99 matched.'];
    for (const sentence of badLabels) {
      const result = validateNarrative(
        {
          headline: 'Paneer is 3.2 kg short, for your review.',
          steps: [{ findingId: 'F4', sentence }],
          innocentExplanations: [],
        },
        findings,
      );
      expect(result.ok).toBe(false);
    }

    const midSentenceName = validateNarrative(
      {
        headline: 'Pattern linked to Suresh on Tue Evening, for your review.',
        steps: [{ findingId: 'F7', sentence: 'Ravi had 6 voids.' }],
        innocentExplanations: [],
      },
      findings,
    );
    expect(midSentenceName.ok).toBe(false);

    const startSentenceName = validateNarrative(
      {
        headline: 'Arjun handled 6 voids on Tue Evening.',
        steps: [{ findingId: 'F7', sentence: 'Meera had 6 voids.' }],
        innocentExplanations: [],
      },
      findings,
    );
    expect(startSentenceName.ok).toBe(false);
  });

  it('accepts ordinary capitalised words that open a sentence or explanation', () => {
    const result = validateNarrative(
      {
        headline: 'Shortages of paneer are linked to cooked voids, for your review.',
        steps: [{ findingId: 'F4', sentence: 'Unrecorded waste may explain part of the gap.' }],
        innocentExplanations: [
          'Operational delays during busy service.',
          'Extended prep times leading to remakes.',
          'Initial counting or unit entry mistakes.',
          'Portioning drift on busy evenings.',
          'Deliveries recorded late.',
        ],
      },
      findings,
    );
    expect(result).toEqual(expect.objectContaining({ ok: true }));
  });

  it('still rejects names that open a sentence, whatever their ending', () => {
    for (const name of ['Kunal', 'Prashant', 'Javed', 'Ramesh', 'Mohammed', 'Arjun']) {
      const result = validateNarrative(
        {
          headline: 'Paneer is short, for your review.',
          steps: [{ findingId: 'F7', sentence: `${name} pressed the voids.` }],
          innocentExplanations: [],
        },
        findings,
      );
      expect(result.ok).toBe(false);
    }
  });

  it('rejects malformed narrative payloads', () => {
    expect(
      validateNarrative({ headline: '', steps: [], innocentExplanations: [] }, findings).ok,
    ).toBe(false);
    expect(validateNarrative('not an object', findings).ok).toBe(false);
  });

  describe('validateCountSummary', () => {
    function secondFindings(): CaseFindings {
      return {
        ...findings,
        ingredient: { id: 'cream', name: 'Cream', baseUnit: 'ML' },
        gap: { quantity: '1500', pct: '12', amount: '300' },
        people: [],
        steps: [
          {
            id: 'F1',
            step: 1,
            type: 'gap',
            numbers: {
              actual: '5500',
              theoretical: '4000',
              gap: '1500',
              gapPct: '12',
              amount: '300',
            },
            records: [],
          },
        ],
      };
    }

    it('accepts a combined summary citing numbers, units, and staff from multiple cases', () => {
      const result = validateCountSummary(
        {
          summary:
            'Two critical items account for ₹1,324 total loss: Paneer is short by 3.2 kg (₹1,024) with voids linked to Meera, and Cream is short by 1.5 L (₹300).',
        },
        [findings, secondFindings()],
        [2, 1324],
      );
      expect(result).toEqual({
        ok: true,
        summary:
          'Two critical items account for ₹1,324 total loss: Paneer is short by 3.2 kg (₹1,024) with voids linked to Meera, and Cream is short by 1.5 L (₹300).',
      });
    });

    it('rejects invented numbers, staff names, or empty summaries', () => {
      const badNumber = validateCountSummary(
        { summary: 'Paneer is short by 99 kg for your review.' },
        [findings, secondFindings()],
      );
      expect(badNumber.ok).toBe(false);

      const badName = validateCountSummary(
        { summary: 'Paneer voids are linked to Vikram for your review.' },
        [findings, secondFindings()],
      );
      expect(badName.ok).toBe(false);

      expect(validateCountSummary({ summary: '   ' }, [findings]).ok).toBe(false);
      expect(validateCountSummary('not an object', [findings]).ok).toBe(false);
    });
  });
});
