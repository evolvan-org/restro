import { ConflictException } from '@nestjs/common';
import type { Prisma } from '@rms/db';

export type LockedOrderLifecycle = { id: string; tableId: string; reservationId: string | null };

/**
 * An order's reservation link changed between reading it and locking it. The transaction has
 * already locked the table and order, so it can't go back for the reservation lock without breaking
 * the reservation → table → order order. Roll back and rerun the transaction from the start:
 * `retryOnOrderLifecycleChange` does that. A 409 if it still happens after the retries.
 */
export class OrderLifecycleChangedError extends ConflictException {
  constructor() {
    super('The order changed while it was being saved. Try again.');
  }
}

/**
 * Acquire lifecycle locks before any order/bill lock, in the order reservation → table → order. An
 * order's table never changes. Its reservation link can change once, from null to the seated party,
 * when that party is attached to the open visit (always under that table's lock). If the link
 * changed while we waited, throws `OrderLifecycleChangedError`; it never re-locks in this
 * transaction, since that would ask for a reservation lock while holding the table and order locks.
 */
export async function lockOrderLifecycle(
  tx: Prisma.TransactionClient,
  restaurantId: string,
  orderId: string,
): Promise<LockedOrderLifecycle | null> {
  const candidate = await tx.order.findFirst({
    where: { id: orderId, restaurantId },
    select: { id: true, tableId: true, reservationId: true },
  });
  if (!candidate) return null;
  if (candidate.reservationId) {
    await tx.$queryRaw`SELECT id FROM reservations WHERE id = ${candidate.reservationId}::uuid AND restaurant_id = ${restaurantId}::uuid FOR UPDATE`;
  }
  await tx.$queryRaw`SELECT id FROM restaurant_tables WHERE id = ${candidate.tableId}::uuid AND restaurant_id = ${restaurantId}::uuid FOR UPDATE`;
  await tx.$queryRaw`SELECT id FROM orders WHERE id = ${orderId}::uuid AND restaurant_id = ${restaurantId}::uuid FOR UPDATE`;
  const locked = await tx.order.findFirst({
    where: { id: orderId, restaurantId },
    select: { id: true, tableId: true, reservationId: true },
  });
  if (!locked) return null;
  if (locked.tableId !== candidate.tableId || locked.reservationId !== candidate.reservationId) {
    throw new OrderLifecycleChangedError();
  }
  return locked;
}

/**
 * Runs `transaction` (which must open its own, fresh transaction) again when it fails with
 * `OrderLifecycleChangedError`. One retry is normally enough: a link only changes once.
 */
export async function retryOnOrderLifecycleChange<T>(
  transaction: () => Promise<T>,
  attempts = 3,
): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await transaction();
    } catch (error) {
      if (!(error instanceof OrderLifecycleChangedError) || attempt >= attempts) throw error;
    }
  }
}

/** Prevent a staff settlement and a QR share collection from both recording the same balance. */
export async function lockRestaurantPayments(
  tx: Prisma.TransactionClient,
  restaurantId: string,
): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'payments:' + restaurantId}, 0))`;
}
