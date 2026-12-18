import { INVENTORY_EXPIRING_DAYS, type InventoryItemStatusFilter } from '@rms/api-contract';
import type { Prisma } from '@rms/db';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Last expiry date (inclusive) that makes a batch "expiring", from the restaurant's local day. */
export function expiringBy(localDay: Date): Date {
  return new Date(localDay.getTime() + INVENTORY_EXPIRING_DAYS * DAY_MS);
}

/** The stock item filter for one status chip of the ingredient list. */
export function itemStatusWhere(
  status: InventoryItemStatusFilter,
  expiringByDate: Date,
  reorderLevel: Prisma.FieldRef<'StockItem', 'Decimal'>,
): Prisma.StockItemWhereInput {
  switch (status) {
    case 'ARCHIVED':
      return { isActive: false };
    case 'ACTIVE':
      return { isActive: true };
    case 'LOW_STOCK':
      return { isActive: true, openedAt: { not: null }, currentStock: { lte: reorderLevel } };
    case 'EXPIRING':
      return {
        isActive: true,
        batches: {
          some: { quantityRemaining: { gt: 0 }, expiryDate: { not: null, lte: expiringByDate } },
        },
      };
    case 'RECOUNT':
      return {
        isActive: true,
        OR: [{ currentStock: { lt: 0 } }, { recountFlaggedAt: { not: null } }],
      };
    case 'NEEDS_SETUP':
      return { isActive: true, baseUnit: null };
  }
}
