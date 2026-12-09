import {
  reservationGraceMinutesSchema,
  updateRestaurantSettingsRequestSchema,
} from '@rms/api-contract';
import {
  DEFAULT_RESERVATION_GRACE_MINUTES,
  getReservationHoldWindow,
  isReservationHolding,
  isReservationOverdue,
  MAX_RESERVATION_GRACE_MINUTES,
  MIN_RESERVATION_GRACE_MINUTES,
  normalizeGraceMinutes,
  RESERVATION_DURATION_MINUTES,
  RESERVATION_HOLD_LEAD_MINUTES,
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
    maxDiscountPercent: 20,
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
