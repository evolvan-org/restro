import { Prisma } from '@rms/db';

import type { InventoryWriteContext } from './inventory.repository';
import { Decimal, ZERO } from './stock-ledger';

/**
 * The part of a KOT line's sales deduction that belongs to some voided units (REST-115), one share
 * per SALE movement (batch), pro rata to `voided / lineQuantity` and rounded to the stored 3 places.
 */
export type SaleShare = {
  stockItemId: string;
  batchId: string | null;
  unitCost: Prisma.Decimal | null;
  /** Positive base quantity (g, ml, unit). */
  quantity: Prisma.Decimal;
  /** Positive share of the buffer allowance that sale earned. */
  bufferQuantity: Prisma.Decimal;
};

/** Latest batch first, so "put back" refills the batches the sale emptied last. */
export async function saleShares(
  tx: Prisma.TransactionClient,
  restaurantId: string,
  kotItemId: string,
  voided: number,
  lineQuantity: number,
): Promise<SaleShare[]> {
  if (voided <= 0 || lineQuantity <= 0) return [];
  const movements = await tx.stockMovement.findMany({
    where: { restaurantId, kotItemId, kind: 'SALE' },
    select: {
      stockItemId: true,
      batchId: true,
      unitCost: true,
      quantity: true,
      bufferQuantity: true,
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  });
  const fraction = new Decimal(voided).div(lineQuantity);
  return movements
    .map((movement) => ({
      stockItemId: movement.stockItemId,
      batchId: movement.batchId,
      unitCost: movement.unitCost,
      quantity: new Decimal(movement.quantity)
        .abs()
        .mul(fraction)
        .toDecimalPlaces(3, Decimal.ROUND_HALF_UP),
      bufferQuantity: new Decimal(movement.bufferQuantity ?? 0)
        .mul(fraction)
        .toDecimalPlaces(3, Decimal.ROUND_HALF_UP),
    }))
    .filter((share) => share.quantity.gt(0));
}

/** Value of the shares at the sale's own batch costs. */
export function sharesCost(shares: readonly SaleShare[]): Prisma.Decimal {
  return shares.reduce((sum, share) => sum.plus(share.quantity.mul(share.unitCost ?? ZERO)), ZERO);
}

/**
 * "Not cooked, put stock back": gives the shares back to stock with `SALE_REVERSAL` movements at the
 * sale's cost. A batch is refilled only up to what the new balance leaves on hand, so batches keep
 * adding up to max(0, current_stock) (a negative balance is settled first).
 */
export async function returnSaleToStock(
  inventory: InventoryWriteContext,
  actorId: string,
  shares: readonly SaleShare[],
  kotItemId: string,
  reason: string,
): Promise<void> {
  for (const share of shares) {
    const item = await inventory.item(share.stockItemId);
    if (!item) continue;
    const balance = new Decimal(item.currentStock).plus(share.quantity);
    let batchId: string | null = null;
    if (share.batchId) {
      const batch = await inventory.batch(share.batchId);
      const onHand = (await inventory.onHandBatches(item.id)).reduce(
        (sum, lot) => sum.plus(lot.quantityRemaining),
        ZERO,
      );
      const room = Decimal.max(ZERO, Decimal.max(ZERO, balance).minus(onHand));
      const refill = Decimal.min(share.quantity, room);
      if (batch && refill.gt(0)) {
        await inventory.updateBatch(batch.id, new Decimal(batch.quantityRemaining).plus(refill));
        batchId = batch.id;
      }
    }
    await inventory.addMovement({
      actorId,
      stockItemId: item.id,
      batchId,
      kotItemId,
      kind: 'SALE_REVERSAL',
      reason,
      quantity: share.quantity,
      unitCost: share.unitCost,
      ...(share.bufferQuantity.gt(0) && { bufferQuantity: share.bufferQuantity.negated() }),
    });
    await inventory.updateItem(item.id, { currentStock: balance });
  }
}

/**
 * "Log as waste" for a dish the sale already deducted: each share moves from sales to waste
 * (`SALE_REVERSAL +q`, `WASTE −q`, same batch and cost). Stock and batches don't change, so nothing
 * is deducted twice.
 */
export async function moveSaleToWaste(
  inventory: InventoryWriteContext,
  actorId: string,
  shares: readonly SaleShare[],
  links: { kotItemId: string; wasteEntryId: string },
  reasons: { reversal: string; waste: string },
): Promise<void> {
  for (const share of shares) {
    const common = {
      actorId,
      stockItemId: share.stockItemId,
      batchId: share.batchId,
      unitCost: share.unitCost,
    };
    await inventory.addMovement({
      ...common,
      kotItemId: links.kotItemId,
      kind: 'SALE_REVERSAL',
      reason: reasons.reversal,
      quantity: share.quantity,
      ...(share.bufferQuantity.gt(0) && { bufferQuantity: share.bufferQuantity.negated() }),
    });
    await inventory.addMovement({
      ...common,
      wasteEntryId: links.wasteEntryId,
      kind: 'WASTE',
      reason: reasons.waste,
      quantity: share.quantity.negated(),
    });
  }
}
