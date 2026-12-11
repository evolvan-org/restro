import type { KotStatus } from '@rms/db';

/** Kitchen stages, earliest first: units are taken from the earliest stage. */
const STAGE_RANK: Record<KotStatus, number> = { PENDING: 0, PREPARING: 1, READY: 2, COMPLETED: 3 };

export type AllocationLine = {
  /** Units ordered (unsent voids lower it). */
  quantity: number;
  /** Sent units voided so far. */
  voidedQuantity: number;
  /** Units that have been put on a ticket. */
  sentQuantity: number;
  /** Combo components (per unit of the line); empty for a plain dish. */
  components: readonly { menuItemId: string; quantity: number }[];
};

export type AllocationKotItem = {
  id: string;
  kotId: string;
  status: KotStatus;
  quantity: number;
  voidedQuantity: number;
  componentMenuItemId: string | null;
  createdAt: Date;
};

export type AllocationPart = {
  kotItemId: string;
  kotId: string;
  status: KotStatus;
  quantity: number;
};

export type Allocation = {
  /** Order-line units voided in total. */
  units: number;
  /** Of those, units never sent. */
  unsentUnits: number;
  /** Of those, sent units (the order line's voided_quantity grows by this). */
  sentUnits: number;
  /** KOT-line quantities voided (combo components count their own units). */
  parts: AllocationPart[];
  /** True when any part sits on a ticket the kitchen has started. */
  touchesStartedTicket: boolean;
  /**
   * Order-line units the kitchen had started (REST-151: only these can stay on the bill). A combo
   * unit counts as started when any of its components is.
   */
  startedUnits: number;
};

export type AllocationError =
  'NOTHING_TO_VOID' | 'TOO_MANY' | 'KOT_ITEM_NOT_ON_LINE' | 'COMBO_NEEDS_LINE' | 'INCONSISTENT';

export class VoidAllocationError extends Error {
  constructor(readonly code: AllocationError) {
    super(code);
    this.name = 'VoidAllocationError';
  }
}

/**
 * Picks which units a void takes (REST-115 Flow B): unsent units first, then units on pending
 * tickets, then started ones (earliest stage, then oldest ticket). A combo voids its components in
 * step, each at its own per-unit quantity. Pure: no I/O, no clock.
 */
export function allocateVoid(
  line: AllocationLine,
  kotItems: readonly AllocationKotItem[],
  request: { quantity?: number; kotItemId?: string },
): Allocation {
  const active = line.quantity - line.voidedQuantity;
  if (active <= 0) throw new VoidAllocationError('NOTHING_TO_VOID');
  const isCombo = line.components.length > 0;

  if (request.kotItemId) {
    if (isCombo) throw new VoidAllocationError('COMBO_NEEDS_LINE');
    const target = kotItems.find((item) => item.id === request.kotItemId);
    if (!target) throw new VoidAllocationError('KOT_ITEM_NOT_ON_LINE');
    const available = target.quantity - target.voidedQuantity;
    const units = request.quantity ?? available;
    if (units <= 0 || available <= 0) throw new VoidAllocationError('NOTHING_TO_VOID');
    if (units > available) throw new VoidAllocationError('TOO_MANY');
    return {
      units,
      unsentUnits: 0,
      sentUnits: units,
      parts: [
        { kotItemId: target.id, kotId: target.kotId, status: target.status, quantity: units },
      ],
      touchesStartedTicket: target.status !== 'PENDING',
      startedUnits: target.status !== 'PENDING' ? units : 0,
    };
  }

  const units = request.quantity ?? active;
  if (units > active) throw new VoidAllocationError('TOO_MANY');
  const unsent = Math.max(0, line.quantity - line.sentQuantity);
  const unsentUnits = Math.min(units, unsent);
  const sentUnits = units - unsentUnits;
  const parts: AllocationPart[] = [];
  let startedUnits = 0;

  if (sentUnits > 0) {
    const groups = new Map<string, AllocationKotItem[]>();
    for (const item of kotItems) {
      const key = isCombo ? (item.componentMenuItemId ?? '') : '';
      groups.set(key, [...(groups.get(key) ?? []), item]);
    }
    if (groups.size === 0) throw new VoidAllocationError('INCONSISTENT');
    for (const [key, items] of groups) {
      const perUnit = isCombo
        ? (line.components.find((component) => component.menuItemId === key)?.quantity ?? 1)
        : 1;
      let need = sentUnits * perUnit;
      let started = 0;
      const ordered = [...items].sort(
        (a, b) =>
          STAGE_RANK[a.status] - STAGE_RANK[b.status] ||
          a.createdAt.getTime() - b.createdAt.getTime() ||
          a.id.localeCompare(b.id),
      );
      for (const item of ordered) {
        if (need === 0) break;
        const take = Math.min(need, item.quantity - item.voidedQuantity);
        if (take <= 0) continue;
        parts.push({ kotItemId: item.id, kotId: item.kotId, status: item.status, quantity: take });
        if (item.status !== 'PENDING') started += take;
        need -= take;
      }
      if (need > 0) throw new VoidAllocationError('INCONSISTENT');
      startedUnits = Math.max(startedUnits, Math.ceil(started / perUnit));
    }
  }

  return {
    units,
    unsentUnits,
    sentUnits,
    parts,
    touchesStartedTicket: parts.some((part) => part.status !== 'PENDING'),
    startedUnits: Math.min(startedUnits, sentUnits),
  };
}
