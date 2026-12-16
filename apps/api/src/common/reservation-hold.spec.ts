import {
  reservationGraceMinutesSchema,
  updateRestaurantSettingsRequestSchema,
} from '@rms/api-contract';
import {
  DEFAULT_RESERVATION_GRACE_MINUTES,
  getLiveReservationFloor,
  getReservationHoldEnd,
  getReservationHoldWindow,
  isReservationHolding,
  isReservationOverdue,
  MAX_RESERVATION_GRACE_MINUTES,
  MIN_RESERVATION_GRACE_MINUTES,
  normalizeGraceMinutes,
  RESERVATION_DURATION_MINUTES,
  RESERVATION_HOLD_LEAD_MINUTES,
  selectTableReservation,
} from '@rms/shared';

// REST-143: the single definition of when a booking holds its table.
const NOW = new Date('2026-12-09T09:00:00.000Z');
const minutes = (count: number): Date => new Date(NOW.getTime() + count * 60_000);

describe('reservation hold window (REST-143)', () => {
  it('holds from the lead time before the booking until the grace after it', () => {
    expect(RESERVATION_HOLD_LEAD_MINUTES).toBe(RESERVATION_DURATION_MINUTES);
    expect(getReservationHoldWindow(NOW, 15)).toEqual({ from: minutes(-15), to: minutes(90) });
  });

  it('keeps a late guest’s table held through the grace period (the reported bug)', () => {
    // Booked 1 minute ago: before the fix the table was released at the booking time.
    expect(isReservationHolding(minutes(-1), NOW, 15)).toBe(true);
    expect(isReservationHolding(minutes(-15), NOW, 15)).toBe(true);
    expect(isReservationOverdue(minutes(-1), NOW, 15)).toBe(false);
  });

  it('releases the table and marks overdue once the grace period has passed', () => {
    const justPast = new Date(minutes(-15).getTime() - 1);
    expect(isReservationHolding(justPast, NOW, 15)).toBe(false);
    expect(isReservationOverdue(justPast, NOW, 15)).toBe(true);
    expect(isReservationOverdue(minutes(-15), NOW, 15)).toBe(false);
  });

  it('includes both edges of the lead window and nothing beyond it', () => {
    expect(isReservationHolding(minutes(90), NOW, 15)).toBe(true);
    expect(isReservationHolding(new Date(minutes(90).getTime() + 1), NOW, 15)).toBe(false);
    expect(isReservationHolding(NOW, NOW, 15)).toBe(true);
    expect(isReservationOverdue(minutes(30), NOW, 15)).toBe(false);
  });

  it('with no grace, holds up to the booking time exactly and is overdue right after', () => {
    expect(isReservationHolding(NOW, NOW, 0)).toBe(true);
    expect(isReservationHolding(new Date(NOW.getTime() - 1), NOW, 0)).toBe(false);
    expect(isReservationOverdue(new Date(NOW.getTime() - 1), NOW, 0)).toBe(true);
  });

  it('clamps bad stored values so a table can never be held forever', () => {
    expect(normalizeGraceMinutes(-5)).toBe(MIN_RESERVATION_GRACE_MINUTES);
    expect(normalizeGraceMinutes(10_000)).toBe(MAX_RESERVATION_GRACE_MINUTES);
    expect(normalizeGraceMinutes(7.9)).toBe(7);
    expect(normalizeGraceMinutes(Number.NaN)).toBe(DEFAULT_RESERVATION_GRACE_MINUTES);
    expect(normalizeGraceMinutes(Number.POSITIVE_INFINITY)).toBe(DEFAULT_RESERVATION_GRACE_MINUTES);
    expect(getReservationHoldWindow(NOW, 10_000).from).toEqual(minutes(-60));
  });
});

describe('reservationGraceMinutes setting contract', () => {
  it.each([0, 1, 15, 60])('accepts %p minutes', (value) => {
    expect(reservationGraceMinutesSchema.safeParse(value).success).toBe(true);
  });

  it.each([-1, 61, 1.5, Number.NaN, '15', null])('rejects %p', (value) => {
    expect(reservationGraceMinutesSchema.safeParse(value).success).toBe(false);
  });

  const base = {
    name: 'Spice Route',
    currency: 'INR',
    timezone: 'Asia/Kolkata',
    gstNumber: null,
    defaultGstRate: 5,
    liquorVatRate: 0,
    maxDiscountPercent: 20,
    serviceChargeEnabled: false,
    serviceChargePercent: 0,
    address: null,
  };

  it('stays optional on settings updates so older clients keep working', () => {
    expect(updateRestaurantSettingsRequestSchema.safeParse(base).success).toBe(true);
    const parsed = updateRestaurantSettingsRequestSchema.parse({
      ...base,
      reservationGraceMinutes: 10,
    });
    expect(parsed.reservationGraceMinutes).toBe(10);
    expect(
      updateRestaurantSettingsRequestSchema.safeParse({ ...base, reservationGraceMinutes: 90 })
        .success,
    ).toBe(false);
  });
});

// REST-144: which reservation a table shows.
describe('selectTableReservation', () => {
  const row = (id: string, offset: number, status = 'BOOKED') => ({
    id,
    status,
    reservationAt: minutes(offset),
  });

  it('shows nothing on a Reserved table whose only booking is further ahead than the lead', () => {
    expect(selectTableReservation([row('QA Bob', 180)], 'RESERVED', NOW, 15)).toBeNull();
  });

  it('shows nothing once the only booking is past its grace (a no-show)', () => {
    expect(selectTableReservation([row('Stale', -16)], 'RESERVED', NOW, 15)).toBeNull();
  });

  it.each([
    [RESERVATION_HOLD_LEAD_MINUTES, 'lead edge'],
    [0, 'booking time'],
    [-15, 'grace edge'],
  ])('includes the inclusive boundary at %i min (%s)', (offset) => {
    expect(selectTableReservation([row('b', offset)], 'RESERVED', NOW, 15)).toMatchObject({
      id: 'b',
    });
  });

  it('picks the earliest holding booking, not the earliest booking on the table', () => {
    const rows = [row('Tonight', 300), row('Next', 40), row('Stale', -45), row('Late', -5)];
    expect(selectTableReservation(rows, 'RESERVED', NOW, 15)).toMatchObject({ id: 'Late' });
    expect(selectTableReservation(rows, 'RESERVED', NOW, 0)).toMatchObject({ id: 'Next' });
  });

  it('breaks ties on the id so the choice is stable', () => {
    const rows = [row('b', 10), row('a', 10)];
    expect(selectTableReservation(rows, 'RESERVED', NOW, 15)).toMatchObject({ id: 'a' });
  });

  it('shows the seated party on an Occupied table, never the booking holding it next', () => {
    const rows = [row('Next', 30), row('Seated', -60, 'SEATED')];
    expect(selectTableReservation(rows, 'OCCUPIED', NOW, 15)).toMatchObject({ id: 'Seated' });
    expect(selectTableReservation([row('Next', 30)], 'OCCUPIED', NOW, 15)).toBeNull();
  });

  it('ignores a seated row on a Reserved table and other statuses entirely', () => {
    expect(selectTableReservation([row('s', -5, 'SEATED')], 'RESERVED', NOW, 15)).toBeNull();
    for (const status of ['COMPLETED', 'CANCELLED', 'NO_SHOW']) {
      expect(selectTableReservation([row('x', 0, status)], 'RESERVED', NOW, 15)).toBeNull();
    }
  });

  it.each(['AVAILABLE', 'NEEDS_CLEANING', 'OUT_OF_SERVICE'])(
    'shows nothing on a %s table',
    (code) => {
      expect(
        selectTableReservation([row('Next', 30), row('s', -5, 'SEATED')], code, NOW, 15),
      ).toBeNull();
    },
  );
});

describe('getReservationHoldEnd / getLiveReservationFloor', () => {
  it('ends the hold the clamped grace after the booking time', () => {
    expect(getReservationHoldEnd(NOW, 15)).toEqual(minutes(15));
    expect(getReservationHoldEnd(NOW, 500)).toEqual(minutes(MAX_RESERVATION_GRACE_MINUTES));
  });

  it('treats BOOKED rows before now minus grace as no longer live', () => {
    expect(getLiveReservationFloor(NOW, 15)).toEqual(minutes(-15));
    expect(isReservationOverdue(minutes(-16), NOW, 15)).toBe(true);
    expect(isReservationOverdue(getLiveReservationFloor(NOW, 15), NOW, 15)).toBe(false);
  });
});
