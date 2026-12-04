import type {
  StockCountLine,
  StockCountSheet,
  StockCountSheetItem,
  StockCountSummary,
} from '@rms/api-contract';

import type {
  SheetItemRecord,
  StockCountLineRecord,
  StockCountRecord,
} from './stock-counts.repository';

export function toStockCountSummary(row: StockCountRecord): StockCountSummary {
  return {
    id: row.id,
    number: row.number,
    status: row.status,
    blind: row.blind,
    spot: row.stockItemIds.length > 0,
    note: row.note,
    startedBy: row.startedBy,
    startedAt: row.createdAt.toISOString(),
    submittedBy: row.submittedBy,
    submittedAt: row.submittedAt?.toISOString() ?? null,
    appliedBy: row.appliedBy,
    appliedAt: row.appliedAt?.toISOString() ?? null,
    countedItems: row._count.lines,
  };
}

export function toStockCountLine(row: StockCountLineRecord): StockCountLine {
  return {
    countedQuantity: row.countedQuantity.toFixed(),
    enteredQuantity: row.enteredQuantity.toFixed(),
    enteredUnit: row.enteredUnit,
    source: row.source,
    countedBy: row.countedBy,
    countedAt: row.countedAt.toISOString(),
    systemQuantity: row.systemQuantity?.toFixed() ?? null,
    difference: row.systemQuantity ? row.countedQuantity.minus(row.systemQuantity).toFixed() : null,
  };
}

/** Can "Fill with expected" take this item: never counted, not counted yet here, and trusted. */
export function canAssume(
  item: Pick<SheetItemRecord, 'id' | 'currentStock' | 'recountFlaggedAt'>,
  counted: ReadonlySet<string>,
  countedBefore: ReadonlySet<string>,
): boolean {
  return (
    !counted.has(item.id) &&
    !countedBefore.has(item.id) &&
    !item.currentStock.isNegative() &&
    item.recountFlaggedAt === null
  );
}

/**
 * The count sheet: items grouped by storage area (named areas A–Z, then "not set"), and within an
 * area the ingredients due a spot count first. The expected quantity stays hidden while a blind
 * count is open; once submitted it is the snapshot taken for each counted line.
 */
export function toStockCountSheet(
  count: StockCountRecord,
  items: readonly SheetItemRecord[],
  lines: readonly StockCountLineRecord[],
  today: string,
  /** Ingredients counted in an earlier submitted count (only looked up for an open count). */
  countedBefore: ReadonlySet<string> = new Set(),
): StockCountSheet {
  const byItem = new Map(lines.map((line) => [line.stockItemId, line]));
  const open = count.status === 'DRAFT';
  const areas = new Map<string | null, StockCountSheetItem[]>();
  for (const item of items) {
    if (!item.baseUnit) continue;
    const line = byItem.get(item.id);
    const dueToday = item.spotCountUntil
      ? item.spotCountUntil.toISOString().slice(0, 10) >= today
      : false;
    const expectedQuantity = open
      ? count.blind
        ? null
        : item.currentStock.toFixed()
      : (line?.systemQuantity?.toFixed() ?? null);
    const area = item.storageArea?.trim() || null;
    const list = areas.get(area) ?? [];
    list.push({
      stockItemId: item.id,
      name: item.name,
      baseUnit: item.baseUnit,
      unitVolumeMl: item.unitVolumeMl?.toFixed() ?? null,
      dueToday,
      recountNeeded: item.currentStock.isNegative() || item.recountFlaggedAt !== null,
      firstCount: open && !countedBefore.has(item.id),
      expectedQuantity,
      line: line ? toStockCountLine(line) : null,
    });
    areas.set(area, list);
  }
  const names = [...areas.keys()].sort((a, b) =>
    a === null ? 1 : b === null ? -1 : a.localeCompare(b),
  );
  return {
    ...toStockCountSummary(count),
    areas: names.map((name) => ({
      name,
      items: (areas.get(name) ?? []).sort(
        (a, b) => Number(b.dueToday) - Number(a.dueToday) || a.name.localeCompare(b.name),
      ),
    })),
    totalItems: [...areas.values()].reduce((sum, list) => sum + list.length, 0),
  };
}
