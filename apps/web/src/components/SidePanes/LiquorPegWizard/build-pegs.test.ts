import { bottleName, buildPegPayload, existingPegMl, pegName } from './build-pegs';

const WHISKY = '11111111-1111-4111-8111-111111111111';
const SODA = '22222222-2222-4222-8222-222222222222';

const base = {
  basePegMl: 60,
  bottleMl: 750,
  pegs: [
    { ml: 90, price: '420' },
    { ml: 30, price: '150' },
    { ml: 60, price: '290' },
  ],
  bottle: { price: '6000' },
  existingBaseRecipe: [],
  stockItemId: WHISKY,
};

describe('buildPegPayload (REST-158)', () => {
  it('gives every portion an explicit factor against the base peg', () => {
    const { variants } = buildPegPayload(base);
    expect(
      variants.map(({ name, price, portionFactor }) => ({ name, price, portionFactor })),
    ).toEqual([
      { name: '30 ml', price: '150', portionFactor: '0.5' },
      { name: '60 ml', price: '290', portionFactor: '1' },
      { name: '90 ml', price: '420', portionFactor: '1.5' },
      { name: 'Bottle (750 ml)', price: '6000', portionFactor: '12.5' },
    ]);
    expect(variants.every((variant) => variant.recipe?.length === 0)).toBe(true);
  });

  it('never names the bottle "Full", which reads as one peg', () => {
    const { variants } = buildPegPayload(base);
    expect(variants.some((variant) => /full/i.test(variant.name))).toBe(false);
  });

  it('omits the bottle portion when it is unticked', () => {
    const { variants } = buildPegPayload({ ...base, bottle: null });
    expect(variants.map((variant) => variant.name)).toEqual(['30 ml', '60 ml', '90 ml']);
  });

  it('adds the liquor at the base peg to an empty recipe', () => {
    expect(buildPegPayload(base).recipe).toEqual([
      { stockItemId: WHISKY, quantity: '60', unit: 'ML', wasteBufferPct: null },
    ]);
  });

  it('keeps the other base recipe lines and updates the liquor line in place', () => {
    const { recipe } = buildPegPayload({
      ...base,
      existingBaseRecipe: [
        { stockItemId: SODA, quantity: '100', unit: 'ML', wasteBufferPct: null },
        { stockItemId: WHISKY, quantity: '0.03', unit: 'L', wasteBufferPct: '2' },
        { stockItemId: '', quantity: '', unit: 'G' },
      ],
    });
    expect(recipe).toEqual([
      { stockItemId: SODA, quantity: '100', unit: 'ML', wasteBufferPct: null },
      { stockItemId: WHISKY, quantity: '60', unit: 'ML', wasteBufferPct: '2' },
    ]);
  });
});

describe('peg helpers (REST-158)', () => {
  it('names pegs and bottles by size', () => {
    expect(pegName(30)).toBe('30 ml');
    expect(pegName(22.5)).toBe('22.5 ml');
    expect(bottleName(750)).toBe('Bottle (750 ml)');
  });

  it('reads the base peg from an ml or l recipe line', () => {
    expect(existingPegMl([{ stockItemId: WHISKY, quantity: '60', unit: 'ML' }], WHISKY)).toBe(60);
    expect(existingPegMl([{ stockItemId: WHISKY, quantity: '0.03', unit: 'L' }], WHISKY)).toBe(30);
    expect(existingPegMl([{ stockItemId: WHISKY, quantity: '1', unit: 'UNIT' }], WHISKY)).toBe(
      null,
    );
    expect(existingPegMl([], WHISKY)).toBe(null);
  });
});
