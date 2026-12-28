import type { BillingInterval } from '@rms/entitlements';
import { addDays, businessDateFor, businessDayWindow } from '@rms/shared';

/** Full days to pay after the day the invoice comes: one from the 25th can be paid on the 1st. */
const DAYS_TO_PAY = 7;

/**
 * Shortened periods for testing a whole billing cycle in minutes (`BILLING_MONTH`,
 * `INVOICE_DUE_PERIOD`, and `TRIAL_PERIOD` for the trial). Set once at startup and refused in production.
 */
interface TestTerms {
  monthMs: number | null;
  dueMs: number | null;
  shortTrial?: boolean;
}
let testTerms: TestTerms = { monthMs: null, dueMs: null };

export function configureTestTerms(terms: TestTerms): void {
  testTerms = terms;
}

export function usesTestTerms(): boolean {
  return testTerms.monthMs !== null || testTerms.dueMs !== null || testTerms.shortTrial === true;
}

/** With a shortened time to pay, the only "due soon" reminder comes halfway. Null in real use. */
export function testDueReminderAt(dueAt: Date): Date | null {
  return testTerms.dueMs === null ? null : new Date(dueAt.getTime() - testTerms.dueMs / 2);
}

/** A shortened time to pay locks to the second instead of when the business day closes. */
export function locksExactly(): boolean {
  return testTerms.dueMs !== null;
}

export function localDate(at: Date, timezone: string): string {
  return businessDateFor(at, timezone, 0);
}

function startOfLocalDate(date: string, timezone: string): Date {
  return businessDayWindow(date, timezone, 0).startsAt;
}

/** Midnight, local time, `days` days after the day `at` falls on. */
export function startOfDayAfter(at: Date, days: number, timezone: string): Date {
  return startOfLocalDate(addDays(localDate(at, timezone), days), timezone);
}

export function dayOfMonth(at: Date, timezone: string): number {
  return Number(localDate(at, timezone).slice(8));
}

/** The end of the last day to pay for the term that starts when the previous one ended. */
export function paymentDueAt(termEnded: Date, timezone: string): Date {
  return testTerms.dueMs === null
    ? startOfDayAfter(termEnded, DAYS_TO_PAY + 1, timezone)
    : new Date(termEnded.getTime() + testTerms.dueMs);
}

/**
 * One term later at the same local time, on the restaurant's billing day. A shorter month uses its
 * last day and the next one goes back: 31 Jan, 28 Feb, 31 Mar.
 */
export function endOfTerm(
  start: Date,
  interval: BillingInterval,
  { timezone, billingDay }: { timezone: string; billingDay: number | null },
): Date {
  const months = interval === 'ANNUAL' ? 12 : 1;
  if (testTerms.monthMs !== null) return new Date(start.getTime() + testTerms.monthMs * months);

  const date = localDate(start, timezone);
  const [year, month, day] = date.split('-').map(Number) as [number, number, number];
  const clamp = (y: number, m: number, d: number): number =>
    Math.min(d, new Date(Date.UTC(y, m, 0)).getUTCDate());
  // A term that doesn't start on the billing day (a plan bought afresh) sets its own.
  const anchor = billingDay !== null && clamp(year, month, billingDay) === day ? billingDay : day;
  const target = new Date(Date.UTC(year, month - 1 + months, 1));
  const [endYear, endMonth] = [target.getUTCFullYear(), target.getUTCMonth() + 1];
  target.setUTCDate(clamp(endYear, endMonth, anchor));
  const timeOfDay = start.getTime() - startOfLocalDate(date, timezone).getTime();
  return new Date(
    startOfLocalDate(target.toISOString().slice(0, 10), timezone).getTime() + timeOfDay,
  );
}
