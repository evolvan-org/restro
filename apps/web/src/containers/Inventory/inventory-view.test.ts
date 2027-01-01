import type { InventoryListItem } from '@rms/api-contract';

import {
  alertFor,
  differenceLabel,
  differenceSentence,
  formatSupplyPrice,
  itemStatus,
  primaryAction,
  shortfall,
  stockBarPercent,
  stockText,
  stockValue,
} from './inventory-view';

function item(overrides: Partial<InventoryListItem> = {}): InventoryListItem {
  return {
    id: '00000000-0000-4000-8000-000000000001',
    name: 'Paneer',
    sku: 'DAI-014',
    baseUnit: 'G',
    reorderLevel: '5000',
    currentStock: '8000',
    averageUnitCost: '0.32',
    openedAt: '2026-12-01T00:00:00.000Z',
    isActive: true,
    lowStock: false,
    wasteBufferPct: '0',
    unitVolumeMl: null,
    recountNeeded: false,
    storageArea: 'Walk-in',
    lossTolerancePct: null,
    spotCountUntil: null,
    expiringSoon: false,
    lastSupplier: null,
    ...overrides,
  };
}

describe('itemStatus', () => {
  it('follows the existing order: archived, setup, opening, recount, low, in stock', () => {
    expect(itemStatus(item({ isActive: false, baseUnit: null }))).toBe('archived');
    expect(itemStatus(item({ baseUnit: null, openedAt: null }))).toBe('setup');
    expect(itemStatus(item({ openedAt: null, recountNeeded: true }))).toBe('opening');
    expect(itemStatus(item({ recountNeeded: true, lowStock: true }))).toBe('recount');
    expect(itemStatus(item({ lowStock: true }))).toBe('low');
    expect(itemStatus(item())).toBe('ok');
  });
});

describe('primaryAction', () => {
  it('orders a purchase for low or healthy stock', () => {
    expect(primaryAction(item({ lowStock: true }))).toBe('purchase');
    expect(primaryAction(item())).toBe('purchase');
  });

  it('logs waste when expiring, over low stock but not over a recount', () => {
    expect(primaryAction(item({ lowStock: true, expiringSoon: true }))).toBe('waste');
    expect(primaryAction(item({ recountNeeded: true, expiringSoon: true }))).toBe('recount');
  });

  it('sets up, opens or restores the ingredient first', () => {
    expect(primaryAction(item({ baseUnit: null, openedAt: null }))).toBe('setup');
    expect(primaryAction(item({ openedAt: null }))).toBe('opening');
    expect(primaryAction(item({ isActive: false }))).toBe('restore');
  });
});

describe('stock figures', () => {
  it('fills the bar against twice the reorder level and clamps it', () => {
    expect(stockBarPercent(item({ currentStock: '5000' }))).toBe(50);
    expect(stockBarPercent(item({ currentStock: '20000' }))).toBe(100);
    expect(stockBarPercent(item({ currentStock: '-10' }))).toBe(0);
  });

  it('shows a full bar for stock without a reorder level', () => {
    expect(stockBarPercent(item({ reorderLevel: '0' }))).toBe(100);
    expect(stockBarPercent(item({ reorderLevel: '0', currentStock: '0' }))).toBe(0);
  });

  it('reports the shortfall only below the reorder level', () => {
    expect(shortfall(item({ currentStock: '2400' }))).toBe('2600');
    expect(shortfall(item())).toBeNull();
  });

  it('values stock at the average cost, or not at all without one', () => {
    expect(stockValue(item())).toContain('2,560');
    expect(stockValue(item({ averageUnitCost: null }))).toBeNull();
  });
});

describe('alertFor', () => {
  it('warns about low stock with the shortfall', () => {
    expect(alertFor(item({ lowStock: true, currentStock: '2400' }))).toEqual({
      tone: 'low',
      text: 'Below reorder level by 2600 g.',
    });
  });

  it('names the batch that is expiring', () => {
    expect(
      alertFor(item({ expiringSoon: true }), {
        batchNumber: 'B-1042',
        expiryDate: '2026-12-17',
        expired: false,
      })?.text,
    ).toContain('Batch B-1042 expires on 2026-12-17');
  });

  it('stays quiet for healthy and archived ingredients', () => {
    expect(alertFor(item())).toBeNull();
    expect(alertFor(item({ isActive: false, lowStock: true }))).toBeNull();
  });
});

describe('stockText (REST-158)', () => {
  it('shows a sized liquid in bottles + ml', () => {
    const rum = { baseUnit: 'ML' as const, unitVolumeMl: '750' };
    expect(stockText(item({ ...rum, currentStock: '2310' }))).toBe('3 bottles + 60 ml');
    expect(stockText(item({ ...rum, currentStock: '-2310' }))).toBe('−(3 bottles + 60 ml)');
  });

  it('keeps the plain unit for unsized liquids and other units', () => {
    expect(stockText(item({ baseUnit: 'ML', currentStock: '2310' }))).not.toMatch(/bottle/);
    expect(
      stockText(item({ baseUnit: 'UNIT', unitVolumeMl: '330', currentStock: '12' })),
    ).not.toMatch(/bottle/);
  });
});

describe('formatSupplyPrice', () => {
  it('shows g and ml prices per kg and litre, and what a package holds', () => {
    expect(formatSupplyPrice({ unitCost: '380', unit: 'KG', packageSize: null })).toBe('₹380/kg');
    expect(formatSupplyPrice({ unitCost: '0.4105', unit: 'G', packageSize: null })).toBe(
      '₹410.50/kg',
    );
    expect(formatSupplyPrice({ unitCost: '0.058', unit: 'ML', packageSize: null })).toBe(
      '₹58/litre',
    );
    expect(
      formatSupplyPrice({
        unitCost: '2750',
        unit: 'BAG',
        packageSize: { quantity: '25', unit: 'KG' },
      }),
    ).toBe('₹2,750/bag · 25 kg');
  });
});

describe('price differences', () => {
  const set = { unitCost: '380', unit: 'KG', packageSize: null } as const;

  it('shows the direction with an arrow, not only a colour', () => {
    expect(differenceLabel(set, { change: '30.00', changePercent: 7.9 })).toEqual({
      tone: 'up',
      text: '▲ ₹30 (7.9%)',
    });
    expect(differenceLabel(set, { change: '-15.50', changePercent: -4.1 }).text).toBe(
      '▼ ₹15.50 (4.1%)',
    );
    expect(differenceLabel(set, null).tone).toBe('same');
    expect(differenceLabel(null, null).tone).toBe('none');
  });

  it('puts the difference in a sentence', () => {
    expect(differenceSentence(set, { change: '30.00', changePercent: 7.9 })).toBe(
      '₹30 per kg above the set price of ₹380/kg',
    );
  });
});
