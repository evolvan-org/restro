import type { WasteEntry } from '@rms/api-contract';

import type { WasteEntryRecord } from './waste.repository';

const UNIT_LABEL: Record<NonNullable<WasteEntry['unit']>, string> = {
  G: 'g',
  KG: 'kg',
  ML: 'ml',
  L: 'L',
  UNIT: 'units',
};

const trimDecimal = (value: string): string =>
  value.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');

/** "6 kg", "2 portions", "1 Half portion". */
export function describeQuantity(
  entry: Pick<WasteEntry, 'quantity' | 'unit' | 'variantName'>,
): string {
  const quantity = trimDecimal(entry.quantity);
  if (entry.unit) return `${quantity} ${UNIT_LABEL[entry.unit]}`;
  const portion = Number(quantity) === 1 ? 'portion' : 'portions';
  return entry.variantName
    ? `${quantity} ${entry.variantName} ${portion}`
    : `${quantity} ${portion}`;
}

export function toWasteEntry(record: WasteEntryRecord): WasteEntry {
  return {
    id: record.id,
    subject: record.subject,
    itemName: record.itemName,
    menuItemId: record.menuItemId,
    stockItemId: record.stockItemId,
    variantName: record.variantName,
    quantity: record.quantity.toFixed(),
    unit: record.unit,
    station: record.station,
    reason: { id: record.reasonId, name: record.reasonName },
    cost: record.cost.toFixed(2),
    countedCost: record.countedCost.toFixed(2),
    status: record.status,
    escalation: record.escalation,
    note: record.note,
    hasPhoto: record.photoMimeType !== null,
    loggedBy: record.loggedBy,
    reviewedBy: record.reviewedBy,
    reviewedAt: record.reviewedAt?.toISOString() ?? null,
    disputeReason: record.disputeReason,
    reviewNote: record.reviewNote,
    localDay: record.localDay.toISOString().slice(0, 10),
    createdAt: record.createdAt.toISOString(),
    lines: record.lines.map((line) => ({
      stockItemId: line.stockItemId,
      name: line.stockItem.name,
      baseUnit: line.stockItem.baseUnit,
      quantity: line.quantity.toFixed(),
      cost: line.cost.toFixed(2),
      coveredQuantity: line.coveredQuantity.toFixed(),
      coveredCost: line.coveredCost.toFixed(2),
      batchNumbers: line.batchNumbers,
      stockAfter: line.stockAfter.toFixed(),
    })),
  };
}
