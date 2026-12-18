import type { KotStatus, Order, OrderItem } from '@rms/api-contract';
import { type BillTotalsLine, computeBillTotals } from '@rms/shared';

/** Kitchen chip on a sent line (REST-115 design: Pending in kitchen / Already preparing / …). */
export function kitchenChip(item: OrderItem): {
  label: string;
  tone: 'pending' | 'preparing' | 'ready' | 'served' | 'mixed';
} | null {
  const stages = item.kitchen ?? [];
  if (stages.length === 0) return null;
  if (stages.length > 1) return { label: 'Partly started', tone: 'mixed' };
  const labels: Record<
    KotStatus,
    { label: string; tone: 'pending' | 'preparing' | 'ready' | 'served' }
  > = {
    PENDING: { label: 'Pending in kitchen', tone: 'pending' },
    PREPARING: { label: 'Already preparing', tone: 'preparing' },
    READY: { label: 'Ready', tone: 'ready' },
    COMPLETED: { label: 'Served', tone: 'served' },
  };
  return labels[stages[0]!.status];
}

export const activeUnits = (item: OrderItem): number => item.quantity - (item.voidedQuantity ?? 0);

/**
 * Which units a void of `quantity` takes, mirroring the API (unsent, then pending, then started).
 * Used to word the dialog and to decide whether a captain may void.
 */
export function voidPlan(
  item: OrderItem,
  quantity: number,
): { unsent: number; pending: number; started: number } {
  const unsentAvailable = Math.max(0, item.quantity - item.sentQuantity);
  const unsent = Math.min(quantity, unsentAvailable);
  const pendingAvailable =
    (item.kitchen ?? []).find((stage) => stage.status === 'PENDING')?.quantity ?? 0;
  const pending = Math.min(quantity - unsent, pendingAvailable);
  return { unsent, pending, started: quantity - unsent - pending };
}

export type LineStageTone = 'unsent' | 'pending' | 'preparing' | 'ready' | 'served';

/**
 * The order line's status line (REST-151 redesign): one entry per stage its active units are in.
 * A line wholly in one stage reads as words ("Preparing"); a split line counts ("1 preparing").
 */
export function lineStages(item: OrderItem): { tone: LineStageTone; text: string }[] {
  const unsent = Math.max(0, item.quantity - item.sentQuantity);
  const parts: { tone: LineStageTone; quantity: number }[] = [
    ...(unsent > 0 ? [{ tone: 'unsent' as const, quantity: unsent }] : []),
    ...(item.kitchen ?? []).map((stage) => ({
      tone: STAGE_TONES[stage.status],
      quantity: stage.quantity,
    })),
  ].filter((part) => part.quantity > 0);
  const whole: Record<LineStageTone, string> = {
    unsent: 'Not sent yet',
    pending: 'Waiting in kitchen',
    preparing: 'Preparing',
    ready: 'Ready to serve',
    served: 'Served',
  };
  const counted: Record<LineStageTone, string> = {
    unsent: 'not sent',
    pending: 'waiting',
    preparing: 'preparing',
    ready: 'ready',
    served: 'served',
  };
  if (parts.length === 1) return [{ tone: parts[0]!.tone, text: whole[parts[0]!.tone] }];
  return parts.map((part) => ({ tone: part.tone, text: `${part.quantity} ${counted[part.tone]}` }));
}

const STAGE_TONES: Record<KotStatus, LineStageTone> = {
  PENDING: 'pending',
  PREPARING: 'preparing',
  READY: 'ready',
  COMPLETED: 'served',
};

/**
 * What the line's voids mean for the bill, as one line ("1 voided · off the bill"). Dishes the
 * kitchen wasted and the captain hasn't decided on are left out: they get their own banner.
 */
export function voidSummary(item: OrderItem): string | null {
  const voided = item.voidedQuantity ?? 0;
  if (voided === 0) return null;
  const awaiting = (item.kitchenWaste ?? []).reduce((total, entry) => total + entry.quantity, 0);
  const charged = Math.max(0, (item.chargedVoidQuantity ?? 0) - awaiting);
  const offBill = Math.max(0, voided - (item.chargedVoidQuantity ?? 0));
  return (
    [
      offBill > 0 && `${offBill} voided · off the bill`,
      charged > 0 && `${charged} voided · guest still pays`,
    ]
      .filter(Boolean)
      .join(' · ') || null
  );
}

/** Units the kitchen has started and not voided: what can be sent to waste (REST-151). */
export function startedUnits(item: OrderItem): number {
  return (item.kitchen ?? [])
    .filter((stage) => stage.status !== 'PENDING')
    .reduce((total, stage) => total + stage.quantity, 0);
}

/** Units of a line that can still be voided by someone without `order:void-sent`. */
export function unstartedUnits(item: OrderItem): number {
  const pending = (item.kitchen ?? []).find((stage) => stage.status === 'PENDING')?.quantity ?? 0;
  return Math.max(0, item.quantity - item.sentQuantity) + pending;
}

export type BillPreview = {
  subtotal: number;
  discount: number;
  cgst: number;
  sgst: number;
  vat: number;
  serviceCharge: number;
  total: number;
};

/**
 * The staff bill's arithmetic (`computeBillTotals`, REST-133): GST and liquor VAT by tax class, the
 * optional service charge, comps excluded. `removed` takes billed units off the given lines.
 */
export function billFor(
  order: Order,
  removed: readonly { itemId: string; units: number }[] = [],
): BillPreview {
  const lines: BillTotalsLine[] = order.items
    .filter((item) => item.status === 'ACTIVE')
    .map((item) => {
      const gone = removed
        .filter((entry) => entry.itemId === item.id)
        .reduce((sum, entry) => sum + entry.units, 0);
      const billed = Math.max(0, activeUnits(item) + (item.chargedVoidQuantity ?? 0) - gone);
      return {
        unitPrice: item.unitPrice,
        billedUnits: billed,
        compedUnits: Math.min(item.compedQuantity, billed),
        taxClass: item.taxClass,
      };
    });
  const rates = {
    gstRate: order.billing?.gstRate ?? '0.00',
    vatRate: order.billing?.vatRate ?? '0.00',
    serviceChargeRate: order.billing?.serviceChargeRate ?? '0.00',
  };
  const subtotal = computeBillTotals({ lines, discountAmount: '0.00', ...rates }).subtotal;
  const discount = Math.min(Number(order.billing?.discountAmount ?? 0), Number(subtotal));
  const totals = computeBillTotals({ lines, discountAmount: discount.toFixed(2), ...rates });
  return {
    subtotal: Number(totals.subtotal),
    discount: Number(totals.discountAmount),
    cgst: Number(totals.cgstAmount),
    sgst: Number(totals.sgstAmount),
    vat: Number(totals.vatAmount),
    serviceCharge: Number(totals.serviceChargeAmount),
    total: Number(totals.totalAmount),
  };
}
