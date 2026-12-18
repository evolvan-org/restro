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
    discountApprovedById: record.discountApprovedById,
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
      amount: line.unitPrice.mul(activeQuantity(line) - line.compedQuantity).toFixed(2),
      taxClass: line.taxClassSnapshot ?? line.menuItem.category.taxClass,
      compedQuantity: line.compedQuantity,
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
