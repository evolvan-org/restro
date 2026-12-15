import { buildBriefing, quantityLabel } from './briefing';

const meera = { id: 'u-meera', name: 'Meera' };
const karan = { id: 'u-karan', name: 'Karan' };

function staffRow(person: { id: string; name: string }, voider: number, captain: number) {
  return {
    person,
    asVoider: { voids: voider, usage: '0' },
    asCaptain: { voids: captain, usage: '0' },
    sharePct: 100,
    windowPerWeek: 1.6,
    baselinePerWeek: 0.4,
  };
}

/** The paneer story: 6 suspicious voids, all Meera × Karan, Tue/Fri evenings. */
function steps(overrides: Record<string, Record<string, unknown>> = {}) {
  const base: Record<string, Record<string, unknown>> = {
    voidShareOfGap: { suspiciousVoids: 6, suspiciousUsage: '2300.000', sharePct: 71 },
    voidsAfterCooking: {
      voids: [
        ...Array.from({ length: 4 }, () => ({
          resolution: 'PENDING_RESOLUTION',
          suspicious: true,
        })),
        ...Array.from({ length: 2 }, () => ({ resolution: 'SERVED_ELSEWHERE', suspicious: true })),
        // Innocent or charged: not part of the suspicious count.
        { resolution: 'PENDING_RESOLUTION', suspicious: false },
        { resolution: 'LOGGED_AS_WASTE', suspicious: false },
      ],
    },
    shiftConcentration: {
      topSlots: [
        { weekday: 'Tue', period: 'Dinner' },
        { weekday: 'Fri', period: 'Dinner' },
      ],
      topSlotsSharePct: 100,
      cells: [
        { day: '2026-11-18', weekday: 'Tue', period: 'Dinner' },
        { day: '2026-11-21', weekday: 'Fri', period: 'Dinner' },
      ],
    },
    staffConcentration: { staff: [staffRow(meera, 6, 0), staffRow(karan, 0, 6)] },
    supplierMatch: { receipts: 6, short: 0, over: 0, noPo: 0 },
    billPatterns: { cookedNotPaid: [] },
    residualSpread: { residual: '900.000', residualPct: 29, reading: 'UNEVEN' },
    ruledOut: {
      supplier: 'RULED_OUT',
      waste: 'LOGGED',
      wasteLogged: '1800.000',
      otherShifts: 'NORMAL',
      countError: 'NOT_YET_CHECKED',
    },
  };
  return Object.entries({ ...base, ...overrides }).map(([type, numbers]) => ({ type, numbers }));
}

function brief(
  input: Partial<Parameters<typeof buildBriefing>[0]> = {},
): ReturnType<typeof buildBriefing> {
  return buildBriefing({
    ingredient: { name: 'Paneer', baseUnit: 'G' },
    steps: steps(),
    actions: {},
    restrictedUserIds: [],
    people: [meera, karan],
    ...input,
  });
}

describe('quantityLabel', () => {
  it('switches to kg and L above 1000', () => {
    expect(quantityLabel('2300.000', 'G')).toBe('2.3 kg');
    expect(quantityLabel('400', 'G')).toBe('400 g');
    expect(quantityLabel('1500', 'ML')).toBe('1.5 L');
    expect(quantityLabel('1', 'UNIT')).toBe('1 unit');
  });
});

describe('buildBriefing', () => {
  it('explains the paneer story in plain reasons', () => {
    const { reasons } = brief();
    expect(reasons.map((r) => [r.kind, r.title])).toEqual([
      ['FLAG', '6 paneer dishes voided after cooking, with no waste log and no payment'],
      ['FLAG', 'Most of them were on Karan’s tables, voided by Meera'],
      ['FLAG', 'Mostly on Tue dinner and Fri dinner'],
      ['OK', 'Ruled out: short deliveries'],
      ['OK', 'Already counted: 1.8 kg logged as waste'],
      ['OPEN', 'Not checked yet: the count itself'],
    ]);
    expect(reasons[0]!.detail).toBe(
      '2.3 kg of paneer, 71% of what’s missing. 4 never resolved, 2 “served to another table”.',
    );
    expect(reasons[1]!.detail).toContain('Meera voids 4× as often');
  });

  it('suggests steps in order, ending with a daily count', () => {
    const { steps: next } = brief();
    expect(next.map((s) => s.key)).toEqual([
      'recount',
      'cctv',
      'talk',
      'restrict',
      'waste-log',
      'spot-count',
    ]);
    expect(next.find((s) => s.key === 'talk')!.title).toBe('Talk to Meera and Karan');
    expect(next.find((s) => s.key === 'cctv')!.why).toBe(
      'Look at the pass and the tables on Tue 18 Nov and Fri 21 Nov, dinner.',
    );
    // The voider comes first: they pressed the button.
    expect(next.find((s) => s.key === 'restrict')!.people.map((p) => p.name)).toEqual([
      'Meera',
      'Karan',
    ]);
    expect(next.every((s) => !s.done)).toBe(true);
  });

  it('marks steps done from the case actions and restrictions', () => {
    const at = '2026-12-11T10:00:00.000Z';
    const { steps: next } = brief({
      actions: {
        recount: { countId: 'c1', by: 'u', at },
        checklist: {
          cctv: { done: true, by: 'u', at },
          [`talk:${meera.id}`]: { done: true, by: 'u', at },
        },
      },
      restrictedUserIds: [meera.id],
    });
    const done = Object.fromEntries(next.map((s) => [s.key, s.done]));
    expect(done).toMatchObject({ recount: true, cctv: true, talk: false, restrict: true });
    expect(next.find((s) => s.key === 'talk')!.people).toEqual([
      { ...meera, done: true },
      { ...karan, done: false },
    ]);
  });

  it('points at the supplier and the recipe when the voids explain nothing', () => {
    const { reasons, steps: next } = brief({
      steps: steps({
        voidShareOfGap: { suspiciousVoids: 0, suspiciousUsage: '0', sharePct: 0 },
        voidsAfterCooking: { voids: [] },
        staffConcentration: { staff: [] },
        supplierMatch: { receipts: 4, short: 2, over: 0, noPo: 1 },
        residualSpread: { residual: '3200', residualPct: 100, reading: 'EVEN' },
        ruledOut: {
          supplier: 'NOT_RULED_OUT',
          waste: 'NONE_LOGGED',
          wasteLogged: '0',
          otherShifts: 'NOT_CLEAR',
          countError: 'RECHECKED',
        },
      }),
    });
    expect(reasons.map((r) => r.kind)).toEqual(['OK', 'FLAG', 'OPEN', 'FLAG', 'OK']);
    expect(reasons[1]!.detail).toContain('2 short, 1 without a purchase order');
    expect(next.map((s) => s.key)).toEqual([
      'recount',
      'supplier',
      'waste-log',
      'recipe',
      'spot-count',
    ]);
    expect(next[0]!.done).toBe(true);
  });
});
