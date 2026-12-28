import { bottleVolumeLabel, pegPortionFactor } from '@rms/api-contract';

describe('liquor peg maths (REST-158)', () => {
  it('scales each peg and the bottle against the base peg', () => {
    expect(pegPortionFactor(30, 60)).toBe('0.5');
    expect(pegPortionFactor(60, 60)).toBe('1');
    expect(pegPortionFactor(90, 60)).toBe('1.5');
    expect(pegPortionFactor(750, 60)).toBe('12.5');
  });

  it('rounds the factor to 3 decimals', () => {
    expect(pegPortionFactor(1000, 90)).toBe('11.111');
    expect(pegPortionFactor(20, 30)).toBe('0.667');
  });

  it('rejects a zero or negative size', () => {
    expect(() => pegPortionFactor(0, 60)).toThrow(RangeError);
    expect(() => pegPortionFactor(60, 0)).toThrow(RangeError);
  });
});

describe('bottles + ml label (REST-158)', () => {
  it('splits a balance into whole bottles and loose ml', () => {
    expect(bottleVolumeLabel(2310, 750)).toBe('3 bottles + 60 ml');
    expect(bottleVolumeLabel(750, 750)).toBe('1 bottle');
    expect(bottleVolumeLabel(1500, 750)).toBe('2 bottles');
    expect(bottleVolumeLabel(810, 750)).toBe('1 bottle + 60 ml');
    expect(bottleVolumeLabel(60, 750)).toBe('60 ml');
    expect(bottleVolumeLabel(2310.5, 750)).toBe('3 bottles + 60.5 ml');
  });

  it('marks a negative balance', () => {
    expect(bottleVolumeLabel(-2310, 750)).toBe('−(3 bottles + 60 ml)');
    expect(bottleVolumeLabel(-60, 750)).toBe('−60 ml');
    expect(bottleVolumeLabel(-750, 750)).toBe('−1 bottle');
  });

  it('shows zero as 0 ml', () => {
    expect(bottleVolumeLabel(0, 750)).toBe('0 ml');
    expect(bottleVolumeLabel(-0, 750)).toBe('0 ml');
  });

  it('shows plain ml without a bottle size', () => {
    expect(bottleVolumeLabel(2310, null)).toBe('2310 ml');
    expect(bottleVolumeLabel(-45, null)).toBe('−45 ml');
  });
});
