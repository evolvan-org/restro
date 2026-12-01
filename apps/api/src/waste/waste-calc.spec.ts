import { coveredQuantity, decide, Decimal, previewFifo, toWasteDay } from './waste-calc';

const d = (value: string | number) => new Decimal(value);

describe('decide (REST-102 waste status)', () => {
  const base = {
    coveredByBuffer: false,
    singleEntryLimit: d(500),
    foodCost: d(38400),
    countedBefore: d(0),
    thresholdPct: d(2),
  };

  it('flags an entry over the single-entry limit', () => {
    expect(decide({ ...base, countedCost: d('1140') })).toEqual({
      status: 'NEEDS_REVIEW',
      escalation: 'SINGLE_ENTRY',
    });
  });

  it('logs an entry within every limit', () => {
    expect(decide({ ...base, countedCost: d(420) })).toEqual({
      status: 'LOGGED',
      escalation: null,
    });
  });

  it('flags only the entry that takes the day over the threshold', () => {
    // 2% of ₹38,400 = ₹768. ₹600 already counted; ₹200 more crosses it.
    expect(decide({ ...base, countedBefore: d(600), countedCost: d(200) })).toEqual({
      status: 'NEEDS_REVIEW',
      escalation: 'DAILY_THRESHOLD',
    });
    // Already over: later entries are logged (the meter shows the day as over).
    expect(decide({ ...base, countedBefore: d(900), countedCost: d(100) })).toEqual({
      status: 'LOGGED',
      escalation: null,
    });
  });

  it('ignores the daily rule before the first sale of the day', () => {
    expect(decide({ ...base, foodCost: d(0), countedCost: d(300) }).status).toBe('LOGGED');
  });

  it('marks fully covered prep waste In buffer', () => {
    expect(decide({ ...base, coveredByBuffer: true, countedCost: d(0) })).toEqual({
      status: 'IN_BUFFER',
      escalation: null,
    });
  });

  it('logs covered waste that goes beyond the allowance', () => {
    expect(decide({ ...base, coveredByBuffer: true, countedCost: d(12) }).status).toBe('LOGGED');
  });
});

describe('previewFifo', () => {
  it('prices oldest batches first and the shortfall at the fallback cost', () => {
    const result = previewFifo(
      [
        { quantityRemaining: '2000', unitCost: '0.19', batchNumber: 'B-1' },
        { quantityRemaining: '1000', unitCost: '0.20', batchNumber: 'B-2' },
      ],
      d(3500),
      d('0.21'),
    );
    // 2000 × 0.19 + 1000 × 0.20 + 500 × 0.21
    expect(result.cost.toFixed(2)).toBe('685.00');
    expect(result.batchNumbers).toEqual(['B-1', 'B-2']);
  });
});

describe('coveredQuantity', () => {
  it('covers up to what is left of today’s allowance', () => {
    expect(coveredQuantity(d(800), d(1000), d(0)).toFixed()).toBe('800');
    expect(coveredQuantity(d(800), d(1000), d(600)).toFixed()).toBe('400');
    expect(coveredQuantity(d(800), d(1000), d(1200)).toFixed()).toBe('0');
  });
});

describe('toWasteDay', () => {
  it('reports percent and headroom', () => {
    expect(
      toWasteDay({ day: '2026-11-30', foodCost: d(38400), counted: d(614), thresholdPct: d(2) }),
    ).toEqual({
      day: '2026-11-30',
      foodCost: '38400.00',
      countedCost: '614.00',
      percent: '1.60',
      thresholdPct: '2.00',
      headroom: '154.00',
    });
  });

  it('has no percent before the first sale', () => {
    const day = toWasteDay({
      day: '2026-11-30',
      foodCost: d(0),
      counted: d(50),
      thresholdPct: d(2),
    });
    expect(day.percent).toBeNull();
    expect(day.headroom).toBeNull();
  });
});
