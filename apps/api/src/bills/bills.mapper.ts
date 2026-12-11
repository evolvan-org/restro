import type { Bill, Payment } from '@rms/api-contract';
import { paymentTendersSchema, tipBreakdownSchema } from '@rms/api-contract';

import { activeQuantity, lineName, toTableRef } from '../orders/orders.mapper';
import type { BillRecord, PaymentRecord } from './bills.repository';

export function toBill(record: BillRecord): Bill {
  return {
    id: record.id,
    orderId: record.orderId,
    table: toTableRef(record.order.table),
    billNumber: record.billNumber,
    generatedByUserId: record.generatedByUserId,
    generatedAt: record.generatedAt.toISOString(),
    paidAt: record.paidAt?.toISOString() ?? null,
    updatedAt: record.updatedAt.toISOString(),
    status: record.status,
    subtotal: record.subtotal.toFixed(2),
    discountAmount: record.discountAmount.toFixed(2),
    gstRate: record.gstRate.toFixed(2),
    gstAmount: record.gstAmount.toFixed(2),
    totalAmount: record.totalAmount.toFixed(2),
    cancellationReason: record.cancellationReason,
    currency: record.restaurant.currency,
    timezone: record.restaurant.timezone,
    maxDiscountPercent: record.restaurant.maxDiscountPercent.toFixed(2),
    lines: record.order.items.map((line) => ({
      id: line.id,
      name: line.nameSnapshot ?? lineName(line.menuItem.name, line.variantName),
      quantity: activeQuantity(line),
      unitPrice: line.unitPrice.toFixed(2),
      amount: line.unitPrice.mul(activeQuantity(line)).toFixed(2),
    })),
  };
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
    paidAt: record.paidAt?.toISOString() ?? null,
  };
}
