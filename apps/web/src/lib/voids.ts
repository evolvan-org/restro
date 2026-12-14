import type { KotStatus, Order, OrderItem } from '@rms/api-contract';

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
  total: number;
};

const round2 = (value: number): number => Math.round((value + Number.EPSILON) * 100) / 100;

/** The staff bill's arithmetic: GST on (subtotal − discount), shown as equal CGST and SGST halves. */
export function billFor(order: Order, removed = 0): BillPreview {
  const subtotal = round2(Number(order.total) - removed);
  const rate = Number(order.billing?.gstRate ?? 0);
  const discount = Math.min(Number(order.billing?.discountAmount ?? 0), subtotal);
  const gst = round2(((subtotal - discount) * rate) / 100);
  const cgst = round2(gst / 2);
  return {
    subtotal,
    discount,
    cgst,
    sgst: round2(gst - cgst),
    total: round2(subtotal - discount + gst),
  };
}
