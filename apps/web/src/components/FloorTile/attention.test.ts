import type { RestaurantTable } from '@rms/api-contract';
import { DEFAULT_FLOOR_BOARD_THRESHOLDS, type FloorBoardThresholds } from '@rms/shared';

import { getTableAttention } from './attention';

const NOW = new Date('2026-12-11T12:00:00.000Z').getTime();
const minutesAgo = (count: number): string => new Date(NOW - count * 60_000).toISOString();
const minutesFromNow = (count: number): string => new Date(NOW + count * 60_000).toISOString();

/** Only the fields getTableAttention reads. */
function table(
  code: string,
  statusChangedAt: string,
  activeReservation: { status: string; reservationAt: string } | null = null,
): RestaurantTable {
  return {
    currentStatus: { code },
    statusChangedAt,
    activeReservation,
  } as unknown as RestaurantTable;
}

const defaults: FloorBoardThresholds = { ...DEFAULT_FLOOR_BOARD_THRESHOLDS };
const custom: FloorBoardThresholds = {
  turnTargetMinutes: 45,
  cleaningTargetMinutes: 5,
  arrivingSoonMinutes: 30,
};

describe('getTableAttention (REST-150)', () => {
  describe('with the default thresholds (90 / 10 / 15 min)', () => {
    it.each([
      ['OCCUPIED', 89, null],
      ['OCCUPIED', 90, 'long-seated'],
      ['NEEDS_CLEANING', 9, null],
      ['NEEDS_CLEANING', 10, 'cleaning-overdue'],
    ])('%s for %p min → %p', (code, elapsed, expected) => {
      expect(getTableAttention(table(code, minutesAgo(elapsed)), NOW, defaults)).toBe(expected);
    });

    it('flags a reserved table only once its guest is due within 15 min', () => {
      const reserved = (inMinutes: number): RestaurantTable =>
        table('RESERVED', minutesAgo(30), {
          status: 'BOOKED',
          reservationAt: minutesFromNow(inMinutes),
        });
      expect(getTableAttention(reserved(16), NOW, defaults)).toBeNull();
      expect(getTableAttention(reserved(15), NOW, defaults)).toBe('arriving-soon');
    });
  });

  describe('with custom thresholds', () => {
    it('flags a table in Needs cleaning for 6 min as overdue with a 5 min target', () => {
      const cleaning = table('NEEDS_CLEANING', minutesAgo(6));
      expect(getTableAttention(cleaning, NOW, defaults)).toBeNull();
      expect(getTableAttention(cleaning, NOW, custom)).toBe('cleaning-overdue');
    });

    it('flags a long-seated table at the custom turn target', () => {
      expect(getTableAttention(table('OCCUPIED', minutesAgo(44)), NOW, custom)).toBeNull();
      expect(getTableAttention(table('OCCUPIED', minutesAgo(45)), NOW, custom)).toBe('long-seated');
    });

    it('stops flagging when the turn target is raised', () => {
      const seated = table('OCCUPIED', minutesAgo(100));
      expect(getTableAttention(seated, NOW, defaults)).toBe('long-seated');
      expect(getTableAttention(seated, NOW, { ...defaults, turnTargetMinutes: 120 })).toBeNull();
    });

    it('widens the arriving-soon window', () => {
      const reserved = table('RESERVED', minutesAgo(30), {
        status: 'BOOKED',
        reservationAt: minutesFromNow(25),
      });
      expect(getTableAttention(reserved, NOW, defaults)).toBeNull();
      expect(getTableAttention(reserved, NOW, custom)).toBe('arriving-soon');
    });
  });

  it('flags a late guest whatever the window, and ignores seated or other statuses', () => {
    const late = table('RESERVED', minutesAgo(30), {
      status: 'BOOKED',
      reservationAt: minutesAgo(5),
    });
    expect(getTableAttention(late, NOW, custom)).toBe('arriving-late');

    const seated = table('RESERVED', minutesAgo(30), {
      status: 'SEATED',
      reservationAt: minutesFromNow(5),
    });
    expect(getTableAttention(seated, NOW, custom)).toBeNull();
    expect(getTableAttention(table('AVAILABLE', minutesAgo(500)), NOW, custom)).toBeNull();
  });
});
