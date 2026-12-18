import { ConflictException } from '@nestjs/common';
import { API_ERROR_CODES } from '@rms/api-contract';
import type { Prisma } from '@rms/db';
import { addDays, businessDateFor } from '@rms/shared';

/** `YYYY-MM-DD` to the UTC-midnight `Date` Prisma stores in a `@db.Date` column. */
export function toDateOnly(date: string): Date {
  return new Date(`${date}T00:00:00.000Z`);
}

/** A `@db.Date` value back to `YYYY-MM-DD`. */
export function fromDateOnly(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/**
 * The business date a new order, bill or payment at `at` belongs to (REST-131): the local date
 * minus the restaurant's cutoff, but never on or before the latest closed day, so a new row can't
 * land on a locked day (for example when a manager closes early, or the cutoff is moved later).
 */
export async function resolveBusinessDate(
  tx: Prisma.TransactionClient,
  restaurantId: string,
  at: Date,
): Promise<string> {
  const [restaurant, latestClosed] = await Promise.all([
    tx.restaurant.findUnique({
      where: { id: restaurantId },
      select: { timezone: true, dayClosingCutoffMinute: true },
    }),
    tx.dayClosing.findFirst({
      where: { restaurantId, status: 'CLOSED' },
      orderBy: { businessDate: 'desc' },
      select: { businessDate: true },
    }),
  ]);
  if (!restaurant) throw new Error(`Restaurant ${restaurantId} not found`);
  const computed = businessDateFor(at, restaurant.timezone, restaurant.dayClosingCutoffMinute);
  if (!latestClosed) return computed;
  const earliestOpen = addDays(fromDateOnly(latestClosed.businessDate), 1);
  return computed < earliestOpen ? earliestOpen : computed;
}

/** Rejects changes to a row dated on a closed business day (409 `BUSINESS_DAY_CLOSED`). */
export async function assertBusinessDayOpen(
  tx: Prisma.TransactionClient,
  restaurantId: string,
  businessDate: Date,
): Promise<void> {
  const closed = await tx.dayClosing.findFirst({
    where: { restaurantId, businessDate, status: 'CLOSED' },
    select: { id: true },
  });
  if (!closed) return;
  throw new ConflictException({
    message: 'This business day is closed. Ask the owner to reopen it to make changes.',
    error: 'Conflict',
    code: API_ERROR_CODES.BUSINESS_DAY_CLOSED,
  });
}
