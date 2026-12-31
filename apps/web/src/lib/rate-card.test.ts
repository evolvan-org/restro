import { matchRateCard, parseRateCard, rateCardUnitFits } from './rate-card';

const header = ['Item', 'Unit', 'PRICE', 'Pack size'];
const one = (...row: unknown[]) => parseRateCard([header, row])[0]!;
const item = (id: string, name: string) => ({ id, name, baseUnit: 'G' as const, opened: true });

describe('parseRateCard', () => {
  it('reads headers in any case and order, and skips blank rows', () => {
    expect(
      parseRateCard([[], ['\uFEFFprice', 'ITEM', 'unit'], [null, '', ''], [380, 'Paneer', 'Kg']]),
    ).toEqual([
      { line: 4, name: 'Paneer', unit: 'KG', packageSize: null, unitCost: '380', problem: null },
    ]);
  });

  it('refuses files without the needed columns, without rows or with too many', () => {
    expect(() => parseRateCard([])).toThrow('empty');
    expect(() => parseRateCard([['item', 'rate']])).toThrow('Missing: unit, price');
    expect(() => parseRateCard([header])).toThrow('no prices');
    const rows = Array.from({ length: 201 }, () => ['Paneer', 'kg', 1]);
    expect(() => parseRateCard([header, ...rows])).toThrow('up to 200 rows');
    expect(parseRateCard([header, ...rows.slice(1)])).toHaveLength(200);
  });

  it.each([
    ['kgs', 'KG'],
    ['Ltr.', 'L'],
    ['pcs', 'UNIT'],
    ['per kg', 'KG'],
    ['gms', 'G'],
    ['ml', 'ML'],
  ])('reads the unit %s', (unit, expected) => {
    expect(one('Paneer', unit, 10).unit).toBe(expected);
  });

  it.each([
    ['₹1,250', '1250'],
    ['Rs. 58.50', '58.50'],
    ['410/-', '410'],
    [0.1 + 0.2, '0.3'],
  ])('reads the price %s', (price, expected) => {
    expect(one('Paneer', 'kg', price).unitCost).toBe(expected);
  });

  it('explains rows that can only be skipped', () => {
    expect(one('Paneer', 'dozen', 10).problem).toContain('dozen');
    expect(one('Paneer', 'kg', 'on call').problem).toContain('on call');
    expect(one('Paneer', 'kg', 0).problem).not.toBeNull();
    expect(one('', 'kg', 10).problem).toBe('No item name');
  });

  it('needs plain contents for packs, boxes and bags', () => {
    expect(one('Rice', 'bag', 2750, '25 kg')).toMatchObject({
      unit: 'BAG',
      packageSize: { quantity: '25', unit: 'KG' },
      problem: null,
    });
    expect(one('Rice', 'bag', 2750).problem).toContain('pack_size');
    expect(one('Oil', 'box', 1620, '12 x 1 litre').problem).toContain('pack_size');
  });
});

describe('matchRateCard', () => {
  const items = [item('butter', 'Butter'), item('paneer', 'Paneer')];

  it('preselects only the same name', () => {
    const [malai, fresh, unknown] = matchRateCard(
      parseRateCard([
        header,
        ['Malai Paneer 1kg', 'kg', 430],
        ['Paneer (Fresh)', 'kg', 415],
        ['Ghee', 'kg', 640],
      ]),
      items,
    );
    expect(malai).toEqual({ stockItemId: '', suggestions: ['paneer'] });
    expect(fresh?.stockItemId).toBe('paneer');
    expect(unknown?.stockItemId).toBe('');
  });

  it('leaves two ingredients with the same name to the user', () => {
    const rows = parseRateCard([header, ['Paneer', 'kg', 415]]);
    const twins = [...items, item('other', 'Fresh Paneer')];
    expect(matchRateCard(rows, twins)[0]?.stockItemId).toBe('');
  });
});

it('checks the unit against the ingredient', () => {
  expect(rateCardUnitFits(one('Rice', 'bag', 2750, '25 kg'), 'G')).toBe(true);
  expect(rateCardUnitFits(one('Milk', 'litre', 58), 'G')).toBe(false);
});
