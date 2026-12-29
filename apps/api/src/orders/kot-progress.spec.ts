import type { KotStatus } from '@rms/db';

import {
  clampAfterVoid,
  itemStatus,
  nextServingGroup,
  readyGroups,
  rollUpStatus,
  unitsByStage,
  voidUnits,
} from './kot-progress';

const line = (quantity: number, ready = 0, served = 0, voided = 0) => ({
  quantity,
  voidedQuantity: voided,
  readyQuantity: ready,
  servedQuantity: served,
});
const at = (status: KotStatus, active = 1) => ({ ...line(1, 0, 0, 1 - active), status });

describe('itemStatus', () => {
  it.each([
    ['not started', line(6), false, 'PENDING'],
    ['started', line(6), true, 'PREPARING'],
    ['partly ready', line(6, 2), true, 'PREPARING'],
    ['partly served, rest cooking', line(6, 2, 2), true, 'PREPARING'],
    ['all ready, some served', line(6, 6, 2), true, 'READY'],
    ['all served', line(6, 6, 6), true, 'COMPLETED'],
    ['the rest voided', line(6, 2, 2, 4), true, 'COMPLETED'],
  ])('%s', (_name, item, started, expected) => {
    expect(itemStatus(item, started)).toBe(expected);
  });
});

describe('rollUpStatus', () => {
  it.each<[string, KotStatus[], KotStatus]>([
    ['nothing started', ['PENDING', 'PENDING'], 'PENDING'],
    ['one started', ['PENDING', 'PREPARING'], 'PREPARING'],
    ['served, with a group still waiting', ['COMPLETED', 'PENDING'], 'PREPARING'],
    ['the last dish ready', ['COMPLETED', 'READY'], 'READY'],
    ['all served', ['COMPLETED', 'COMPLETED'], 'COMPLETED'],
  ])('%s', (_name, statuses, expected) => {
    expect(rollUpStatus(statuses.map((status) => at(status)))).toBe(expected);
  });

  it('ignores fully voided lines', () => {
    expect(rollUpStatus([at('COMPLETED'), at('PENDING', 0)])).toBe('COMPLETED');
    expect(rollUpStatus([at('PREPARING', 0)])).toBe('COMPLETED');
  });

  it('never puts a started ticket back to PENDING when its started dish is voided', () => {
    expect(rollUpStatus([at('PREPARING', 0), at('PENDING')])).toBe('PREPARING');
    expect(rollUpStatus([at('PENDING', 0), at('PENDING')])).toBe('PENDING');
  });
});

describe('voids', () => {
  it('keeps served <= ready <= active', () => {
    expect(clampAfterVoid(line(6, 5, 4, 3))).toEqual({ readyQuantity: 3, servedQuantity: 3 });
  });

  it('takes the unit off the count of the stage it had reached', () => {
    const naan = line(6, 4, 2);
    expect(voidUnits(naan, 1, 'PREPARING')).toEqual(line(6, 4, 2, 1));
    expect(voidUnits(naan, 1, 'READY')).toEqual(line(6, 3, 2, 1));
    expect(voidUnits(naan, 1, 'COMPLETED')).toEqual(line(6, 3, 1, 1));
  });
});

describe('unitsByStage', () => {
  it('splits a partly served line, earliest stage first', () => {
    expect(unitsByStage({ ...line(6, 4, 1, 1), status: 'PREPARING' })).toEqual([
      { status: 'PREPARING', quantity: 1 },
      { status: 'READY', quantity: 3 },
      { status: 'COMPLETED', quantity: 1 },
    ]);
  });
});

describe('readyGroups', () => {
  it('lists the groups with every active dish ready', () => {
    const groups = readyGroups([
      { ...line(1, 1), servingGroup: 1 },
      { ...line(1, 0, 0, 1), servingGroup: 1 },
      { ...line(2, 1), servingGroup: 2 },
      { ...line(1, 0, 0, 1), servingGroup: 3 },
    ]);
    expect([...groups]).toEqual([1]);
  });
});

describe('nextServingGroup', () => {
  const called = new Date();
  const dish = (
    orderItemId: string,
    servingGroup: number,
    calledAt: Date | null,
    item = line(1),
  ) => ({ ...item, orderItemId, servingGroup, calledAt });

  it('skips empty groups and reminds only once everything started is served', () => {
    const waiting = [dish('tea', 3, null), dish('cake', 3, null)];
    expect(nextServingGroup([dish('soup', 1, called), ...waiting])).toEqual({
      group: 3,
      itemCount: 2,
      reminder: false,
    });
    expect(nextServingGroup([dish('soup', 1, called, line(1, 1, 1)), ...waiting])).toMatchObject({
      reminder: true,
    });
  });

  it('is null when nothing waits, or what waited was voided', () => {
    expect(nextServingGroup([dish('soup', 1, called)])).toBeNull();
    expect(nextServingGroup([dish('cake', 3, null, line(1, 0, 0, 1))])).toBeNull();
  });
});
