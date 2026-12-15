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
