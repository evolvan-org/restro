import type { Bill, Payment } from '@rms/api-contract';
import { paymentTendersSchema, tipBreakdownSchema } from '@rms/api-contract';
import { z } from 'zod';

import { activeQuantity, lineName, toTableRef } from '../orders/orders.mapper';
import { balanceDue, paidAmount } from './billing-calc';
import type { BillRecord, PaymentRecord } from './bills.repository';

/** What a BY_ITEM child claimed, as stored on the bill (written by `split`). */
const claimedItemsSchema = z.array(
  z.object({ orderItemId: z.string().uuid(), quantity: z.number().int().positive() }),
);

export function toBill(record: BillRecord): Bill {
  const paid = paidAmount(record.payments);
  return {
    id: record.id,
    orderId: record.orderId,
    parentBillId: record.parentBillId,
    splitLabel: record.splitLabel,
    table: toTableRef(record.order.table),
    billNumber: record.billNumber,
    generatedByUserId: record.generatedByUserId,
    generatedAt: record.generatedAt.toISOString(),
    businessDate: record.businessDate.toISOString().slice(0, 10),
    paidAt: record.paidAt?.toISOString() ?? null,
    updatedAt: record.updatedAt.toISOString(),
    status: record.status,
    subtotal: record.subtotal.toFixed(2),
    discountAmount: record.discountAmount.toFixed(2),
    gstRate: record.gstRate.toFixed(2),
    gstAmount: record.gstAmount.toFixed(2),
    compAmount: record.compAmount.toFixed(2),
    gstTaxableAmount: record.gstTaxableAmount.toFixed(2),
    vatRate: record.vatRate.toFixed(2),
    vatTaxableAmount: record.vatTaxableAmount.toFixed(2),
    vatAmount: record.vatAmount.toFixed(2),
    serviceChargeRate: record.serviceChargeRate.toFixed(2),
    serviceChargeAmount: record.serviceChargeAmount.toFixed(2),
    serviceChargeRemoved: record.serviceChargeRemoved,
    printCount: record.paidPrintCount,
    discountApprovedById: record.discountApprovedById,
    totalAmount: record.totalAmount.toFixed(2),
    cancellationReason: record.cancellationReason,
    paidAmount: paid.toFixed(2),
    balanceAmount: balanceDue(record.totalAmount, record.payments).toFixed(2),
    children: record.children.map((child) => ({
      id: child.id,
      billNumber: child.billNumber,
      splitLabel: child.splitLabel,
      status: child.status,
      totalAmount: child.totalAmount.toFixed(2),
      paidAmount: paidAmount(child.payments).toFixed(2),
      balanceAmount: balanceDue(child.totalAmount, child.payments).toFixed(2),
    })),
    currency: record.restaurant.currency,
    timezone: record.restaurant.timezone,
    maxDiscountPercent: record.restaurant.maxDiscountPercent.toFixed(2),
    lines: billLines(record),
  };
}

/**
 * The lines a bill shows. A root shows every active order line. A split child shows only what it
 * claimed when it was split by item, and nothing when it was split equally or by custom amount.
 */
function billLines(record: BillRecord): Bill['lines'] {
  if (!record.parentBillId) return orderLines(record);
  const claimed = claimedItemsSchema.safeParse(record.claimedItems);
  if (!claimed.success) return [];
  return claimed.data.flatMap((claim) => {
    const line = record.order.items.find((item) => item.id === claim.orderItemId);
    if (!line) return [];
    const unitPrice = line.unitPrice;
    // A split claims chargeable units only, so a guest bill line carries no comp.
    return [
      {
        id: line.id,
        name: line.nameSnapshot ?? lineName(line.menuItem.name, line.variantName),
        quantity: claim.quantity,
        unitPrice: unitPrice.toFixed(2),
        amount: unitPrice.mul(claim.quantity).toFixed(2),
        taxClass: line.taxClassSnapshot ?? line.menuItem.category.taxClass,
        compedQuantity: 0,
      },
    ];
  });
}

function orderLines(record: BillRecord): Bill['lines'] {
  return record.order.items.map((line) => ({
    id: line.id,
    name: line.nameSnapshot ?? lineName(line.menuItem.name, line.variantName),
    quantity: activeQuantity(line),
    unitPrice: line.unitPrice.toFixed(2),
    amount: line.unitPrice.mul(activeQuantity(line) - line.compedQuantity).toFixed(2),
    taxClass: line.taxClassSnapshot ?? line.menuItem.category.taxClass,
    compedQuantity: line.compedQuantity,
  }));
}

export function toPayment(record: PaymentRecord): Payment {
  return {
    id: record.id,
    billId: record.billId,
    recordedByUserId: record.recordedByUserId,
    paymentMethod: record.paymentMethod,
    ...(record.tenders && { tenders: paymentTendersSchema.parse(record.tenders) }),
    ...(record.tipBreakdown && { tipBreakdown: tipBreakdownSchema.parse(record.tipBreakdown) }),
    amount: record.amount.toFixed(2),
    tipAmount: record.tipAmount?.toFixed(2) ?? '0.00',
    status: record.status,
    referenceNumber: record.referenceNumber,
    failureReason: record.failureReason,
    paidAt: record.paidAt?.toISOString() ?? null,
  };
}
