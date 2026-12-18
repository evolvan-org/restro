import { Permission } from '@rms/permissions';

import { pickStarters, seededRandom, STARTERS } from './starters';

const everything = (): boolean => true;
const only =
  (...allowed: Permission[]) =>
  (permission: Permission): boolean =>
    allowed.includes(permission);

describe('new-chat starters', () => {
  it('offers six questions, none twice', () => {
    const picks = pickStarters(everything, seededRandom(1));
    expect(picks).toHaveLength(6);
    expect(new Set(picks).size).toBe(6);
  });

  it('keeps the pinned questions and mixes in complex ones', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const picks = pickStarters(everything, seededRandom(seed));
      for (const pinned of STARTERS.filter((s) => s.pinned))
        expect(picks).toContain(pinned.question);
      const complex = picks.filter(
        (q) => STARTERS.find((s) => s.question === q)?.level === 'complex',
      );
      expect(complex.length).toBeGreaterThanOrEqual(1);
      expect(complex.length).toBeLessThanOrEqual(3);
    }
  });

  it('puts the simple questions first', () => {
    const levels = pickStarters(everything, seededRandom(3)).map(
      (q) => STARTERS.find((s) => s.question === q)?.level,
    );
    expect(levels.join()).toBe(
      [...levels].sort((a, b) => (a === b ? 0 : a === 'simple' ? -1 : 1)).join(),
    );
  });

  it('changes between new chats but not completely', () => {
    const draws = Array.from({ length: 12 }, (_, seed) =>
      pickStarters(everything, seededRandom(seed)),
    );
    expect(new Set(draws.map((d) => d.join('|'))).size).toBeGreaterThan(6);
    const shared = draws[0]!.filter((q) => draws[1]!.includes(q)).length;
    expect(shared).toBeGreaterThanOrEqual(1);
  });

  it('only offers what the user may ask', () => {
    const picks = pickStarters(only(Permission.WASTE_READ), seededRandom(5));
    expect(picks.length).toBeGreaterThan(0);
    for (const q of picks) {
      expect(STARTERS.find((s) => s.question === q)?.permission).toBe(Permission.WASTE_READ);
    }
    expect(pickStarters(only(), seededRandom(5))).toEqual([]);
  });

  it('is repeatable for the same seed', () => {
    expect(pickStarters(everything, seededRandom(9))).toEqual(
      pickStarters(everything, seededRandom(9)),
    );
  });
});
