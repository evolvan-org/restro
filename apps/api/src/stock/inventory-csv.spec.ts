import { Prisma } from '@rms/db';

import { inventoryCsvStockChange } from './inventory-csv';

const opened = { openedAt: new Date(), currentStock: new Prisma.Decimal('1000') };
const cells = { onHand: '2500', exportedOnHand: '1000', reason: 'Recount' };

describe('inventoryCsvStockChange', () => {
  it('turns an edited on_hand into the difference from the current balance', () => {
    expect(inventoryCsvStockChange(opened, cells)?.quantity.toFixed()).toBe('1500');
    expect(inventoryCsvStockChange(opened, { ...cells, onHand: '0' })?.quantity.toFixed()).toBe(
      '-1000',
    );
  });

  it('records "CSV import" when no reason is given', () => {
    expect(inventoryCsvStockChange(opened, { ...cells, reason: '' })?.reason).toBe('CSV import');
    expect(inventoryCsvStockChange(opened, cells)?.reason).toBe('Recount');
  });

  it('leaves stock alone when on_hand was not edited or already matches', () => {
    expect(inventoryCsvStockChange(opened, { ...cells, onHand: '1000.000' })).toBeNull();
    // Stock moved after the export, but this row was not edited.
    expect(
      inventoryCsvStockChange(opened, { ...cells, onHand: '900', exportedOnHand: '900' }),
    ).toBe(null);
    expect(inventoryCsvStockChange(opened, { onHand: '', exportedOnHand: '', reason: '' })).toBe(
      null,
    );
  });

  it.each([
    [{ ...cells, exportedOnHand: '1200' }, 'Export again'],
    [{ ...cells, exportedOnHand: '' }, 'Export again'],
    [{ ...cells, onHand: '-1' }, 'negative'],
    [{ ...cells, onHand: '2,500' }, 'decimal places'],
    [{ ...cells, onHand: '' }, 'enter 0'],
  ])('refuses %j', (row, message) => {
    expect(() => inventoryCsvStockChange(opened, row)).toThrow(message);
  });

  it('refuses on_hand before the first count', () => {
    expect(() => inventoryCsvStockChange({ ...opened, openedAt: null }, cells)).toThrow(
      'opening_quantity',
    );
  });
});
