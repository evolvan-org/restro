import type {
  InventoryBatch,
  InventoryItem,
  InventoryListItem,
  InventoryMovement,
  InventoryPurchase,
  InventoryReceipt,
  InventorySupplier,
  PriceChange,
  SupplyPrice,
} from '@rms/api-contract';
import { supplierPriceDifference } from '@rms/api-contract';
import type {
  InventorySupplier as SupplierRecord,
  InventorySupplierPrice,
  StockItem,
} from '@rms/db';

import type {
  InventoryBatchRecord,
  InventoryMovementRecord,
  InventoryPurchaseRecord,
  InventoryReceiptRecord,
  PricedLineRecord,
} from './inventory.repository';
import { inventorySupplyTerms } from './inventory-supply';

const dateOnly = (date: Date | null): string | null => date?.toISOString().slice(0, 10) ?? null;

export function toInventoryItem(row: StockItem): InventoryItem {
  return {
    id: row.id,
    name: row.name,
    sku: row.sku,
    baseUnit: row.baseUnit,
    reorderLevel: row.reorderLevel.toFixed(),
    currentStock: row.currentStock.toFixed(),
    averageUnitCost: row.averageUnitCost?.toFixed() ?? null,
    openedAt: row.openedAt?.toISOString() ?? null,
    isActive: row.isActive,
    lowStock: row.isActive && row.openedAt !== null && row.currentStock.lte(row.reorderLevel),
    wasteBufferPct: row.wasteBufferPct.toFixed(),
    unitVolumeMl: row.unitVolumeMl?.toFixed() ?? null,
    recountNeeded: row.currentStock.isNegative() || row.recountFlaggedAt !== null,
    storageArea: row.storageArea,
    lossTolerancePct: row.lossTolerancePct?.toFixed() ?? null,
    spotCountUntil: row.spotCountUntil?.toISOString().slice(0, 10) ?? null,
  };
}

export function toInventoryListItem(
  row: StockItem,
  extras: Pick<InventoryListItem, 'expiringSoon' | 'lastSupplier'>,
): InventoryListItem {
  return { ...toInventoryItem(row), ...extras };
}

export function toInventoryBatch(row: InventoryBatchRecord, cutoff: Date): InventoryBatch {
  return {
    id: row.id,
    stockItem: row.stockItem,
    batchNumber: row.batchNumber,
    quantityReceived: row.quantityReceived.toFixed(),
    quantityRemaining: row.quantityRemaining.toFixed(),
    unitCost: row.unitCost.toFixed(),
    expiryDate: dateOnly(row.expiryDate),
    receivedAt: row.receivedAt.toISOString(),
    expired: row.expiryDate !== null && row.expiryDate < cutoff,
  };
}

export function toInventoryMovement(row: InventoryMovementRecord): InventoryMovement {
  return {
    id: row.id,
    stockItem: row.stockItem,
    batchNumber: row.batch?.batchNumber ?? null,
    kind: row.kind,
    quantity: row.quantity.toFixed(),
    unitCost: row.unitCost?.toFixed() ?? null,
    reason: row.reason,
    actorName: row.actor.name,
    receiptId: row.receiptId,
    kotItemId: row.kotItemId,
    createdAt: row.createdAt.toISOString(),
  };
}

export function toInventorySupplier(row: SupplierRecord): InventorySupplier {
  const { id, name, contactName, email, phone, address, gstin, isActive } = row;
  const { creditDays, deliveryDays, paymentDetails } = row;
  return {
    id,
    name,
    contactName,
    email,
    phone,
    address,
    gstin,
    creditDays,
    deliveryDays,
    minimumOrder: row.minimumOrder?.toFixed(2) ?? null,
    paymentDetails,
    isActive,
  };
}

type PriceTerms = Pick<
  InventorySupplierPrice,
  'unitCost' | 'unit' | 'packageQuantity' | 'packageUnit'
>;

export function toSupplyPrice(row: PriceTerms): SupplyPrice {
  return {
    unitCost: row.unitCost.toFixed(),
    unit: row.unit,
    packageSize:
      row.packageQuantity && row.packageUnit
        ? { quantity: row.packageQuantity.toFixed(), unit: row.packageUnit }
        : null,
  };
}

/** The price paid on a receipt line. Older lines have no unit and were priced per base unit. */
export function toPaidPrice(
  line: Omit<PriceTerms, 'unit'> & {
    unit: PriceTerms['unit'] | null;
    stockItem: Pick<StockItem, 'baseUnit'>;
  },
): SupplyPrice {
  const unit = line.unit ?? line.stockItem.baseUnit;
  // Goods can only be received for an ingredient with a base unit, and it never changes.
  if (!unit) throw new Error('A received ingredient has no base unit');
  return toSupplyPrice({ ...line, unit });
}

/** The set price stored on a receipt line when it was received. */
export function toSetPriceAtReceipt(line: PricedLineRecord): SupplyPrice | null {
  if (!line.setUnitCost || !line.setUnit) return null;
  return toSupplyPrice({
    unitCost: line.setUnitCost,
    unit: line.setUnit,
    packageQuantity: line.setPackageQuantity,
    packageUnit: line.setPackageUnit,
  });
}

/** `setPrice` is today's for an open review and the one at delivery for a closed one. */
export function toPriceChange(line: PricedLineRecord, setPrice: SupplyPrice | null): PriceChange {
  const paid = toPaidPrice(line);
  return {
    receiptLineId: line.id,
    receiptNumber: line.receipt.number,
    stockItem: line.stockItem,
    supplier: line.receipt.supplier,
    receivedAt: line.receipt.createdAt.toISOString(),
    setPrice,
    paid,
    difference: setPrice && supplierPriceDifference(setPrice, paid),
    review: line.priceReview ?? 'ACCEPTED',
    reviewedBy: line.priceReviewedBy?.name ?? null,
    reviewedAt: line.priceReviewedAt?.toISOString() ?? null,
  };
}

export function toInventoryPurchase(row: InventoryPurchaseRecord): InventoryPurchase {
  return {
    id: row.id,
    number: row.number,
    supplier: row.supplier,
    status: row.status,
    expectedDate: dateOnly(row.expectedDate),
    notes: row.notes,
    createdAt: row.createdAt.toISOString(),
    lines: row.lines.map((line) => ({
      id: line.id,
      stockItem: line.stockItem,
      quantity: line.quantity.toFixed(),
      quantityReceived: line.quantityReceived.toFixed(),
      quantityRemaining: line.quantity.minus(line.quantityReceived).toFixed(),
      unitCost: line.unitCost.toFixed(),
      ...inventorySupplyTerms(line),
    })),
  };
}

export function toInventoryReceipt(row: InventoryReceiptRecord): InventoryReceipt {
  return {
    id: row.id,
    number: row.number,
    supplier: row.supplier,
    purchaseOrder: row.purchaseOrder,
    notes: row.notes,
    supplierInvoiceNumber: row.supplierInvoiceNumber,
    supplierInvoiceDate: dateOnly(row.supplierInvoiceDate),
    invoiceTotal: row.invoiceTotal?.toFixed(2) ?? null,
    createdAt: row.createdAt.toISOString(),
    lines: row.lines.map((line) => ({
      id: line.id,
      stockItem: line.stockItem,
      purchaseOrderLineId: line.purchaseOrderLineId,
      quantity: line.quantity.toFixed(),
      unitCost: line.unitCost.toFixed(),
      ...inventorySupplyTerms(line),
      batchNumber: line.batchNumber,
      expiryDate: dateOnly(line.expiryDate),
    })),
  };
}
