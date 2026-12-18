import type { Prisma } from '@rms/db';

/**
 * Locks the parties staff have SEATED at a table. Call it BEFORE locking the table row: every
 * opening path locks reservation → table → order, and taking them in a different order risks a
 * deadlock. Call the returned `resolve` once the table is locked. It re-reads which parties are
 * seated there now, because walk-ins are created under the table lock.
 */
export async function lockSeatedParties(
  tx: Prisma.TransactionClient,
  restaurantId: string,
  tableId: string,
): Promise<{ resolve: () => Promise<string[]> }> {
  await tx.$queryRaw`
    SELECT id FROM reservations
    WHERE restaurant_id = ${restaurantId}::uuid AND table_id = ${tableId}::uuid AND status = 'SEATED'
    ORDER BY id
    FOR UPDATE
  `;
  return {
    resolve: async () =>
      (
        await tx.reservation.findMany({
          where: { restaurantId, tableId, status: 'SEATED' },
          select: { id: true },
          orderBy: { id: 'asc' },
        })
      ).map((row) => row.id),
  };
}
