/**
 * Business day (REST-131): a trading day that rolls over at a restaurant-chosen cutoff instead of
 * at midnight, so a bill paid at 01:10 after a Friday-night service still belongs to Friday.
 * Pure and framework-free.
 */
import { addDays } from './date-range';

/** 04:00 local time. */
export const DEFAULT_DAY_CLOSING_CUTOFF_MINUTE = 240;
export const MIN_DAY_CLOSING_CUTOFF_MINUTE = 0;
export const MAX_DAY_CLOSING_CUTOFF_MINUTE = 480;

type LocalParts = { year: number; month: number; day: number; hour: number; minute: number };

function localParts(at: Date, timeZone: string): LocalParts {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(at);
  const part = (type: Intl.DateTimeFormatPartTypes): number =>
    Number(parts.find((entry) => entry.type === type)?.value ?? '0');
  return {
    year: part('year'),
    month: part('month'),
    day: part('day'),
    hour: part('hour'),
    minute: part('minute'),
  };
}

function pad(value: number, length: number): string {
  return String(value).padStart(length, '0');
}

/**
 * The business date (`YYYY-MM-DD`) an instant belongs to: the restaurant-local calendar date,
 * minus one day when the local time is before the cutoff.
 */
export function businessDateFor(at: Date, timeZone: string, cutoffMinute: number): string {
  const local = localParts(at, timeZone);
  const localDate = `${pad(local.year, 4)}-${pad(local.month, 2)}-${pad(local.day, 2)}`;
  return local.hour * 60 + local.minute < cutoffMinute ? addDays(localDate, -1) : localDate;
}

/** The UTC instant at which `timeZone`'s wall clock reads `date` plus `minutes`. */
function zonedInstant(date: string, minutes: number, timeZone: string): Date {
  const [year, month, day] = date.split('-').map(Number) as [number, number, number];
  const wallAsUtc = Date.UTC(year, month - 1, day, 0, minutes);
  // The zone offset depends on the instant itself (DST), so refine the guess twice.
  let instant = wallAsUtc;
  for (let pass = 0; pass < 2; pass += 1) {
    const local = localParts(new Date(instant), timeZone);
    const localAsUtc = Date.UTC(local.year, local.month - 1, local.day, local.hour, local.minute);
    instant = wallAsUtc - (localAsUtc - instant);
  }
  return new Date(instant);
}

/** Half-open window `[startsAt, endsAt)` of instants that belong to business date `date`. */
export function businessDayWindow(
  date: string,
  timeZone: string,
  cutoffMinute: number,
): { startsAt: Date; endsAt: Date } {
  return {
    startsAt: zonedInstant(date, cutoffMinute, timeZone),
    endsAt: zonedInstant(addDays(date, 1), cutoffMinute, timeZone),
  };
}
