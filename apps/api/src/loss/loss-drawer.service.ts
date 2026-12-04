import { Injectable, NotFoundException } from '@nestjs/common';
import { type LossEvidence, type LossEvidenceType, stockCountLabel } from '@rms/api-contract';
import type { Prisma } from '@rms/db';

import type { Actor } from '../common/auth/authenticated-request';
import { kotLabel } from './engine/detection';
import { LossDrawerRepository } from './loss-drawer.repository';

type Entry = LossEvidence['timeline'][number];
const rupees = (value: Prisma.Decimal): string => `₹${value.toFixed(2)}`;
const qty = (value: Prisma.Decimal): string => value.toFixed();
const words = (value: string): string => value.toLowerCase().replace(/_/g, ' ');
const at = (
  date: Date,
  label: string,
  actor: string | null,
  detail: string | null = null,
): Entry => ({
  at: date.toISOString(),
  label,
  actor,
  detail,
});
const sortTimeline = (entries: Entry[]): Entry[] =>
  entries.sort((a, b) => a.at.localeCompare(b.at));

/** The evidence drawer: a record's full lifecycle as facts, lines and a timeline. */
@Injectable()
export class LossDrawerService {
  constructor(private readonly drawer: LossDrawerRepository) {}

  async evidence(actor: Actor, type: LossEvidenceType, id: string): Promise<LossEvidence> {
    const found = await this.load(actor.restaurantId, type, id);
    if (!found) throw new NotFoundException('Record not found');
    return found;
  }

  private async load(
    restaurantId: string,
    type: LossEvidenceType,
    id: string,
  ): Promise<LossEvidence | null> {
    switch (type) {
      case 'kot':
        return this.kot(restaurantId, id);
      case 'bill':
        return this.bill(restaurantId, id);
      case 'count':
        return this.count(restaurantId, id);
      case 'receipt':
        return this.receipt(restaurantId, id);
      case 'waste':
        return this.waste(restaurantId, id);
      case 'void':
        return this.itemVoid(restaurantId, id);
    }
  }

  private async kot(restaurantId: string, id: string): Promise<LossEvidence | null> {
    const kot = await this.drawer.kot(restaurantId, id);
    if (!kot) return null;
    return {
      type: 'kot',
      id,
      title: kotLabel(kot.kotNumber),
      subtitle: `Table ${kot.order.table.tableNumber} · ${words(kot.destination)}`,
      facts: [
        { label: 'Status', value: words(kot.status) },
        { label: 'Sent by', value: kot.createdByUser.name },
        ...(kot.order.guestCount ? [{ label: 'Guests', value: String(kot.order.guestCount) }] : []),
      ],
      lines: kot.items.map((item) => ({
        label: item.nameSnapshot ?? item.orderItem.nameSnapshot ?? item.orderItem.menuItem.name,
        value: `× ${item.quantity}`,
        note: item.voidedQuantity ? `${item.voidedQuantity} voided` : null,
      })),
      timeline: sortTimeline([
        at(kot.createdAt, 'Sent to the kitchen', kot.createdByUser.name),
        ...kot.preparationEvents.map((e) =>
          at(e.createdAt, `${words(e.action)} → ${words(e.status)}`, e.recordedBy.name, e.reason),
        ),
        ...kot.itemVoids.map((v) =>
          at(
            v.voidedAt,
            `Voided ${v.quantity}`,
            v.voidedBy.name,
            `${v.reasonName} · ${words(v.resolutionStatus)}`,
          ),
        ),
      ]),
    };
  }

  private async bill(restaurantId: string, id: string): Promise<LossEvidence | null> {
    const bill = await this.drawer.bill(restaurantId, id);
    if (!bill) return null;
    const detail = (data: Prisma.JsonValue): string | null => {
      if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
      const before = data.discountBefore;
      const after = data.discountAfter;
      return typeof before === 'string' && typeof after === 'string'
        ? `Discount ₹${before} → ₹${after}`
        : null;
    };
    return {
      type: 'bill',
      id,
      title: `Bill ${bill.billNumber}`,
      subtitle: `Table ${bill.order.table.tableNumber}`,
      facts: [
        { label: 'Status', value: words(bill.status) },
        { label: 'Subtotal', value: rupees(bill.subtotal) },
        { label: 'Discount', value: rupees(bill.discountAmount) },
        { label: 'GST', value: rupees(bill.gstAmount) },
        { label: 'Total', value: rupees(bill.totalAmount) },
        ...(bill.order.guestCount
          ? [{ label: 'Guests', value: String(bill.order.guestCount) }]
          : []),
        ...(bill.cancellationReason
          ? [{ label: 'Cancellation reason', value: bill.cancellationReason }]
          : []),
      ],
      lines: bill.payments.map((payment) => ({
        label: payment.paymentMethod,
        value: rupees(payment.amount),
        note: words(payment.status),
      })),
      timeline: sortTimeline([
        ...bill.events.map((e) =>
          at(
            e.createdAt,
            words(e.kind),
            e.actor.name,
            [detail(e.data), e.reason].filter(Boolean).join(' · ') || null,
          ),
        ),
        ...bill.payments.map((p) =>
          at(
            p.createdAt,
            `Payment ${words(p.status)}`,
            p.recordedByUser?.name ?? null,
            `${p.paymentMethod} ${rupees(p.amount)}`,
          ),
        ),
      ]),
    };
  }

  private async count(restaurantId: string, id: string): Promise<LossEvidence | null> {
    const line = await this.drawer.countLine(restaurantId, id);
    if (!line) return null;
    const count = line.count;
    const unit = (line.stockItem.baseUnit ?? '').toLowerCase();
    // "Fill with expected": nobody counted it, the system quantity was taken as the count.
    const assumed = line.source === 'ASSUMED';
    return {
      type: 'count',
      id,
      title: `${stockCountLabel(count.number)} · ${line.stockItem.name}`,
      subtitle: count.blind ? 'Blind count' : 'Open count',
      facts: [
        {
          label: assumed ? 'Assumed from system' : 'Counted',
          value: `${qty(line.countedQuantity)} ${unit}`,
        },
        ...(assumed
          ? []
          : [
              {
                label: 'Entered as',
                value: `${qty(line.enteredQuantity)} ${line.enteredUnit.toLowerCase()}`,
              },
            ]),
        ...(line.systemQuantity
          ? [{ label: 'System expected', value: `${qty(line.systemQuantity)} ${unit}` }]
          : []),
        { label: assumed ? 'Filled by' : 'Counted by', value: line.countedBy.name },
      ],
      lines: [],
      timeline: sortTimeline([
        at(count.createdAt, 'Count started', count.startedBy.name),
        at(line.countedAt, assumed ? 'Filled from system stock' : 'Counted', line.countedBy.name),
        ...(count.submittedAt
          ? [at(count.submittedAt, 'Submitted', count.submittedBy?.name ?? null)]
          : []),
        ...(count.appliedAt
          ? [at(count.appliedAt, 'Applied to stock', count.appliedBy?.name ?? null)]
          : []),
      ]),
    };
  }

  private async receipt(restaurantId: string, id: string): Promise<LossEvidence | null> {
    const receipt = await this.drawer.receipt(restaurantId, id);
    if (!receipt) return null;
    return {
      type: 'receipt',
      id,
      title: `GRN-${receipt.number}`,
      subtitle: receipt.supplier.name,
      facts: [
        ...(receipt.supplierInvoiceNumber
          ? [{ label: 'Invoice', value: receipt.supplierInvoiceNumber }]
          : []),
        {
          label: 'Purchase order',
          value: receipt.purchaseOrder ? `PO-${receipt.purchaseOrder.number}` : 'None',
        },
      ],
      lines: receipt.lines.map((line) => ({
        label: line.stockItem.name,
        value:
          `${qty(line.quantity)} ${line.unit?.toLowerCase() ?? ''} @ ${rupees(line.unitCost)}`.trim(),
        note: line.purchaseOrderLine
          ? `PO ${qty(line.purchaseOrderLine.quantityReceived)} / ${qty(line.purchaseOrderLine.quantity)} received`
          : 'No PO line',
      })),
      timeline: [at(receipt.createdAt, 'Received', null)],
    };
  }

  private async waste(restaurantId: string, id: string): Promise<LossEvidence | null> {
    const entry = await this.drawer.waste(restaurantId, id);
    if (!entry) return null;
    return {
      type: 'waste',
      id,
      title: `Waste · ${entry.itemName}`,
      subtitle: entry.reason.name,
      facts: [
        {
          label: 'Quantity',
          value: `${qty(entry.quantity)} ${entry.unit?.toLowerCase() ?? 'portions'}`,
        },
        { label: 'Cost', value: rupees(entry.countedCost) },
        { label: 'Status', value: words(entry.status) },
      ],
      lines: [],
      timeline: sortTimeline([
        at(entry.createdAt, 'Logged', entry.loggedBy.name),
        ...(entry.reviewedAt
          ? [at(entry.reviewedAt, 'Reviewed', entry.reviewedBy?.name ?? null)]
          : []),
      ]),
    };
  }

  private async itemVoid(restaurantId: string, id: string): Promise<LossEvidence | null> {
    const entry = await this.drawer.itemVoid(restaurantId, id);
    if (!entry) return null;
    const dish = entry.orderItem.nameSnapshot ?? entry.orderItem.menuItem.name;
    return {
      type: 'void',
      id,
      title: `Void · ${dish} × ${entry.quantity}`,
      subtitle: entry.kot ? kotLabel(entry.kot.kotNumber) : 'Not sent',
      facts: [
        {
          label: 'Reason',
          value: entry.note ? `${entry.reasonName} · ${entry.note}` : entry.reasonName,
        },
        {
          label: 'Kitchen stage',
          value: entry.kotStatusAtVoid ? words(entry.kotStatusAtVoid) : 'not sent',
        },
        { label: 'Value', value: rupees(entry.orderItem.unitPrice.mul(entry.quantity)) },
        { label: 'Voided by', value: entry.voidedBy.name },
        ...(entry.orderCaptain ? [{ label: 'Table captain', value: entry.orderCaptain.name }] : []),
        { label: 'Outcome', value: words(entry.resolutionStatus) },
      ],
      lines: [],
      timeline: sortTimeline([
        at(entry.voidedAt, 'Voided', entry.voidedBy.name),
        ...(entry.resolvedAt
          ? [
              at(
                entry.resolvedAt,
                words(entry.resolutionStatus),
                entry.resolvedBy?.name ?? null,
                entry.resolutionNote,
              ),
            ]
          : []),
      ]),
    };
  }
}
