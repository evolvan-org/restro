import { type MenuScanRow } from '@rms/api-contract';

import {
  boxFromModel,
  decimalOrNull,
  forgetPageDishes,
  mapInvoiceLine,
  mapMenuRow,
  markMenuDuplicate,
  menuDuplicateKey,
  mergeInvoiceHeader,
  type SavedDishes,
} from './row-mapping';

describe('row mapping', () => {
  it('normalises prices and rejects non-numbers', () => {
    expect(decimalOrNull('₹ 1,250.00')).toBe('1250.00');
    expect(decimalOrNull('Rs. 90')).toBe('90');
    expect(decimalOrNull('2Z0')).toBeNull();
    expect(decimalOrNull(45)).toBe('45');
  });

  it('converts a Gemini box to a normalised page region', () => {
    expect(boxFromModel([100, 50, 200, 950], 2)).toEqual({
      page: 2,
      x: 0.05,
      y: 0.1,
      w: 0.9,
      h: 0.1,
    });
    expect(boxFromModel([200, 50, 100, 950], 1)).toBeNull();
    expect(boxFromModel('nope', 1)).toBeNull();
  });

  describe('menu rows', () => {
    const base = {
      kind: 'dish',
      category: 'Starters',
      type: 'FOOD',
      diet: 'VEG',
      confidence: 93,
      variants: [],
      issues: [],
    };

    it('keeps a valid dish', () => {
      const row = mapMenuRow({ ...base, name: 'Paneer Tikka', price: '280' }, 1);
      expect(row).toMatchObject({
        name: 'Paneer Tikka',
        price: '280',
        dietType: 'VEG',
        flag: 'dish',
      });
    });

    const dish = (name: string, category = 'Starters'): MenuScanRow =>
      mapMenuRow({ ...base, name, category, price: '280' }, 1)!;

    it('flags a dish already saved as a likely duplicate, and only once saved', () => {
      const saved: SavedDishes = new Map();
      expect(markMenuDuplicate(dish('Paneer Tikka'), 1, saved).flag).toBe('dish');
      expect(markMenuDuplicate(dish('Paneer  tikka'), 1, saved)).toMatchObject({
        flag: 'duplicate',
        flagNote: 'Looks the same as Paneer Tikka.',
      });
      // Mapping alone remembers nothing: a row thrown away can't make a later one a "repeat".
      mapMenuRow({ ...base, name: 'Dal Makhani', price: '250' }, 1);
      expect(markMenuDuplicate(dish('Dal Makhani'), 1, saved).flag).toBe('dish');
    });

    it('treats sizes, counts and sections as different dishes', () => {
      const saved: SavedDishes = new Map();
      for (const row of [
        dish('Veg Momos (6 pcs)'),
        dish('Veg Momos (12 pcs)'),
        dish('Coke 300 ml', 'Drinks'),
        dish('Coke 500 ml', 'Drinks'),
        dish('Plain', 'Dosa'),
        dish('Plain', 'Uttapam'),
      ]) {
        expect(markMenuDuplicate(row, 1, saved).flag).toBe('dish');
      }
      expect(menuDuplicateKey('Dosa', 'Plain')).not.toBe(menuDuplicateKey('Uttapam', 'Plain'));
    });

    it('forgets a page whose rows are being read again', () => {
      const saved: SavedDishes = new Map();
      markMenuDuplicate(dish('Paneer Tikka'), 2, saved);
      forgetPageDishes(saved, 2);
      expect(markMenuDuplicate(dish('Paneer Tikka'), 2, saved).flag).toBe('dish');
    });

    it('marks headers and notes as not dishes', () => {
      const row = mapMenuRow({ ...base, kind: 'note', name: 'Prices inclusive of taxes' }, 1);
      expect(row?.flag).toBe('not_a_dish');
    });

    it('moves portion prices to variants and lowers confidence without a price', () => {
      const portions = mapMenuRow(
        {
          ...base,
          name: 'Chicken Tikka',
          price: '320',
          variants: [
            { name: 'Half', price: '180' },
            { name: 'Full', price: '320' },
          ],
        },
        1,
      );
      expect(portions).toMatchObject({
        price: null,
        variants: [{ name: 'Half' }, { name: 'Full' }],
      });

      const single = mapMenuRow(
        { ...base, name: 'Shahi Paneer', variants: [{ name: 'Full', price: '300' }] },
        1,
      );
      // One portion price ("— / 300") is the dish's price, not a lost price.
      expect(single).toMatchObject({ price: '300', variants: [] });
      expect(single?.issues).toEqual([]);

      // Gemini's reading of "— / 300": a ₹0 Half and a ₹300 Full.
      const blankHalf = mapMenuRow(
        {
          ...base,
          name: 'Shahi Paneer',
          variants: [
            { name: 'Half', price: '0' },
            { name: 'Full', price: '300' },
          ],
        },
        1,
      );
      expect(blankHalf).toMatchObject({ price: '300', variants: [] });

      const priceless = mapMenuRow({ ...base, name: 'Thali' }, 1);
      expect(priceless?.confidence).toBeLessThanOrEqual(60);
      expect(priceless?.issues.join(' ')).toMatch(/price/i);
    });

    it('drops a row without a name and unknown diets become null', () => {
      expect(mapMenuRow({ ...base, name: '  ' }, 1)).toBeNull();
      expect(
        mapMenuRow({ ...base, name: 'Soup', price: '90', diet: 'UNKNOWN' }, 1)?.dietType,
      ).toBeNull();
    });
  });

  describe('invoices', () => {
    it('maps a line with its pack size', () => {
      const line = mapInvoiceLine(
        {
          rawText: 'AMUL PANEER 1KG',
          description: 'Amul Paneer',
          quantity: '5',
          packSize: '1',
          packUnit: 'KG',
          amount: '2,090.00',
          confidence: 93,
        },
        1,
      );
      expect(line).toMatchObject({
        quantity: '5',
        packSize: '1',
        packUnit: 'KG',
        amount: '2090.00',
      });
    });

    it('fills header fields across pages without overwriting earlier ones', () => {
      const first = mergeInvoiceHeader(null, {
        supplierName: 'Shree Ganesh',
        invoiceNumber: 'A1',
        total: null,
        confidence: 90,
      });
      const merged = mergeInvoiceHeader(first, {
        supplierName: 'Other',
        total: '11,229.00',
        supplierGstin: '27abcde1234f1z5',
        confidence: 80,
      });
      expect(merged).toMatchObject({
        supplierName: 'Shree Ganesh',
        invoiceNumber: 'A1',
        total: '11229.00',
        supplierGstin: '27ABCDE1234F1Z5',
        confidence: 80,
      });
    });
  });
});
