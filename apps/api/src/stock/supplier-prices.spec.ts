import {
  convertSupplyPrice,
  createInventorySupplierSchema,
  displaySupplyPrice,
  setSupplierPricesSchema,
  supplierPriceDifference,
  supplyFactor,
  type SupplyPrice,
} from '@rms/api-contract';

const price = (
  unitCost: string,
  unit: SupplyPrice['unit'],
  quantity?: string,
  contents: 'G' | 'KG' | 'ML' | 'L' | 'UNIT' = 'KG',
): SupplyPrice => ({
  unitCost,
  unit,
  packageSize: quantity ? { quantity, unit: contents } : null,
});

describe('supplier price units', () => {
  it('counts base units in one supplier unit', () => {
    expect(supplyFactor(price('1', 'KG'))).toBe(1000);
    expect(supplyFactor(price('1', 'BAG', '25'))).toBe(25000);
    expect(supplyFactor(price('1', 'BOX', '12', 'UNIT'))).toBe(12);
    expect(() => supplyFactor(price('1', 'BAG'))).toThrow('package contents');
  });

  it('converts between units and shows g and ml prices per kg and litre', () => {
    expect(convertSupplyPrice(price('0.41', 'G'), price('1', 'KG')).unitCost).toBe('410');
    expect(displaySupplyPrice(price('0.058', 'ML'))).toEqual(price('58', 'L'));
    expect(displaySupplyPrice(price('2750', 'BAG', '25'))).toEqual(price('2750', 'BAG', '25'));
  });
});

describe('supplierPriceDifference', () => {
  it('treats the same price in different units as equal', () => {
    expect(supplierPriceDifference(price('410', 'KG'), price('0.41', 'G'))).toBeNull();
    expect(supplierPriceDifference(price('0.058', 'ML'), price('58', 'L'))).toBeNull();
    expect(
      supplierPriceDifference(price('2750', 'BAG', '25'), price('1100', 'BAG', '10')),
    ).toBeNull();
  });

  it("reports the difference in the set price's unit", () => {
    expect(supplierPriceDifference(price('380', 'KG'), price('0.41', 'G'))).toEqual({
      change: '30.00',
      changePercent: 7.9,
    });
    expect(supplierPriceDifference(price('2750', 'BAG', '25'), price('1200', 'BAG', '10'))).toEqual(
      { change: '250.00', changePercent: 9.1 },
    );
  });

  it('counts one paisa, up and down', () => {
    expect(supplierPriceDifference(price('380', 'KG'), price('380.01', 'KG'))?.change).toBe('0.01');
    expect(supplierPriceDifference(price('380', 'KG'), price('379.99', 'KG'))?.change).toBe(
      '-0.01',
    );
  });

  it('ignores the rounding of scanned invoice costs', () => {
    // ₹2,755.13 for 25 kg is ₹0.1102052 per g, stored as 0.110205.
    expect(supplierPriceDifference(price('2755.13', 'BAG', '25'), price('0.110205', 'G'))).toBe(
      null,
    );
    // A ₹333.33 box of 1,000 pieces, read from an invoice as 0.33333 each.
    expect(
      supplierPriceDifference(price('333.333', 'BOX', '1000', 'UNIT'), price('0.333333', 'UNIT')),
    ).toBeNull();
    expect(
      supplierPriceDifference(price('333', 'BOX', '1000', 'UNIT'), price('0.334', 'UNIT')),
    ).toEqual({ change: '1.00', changePercent: 0.3 });
  });
});

describe('set price input', () => {
  const stockItemId = '00000000-0000-4000-8000-000000000001';
  const parse = (prices: unknown[]) =>
    setSupplierPricesSchema.safeParse({ source: 'MANUAL', prices });

  it('needs a price above zero, contents for packages, and each ingredient once', () => {
    const valid = { stockItemId, unitCost: '380', unit: 'KG' };
    expect(parse([valid]).success).toBe(true);
    expect(parse([]).success).toBe(false);
    expect(parse([{ ...valid, unitCost: '0' }]).success).toBe(false);
    expect(parse([{ ...valid, unit: 'BAG' }]).success).toBe(false);
    expect(parse([valid, valid]).success).toBe(false);
  });

  it('accepts its own output, so a blank GSTIN can be sent by the web app', () => {
    const supplier = { name: 'Sharma Dairy', contactName: '', email: '', phone: '', address: '' };
    const parsed = createInventorySupplierSchema.parse({ ...supplier, gstin: '' });
    expect(parsed.gstin).toBeNull();
    expect(createInventorySupplierSchema.parse(parsed)).toEqual(parsed);
  });

  it('keeps supplier terms and prices optional', () => {
    const supplier = { name: 'Sharma Dairy', contactName: '', email: '', phone: '', address: '' };
    expect(createInventorySupplierSchema.safeParse(supplier).success).toBe(true);
    expect(createInventorySupplierSchema.safeParse({ ...supplier, creditDays: 366 }).success).toBe(
      false,
    );
  });
});
