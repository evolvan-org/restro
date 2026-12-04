import type { Prisma } from '@rms/db';

export type LockedOrderLifecycle = { id: string; tableId: string; reservationId: string | null };

/**
 * Acquire lifecycle locks before any order/bill lock. An order's table never changes. Its
 * reservation link can change once, from null to the seated party, when that party is attached to
 * the open visit (always under that table's lock). If a link appears while we wait, we lock again,
 * this time including the reservation.
 */
export async function lockOrderLifecycle(
  tx: Prisma.TransactionClient,
  restaurantId: string,
  orderId: string,
): Promise<LockedOrderLifecycle | null> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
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
      where: {
        id: orderId,
        restaurantId,
        tableId: candidate.tableId,
        reservationId: candidate.reservationId,
      },
      select: { id: true, tableId: true, reservationId: true },
    });
    if (locked) return locked;
  }
  return null;
}

/** Prevent a staff settlement and a QR share collection from both recording the same balance. */
export async function lockRestaurantPayments(
  tx: Prisma.TransactionClient,
  restaurantId: string,
): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'payments:' + restaurantId}, 0))`;
}
