import { paiseToRupees, rupeesToPaise } from '@rms/shared';

describe('rupee and paise conversion', () => {
  it.each([0, 1, 79_900, 1_499_050, 1_000_000_000])('round-trips %i paise', (paise) => {
    expect(rupeesToPaise(paiseToRupees(paise))).toBe(paise);
  });

  it('gives whole paise for amounts floats cannot hold exactly', () => {
    expect(rupeesToPaise(19.99)).toBe(1999);
    expect(rupeesToPaise(1.1)).toBe(110);
  });
});
