import {
  bottleVolumeLabel,
  type InventoryBatch,
  type InventoryItem,
  type InventoryItemStatusFilter,
  type InventoryListItem,
  type InventoryMovement,
} from '@rms/api-contract';

import { formatAmount } from '@/lib/format';

/** One status per ingredient, in today's order (REST-153 keeps it; expiring is a separate tag). */
export type ItemStatus = 'archived' | 'setup' | 'opening' | 'recount' | 'low' | 'ok';

export function itemStatus(item: InventoryItem): ItemStatus {
  if (!item.isActive) return 'archived';
  if (!item.baseUnit) return 'setup';
  if (!item.openedAt) return 'opening';
  if (item.recountNeeded) return 'recount';
  if (item.lowStock) return 'low';
  return 'ok';
}

/** Label, chip classes and stock-bar colour per status (low = amber, ok = green, recount = red). */
export const STATUS_META: Record<ItemStatus, { label: string; chip: string; bar: string }> = {
  archived: { label: 'Archived', chip: 'bg-muted text-muted-foreground', bar: 'bg-border' },
  setup: { label: 'Needs setup', chip: 'bg-secondary text-muted-foreground', bar: 'bg-border' },
  opening: {
    label: 'Opening count due',
    chip: 'bg-secondary text-muted-foreground',
    bar: 'bg-border',
  },
  recount: { label: 'Recount needed', chip: 'bg-red-100 text-red-800', bar: 'bg-red-600' },
  low: { label: 'Low stock', chip: 'bg-amber-100 text-amber-900', bar: 'bg-amber-600' },
  ok: { label: 'In stock', chip: 'bg-green-100 text-green-800', bar: 'bg-green-600' },
};
export const EXPIRING_CHIP = 'bg-orange-100 text-orange-800';

/** The list's status chips, each backed by the API's status filter of the same meaning. */
export const ITEM_FILTERS: readonly { value: InventoryItemStatusFilter; label: string }[] = [
  { value: 'ACTIVE', label: 'All' },
  { value: 'LOW_STOCK', label: 'Low stock' },
  { value: 'EXPIRING', label: 'Expiring' },
  { value: 'RECOUNT', label: 'Recount' },
  { value: 'NEEDS_SETUP', label: 'Needs setup' },
  { value: 'ARCHIVED', label: 'Archived' },
];

export type PrimaryAction = 'restore' | 'setup' | 'opening' | 'recount' | 'waste' | 'purchase';

/** The detail panel's main button follows what the ingredient needs most. */
export function primaryAction(item: InventoryListItem): PrimaryAction {
  switch (itemStatus(item)) {
    case 'archived':
      return 'restore';
    case 'setup':
      return 'setup';
    case 'opening':
      return 'opening';
    case 'recount':
      return 'recount';
    default:
      return item.expiringSoon ? 'waste' : 'purchase';
  }
}

export const PRIMARY_LABELS: Record<PrimaryAction, string> = {
  restore: 'Restore ingredient',
  setup: 'Set up ingredient',
  opening: 'Record opening count',
  recount: 'Recount now',
  waste: 'Log as waste',
  purchase: 'Create purchase order',
};

/** Stock bar fill: on hand against twice the reorder level, so the reorder level sits halfway. */
export function stockBarPercent(item: InventoryItem): number {
  const reorder = Number(item.reorderLevel);
  const onHand = Number(item.currentStock);
  if (!item.openedAt || reorder <= 0) return onHand > 0 ? 100 : 0;
  return Math.max(0, Math.min(100, Math.round((onHand / (reorder * 2)) * 100)));
}

/** Short decimal text: at most 3 places, no trailing zeros. */
export function trimQuantity(value: number): string {
  return Number(value.toFixed(3)).toString();
}

/** How far stock is below the reorder level, or null when it is not. */
export function shortfall(item: InventoryItem): string | null {
  if (!item.openedAt) return null;
  const gap = Number(item.reorderLevel) - Number(item.currentStock);
  return gap > 0 ? trimQuantity(gap) : null;
}

/** On hand × average unit cost, formatted; null when either is unknown. */
export function stockValue(item: InventoryItem): string | null {
  if (!item.openedAt || item.averageUnitCost === null) return null;
  const value = Math.max(0, Number(item.currentStock)) * Number(item.averageUnitCost);
  return formatAmount(value.toFixed(2), 'INR');
}

export function formatCost(amount: string | null): string | null {
  return amount === null ? null : formatAmount(amount, 'INR');
}

const unitShort = { G: 'g', ML: 'mL', UNIT: 'units' } as const;

export function quantityText(quantity: string | number, unit: InventoryItem['baseUnit']): string {
  const text = typeof quantity === 'number' ? trimQuantity(quantity) : quantity;
  return unit ? `${text} ${unitShort[unit]}` : text;
}

/**
 * On-hand stock as shown in lists: a liquid stocked in ml with a bottle size reads in bottles + ml
 * ("3 bottles + 60 ml", REST-158); anything else as `quantityText`.
 */
export function stockText(
  item: Pick<InventoryItem, 'currentStock' | 'baseUnit' | 'unitVolumeMl'>,
): string {
  if (item.baseUnit === 'ML' && item.unitVolumeMl && Number(item.unitVolumeMl) > 0) {
    return bottleVolumeLabel(Number(item.currentStock), Number(item.unitVolumeMl));
  }
  return quantityText(item.currentStock, item.baseUnit);
}

export type ItemAlert = { tone: 'low' | 'expiring' | 'recount' | 'setup'; text: string };

/** The banner for what needs attention, most urgent first; null when nothing does. */
export function alertFor(
  item: InventoryListItem,
  earliestBatch?: Pick<InventoryBatch, 'batchNumber' | 'expiryDate' | 'expired'>,
): ItemAlert | null {
  const status = itemStatus(item);
  if (status === 'archived') return null;
  if (status === 'setup') {
    return {
      tone: 'setup',
      text: 'Set a base unit and record an opening count to start tracking this ingredient.',
    };
  }
  if (status === 'opening') {
    return {
      tone: 'setup',
      text: 'Record an opening count to start tracking stock for this ingredient.',
    };
  }
  if (status === 'recount') {
    return {
      tone: 'recount',
      text:
        Number(item.currentStock) < 0
          ? 'Stock went below zero. Count it again and post an adjustment to clear the flag.'
          : 'A waste entry was disputed. Count it again and post an adjustment to clear the flag.',
    };
  }
  if (item.expiringSoon) {
    const batch = earliestBatch?.expiryDate
      ? ` Batch ${earliestBatch.batchNumber} ${earliestBatch.expired ? 'expired on' : 'expires on'} ${earliestBatch.expiryDate}.`
      : '';
    return {
      tone: 'expiring',
      text: `Stock is expiring soon.${batch} Use it first or log it as waste.`,
    };
  }
  const short = shortfall(item);
  if (status === 'low') {
    return {
      tone: 'low',
      text: short
        ? `Below reorder level by ${quantityText(short, item.baseUnit)}.`
        : 'At the reorder level.',
    };
  }
  return null;
}

export const ALERT_TONE: Record<ItemAlert['tone'], string> = {
  low: 'bg-amber-100 text-amber-900',
  expiring: EXPIRING_CHIP,
  recount: 'bg-red-100 text-red-800',
  setup: 'bg-secondary text-foreground',
};

export const MOVEMENT_LABELS: Record<InventoryMovement['kind'], string> = {
  OPENING: 'Opening count',
  ADJUSTMENT: 'Adjustment',
  RECEIPT: 'Receipt',
  WASTE: 'Waste',
  USAGE: 'Recipe usage',
  SALE: 'Sale',
  SALE_REVERSAL: 'Sale reversed',
};

export const MOVEMENT_TONE: Record<InventoryMovement['kind'], string> = {
  OPENING: 'bg-amber-100 text-amber-900',
  ADJUSTMENT: 'bg-indigo-100 text-indigo-800',
  RECEIPT: 'bg-green-100 text-green-800',
  WASTE: 'bg-red-100 text-red-800',
  USAGE: 'bg-secondary text-muted-foreground',
  SALE: 'bg-secondary text-muted-foreground',
  SALE_REVERSAL: 'bg-secondary text-muted-foreground',
};
