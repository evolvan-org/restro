import { ConflictException } from '@nestjs/common';
import { Prisma, type StockBatch, type StockItem } from '@rms/db';

import type { InventoryWriteContext } from './inventory.repository';

/*
 * The one place stock balances, batches and movements change. Every writer (receipts, opening
 * stock, adjustments, waste, sales) runs inside `InventoryRepository.withWrite` or another
 * transaction holding the restaurant's inventory lock.
 *
 * Invariant: the batches' remaining quantities add up to max(0, current_stock). A sale or waste
 * entry may take more than is on hand (REST-102: short stock never blocks service); the shortfall is
 * a movement without a batch, priced at the average cost, and `current_stock` goes negative. The
 * next stock-in settles that deficit before its batch counts as on hand.
 */

export const Decimal = Prisma.Decimal.clone({ precision: 50 });
export const ZERO = new Decimal(0);
const MAX_STOCK = new Decimal('999999999.999');

export type Inbound = {
  quantity: Prisma.Decimal;
  unitCost: Prisma.Decimal;
  kind: 'OPENING' | 'ADJUSTMENT' | 'RECEIPT';
  reason: string;
  batchNumber: string;
  expiryDate?: Date;
  receiptLineId?: string;
  receiptId?: string;
};

export type Outbound = {
  quantity: Prisma.Decimal;
  reason: string;
  kind: 'ADJUSTMENT' | 'WASTE' | 'SALE';
  /** Take only from this batch (the batch-level "Record waste" in Inventory). */
  batch?: StockBatch;
  /** Let the balance go below zero instead of refusing (waste and sales). */
  allowNegative?: boolean;
  wasteEntryId?: string;
  kotItemId?: string;
  /** SALE only: prep-waste allowance this consumption earns, stored on its first movement. */
  bufferQuantity?: Prisma.Decimal;
};

export type OutboundResult = {
  item: StockItem;
  /** Value removed: batch costs, plus any shortfall at the average cost. */
  cost: Prisma.Decimal;
  batchNumbers: string[];
};

export async function addStock(
  inventory: InventoryWriteContext,
  actorId: string,
  item: StockItem,
  input: Inbound,
): Promise<StockItem> {
  const quantity = new Decimal(input.quantity);
  const current = new Decimal(item.currentStock);
  const balance = quantity.plus(current);
  if (balance.gt(MAX_STOCK))
    throw new ConflictException('The resulting stock balance exceeds the supported range');
  const unitCost = input.unitCost.toDecimalPlaces(8, Decimal.ROUND_HALF_UP);
  // A negative balance was already used up; only what's left over is on hand in the new batch.
  const onHand = current.isNegative() ? Decimal.max(ZERO, balance) : quantity;
  const batch = quantity.gt(0)
    ? await inventory.createBatch({
        stockItemId: item.id,
        quantityReceived: quantity,
        quantityRemaining: onHand,
        unitCost,
        batchNumber: input.batchNumber,
        expiryDate: input.expiryDate,
        receiptLineId: input.receiptLineId,
      })
    : null;
  await inventory.addMovement({
    actorId,
    stockItemId: item.id,
    batchId: batch?.id,
    receiptId: input.receiptId,
    quantity,
    unitCost,
    kind: input.kind,
    reason: input.reason,
  });
  const averageUnitCost =
    balance.lte(0) || current.lte(0)
      ? quantity.gt(0)
        ? unitCost
        : item.averageUnitCost
      : current
          .mul(item.averageUnitCost ?? ZERO)
          .plus(quantity.mul(input.unitCost))
          .div(balance)
          .toDecimalPlaces(8, Decimal.ROUND_HALF_UP);
  return inventory.updateItem(item.id, { currentStock: balance, averageUnitCost });
}

export async function removeStock(
  inventory: InventoryWriteContext,
  actorId: string,
  item: StockItem,
  out: Outbound,
): Promise<OutboundResult> {
  const quantity = new Decimal(out.quantity);
  const { batch } = out;
  if (!out.allowNegative) {
    if (quantity.gt(item.currentStock) || (batch && quantity.gt(batch.quantityRemaining))) {
      throw new ConflictException('Quantity exceeds the stock available');
    }
  }
  const links = {
    ...(out.wasteEntryId && { wasteEntryId: out.wasteEntryId }),
    ...(out.kotItemId && { kotItemId: out.kotItemId }),
  };
  let buffer = out.bufferQuantity;
  const takeBuffer = (): { bufferQuantity?: Prisma.Decimal } => {
    if (!buffer) return {};
    const value = buffer;
    buffer = undefined;
    return { bufferQuantity: value };
  };
  const batches = batch ? [batch] : await inventory.onHandBatches(item.id);
  let remaining = quantity;
  let cost = ZERO;
  const batchNumbers: string[] = [];
  for (const lot of batches) {
    if (remaining.lte(0)) break;
    const used = Decimal.min(remaining, lot.quantityRemaining);
    if (used.lte(0)) continue;
    await inventory.updateBatch(lot.id, new Decimal(lot.quantityRemaining).minus(used));
    await inventory.addMovement({
      actorId,
      stockItemId: item.id,
      batchId: lot.id,
      kind: out.kind,
      reason: out.reason,
      quantity: used.negated(),
      unitCost: lot.unitCost,
      ...links,
      ...takeBuffer(),
    });
    cost = cost.plus(used.mul(lot.unitCost));
    batchNumbers.push(lot.batchNumber);
    remaining = remaining.minus(used);
  }
  if (remaining.gt(0)) {
    if (!out.allowNegative)
      throw new ConflictException('Batch quantities do not reconcile with the stock balance');
    const unitCost = item.averageUnitCost ?? (await inventory.latestBatchCost(item.id));
    await inventory.addMovement({
      actorId,
      stockItemId: item.id,
      kind: out.kind,
      reason: out.reason,
      quantity: remaining.negated(),
      unitCost,
      ...links,
      ...takeBuffer(),
    });
    if (unitCost) cost = cost.plus(remaining.mul(unitCost));
  }
  const updated = await inventory.updateItem(item.id, {
    currentStock: new Decimal(item.currentStock).minus(quantity),
  });
  return { item: updated, cost, batchNumbers };
}
