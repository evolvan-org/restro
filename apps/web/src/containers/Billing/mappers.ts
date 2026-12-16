import {
  type Bill,
  type BillCancellationReasonsResponse,
  cancelBillRequestSchema,
  type ManagerApproval,
  type RecordPaymentRequest,
  recordPaymentRequestSchema,
  type UpdateBillRequest,
  updateBillRequestSchema,
} from '@rms/api-contract';
import { discountToAmount } from '@rms/shared';
import { z } from 'zod';

export type { ManagerApproval };

export const discountFormSchema = z.object({
  type: z.enum(['AMOUNT', 'PERCENT']),
  value: z
    .string()
    .regex(/^\d{1,10}(\.\d{1,2})?$/, 'Enter a non-negative amount with up to 2 decimals'),
  /** Optional; kept in the bill's history (REST-94). */
  reason: z.string().trim().max(255, 'At most 255 characters'),
});
export type DiscountFormValues = z.infer<typeof discountFormSchema>;
export function discountDefaults(bill: Bill): DiscountFormValues {
  return { type: 'AMOUNT', value: bill.discountAmount, reason: '' };
}
export function toDiscountRequest(
  { reason, ...discount }: DiscountFormValues,
  approval?: ManagerApproval,
): UpdateBillRequest {
  return updateBillRequestSchema.parse({
    discount,
    ...(reason && { discountReason: reason }),
    ...(approval && { approval }),
  });
}

/** The discount as ₹ (2dp), or null when it can't be resolved (e.g. over 100%). */
export function discountAmountOf(values: DiscountFormValues, bill: Bill): string | null {
  try {
    return discountToAmount({ type: values.type, value: values.value }, bill.subtotal);
  } catch {
    return null;
  }
}

/**
 * Mirrors the API (REST-133): above the staff limit, or the whole subtotal, needs
 * bill:approve-discount or a manager's approval.
 */
export function discountNeedsApproval(values: DiscountFormValues, bill: Bill): boolean {
  const amount = discountAmountOf(values, bill);
  if (amount === null) return false;
  const cap = discountToAmount({ type: 'PERCENT', value: bill.maxDiscountPercent }, bill.subtotal);
  return (
    Number(amount) > 0 && (Number(amount) >= Number(bill.subtotal) || Number(amount) > Number(cap))
  );
}
export const CUSTOM_CANCELLATION_REASON = '__custom__';
export const cancellationFormSchema = z.object({
  reason: z.string().max(255),
  customReason: cancelBillRequestSchema.shape.reason.unwrap(),
});
export type CancellationFormValues = z.infer<typeof cancellationFormSchema>;
export function cancellationDefaults(): z.infer<typeof cancellationFormSchema> {
  return { reason: '', customReason: '' };
}
export function toCancellationRequest(
  values: CancellationFormValues,
  reasons: BillCancellationReasonsResponse,
): z.infer<typeof cancelBillRequestSchema> {
  return cancelBillRequestSchema.parse({
    reason:
      values.reason === CUSTOM_CANCELLATION_REASON
        ? values.customReason
        : reasons.find((reason) => reason.id === values.reason)?.name,
  });
}

export function billStatusLabel(status: Bill['status']): string {
  return { OPEN: 'Open', PAID: 'Paid', CANCELLED: 'Cancelled' }[status];
}

const optionalPaymentAmount = z
  .string()
  .trim()
  .regex(/^(?:\d{1,10}(?:\.\d{1,2})?)?$/, 'Enter a non-negative amount with up to 2 decimals');
const optionalPaymentReference = z.string().trim().max(255, 'Use at most 255 characters');

export const splitPaymentFields = [
  { method: 'CASH', label: 'Cash', amount: 'cashAmount', reference: null },
  { method: 'CARD', label: 'Card', amount: 'cardAmount', reference: 'cardReference' },
  { method: 'UPI', label: 'UPI', amount: 'upiAmount', reference: 'upiReference' },
] as const;

export const paymentFormSchema = z
  .object({
    paymentMethod: z.enum(['CASH', 'CARD', 'UPI', 'MIXED']),
    tip: optionalPaymentAmount,
    referenceNumber: optionalPaymentReference,
    cashAmount: z.string(),
    cardAmount: z.string(),
    upiAmount: z.string(),
    cardReference: optionalPaymentReference,
    upiReference: optionalPaymentReference,
    /** '' = send to the guest's number on file (if any); a number = send there instead. */
    waPhone: z.union([
      z.literal(''),
      z.string().regex(/^\+91[6-9]\d{9}$/, 'Enter a 10-digit mobile number starting with 6–9'),
    ]),
    /** false = "Don't send" for this payment. */
    waSendReceipt: z.boolean(),
  })
  .superRefine((values, context) => {
    if (values.paymentMethod !== 'MIXED') return;
    for (const { amount } of splitPaymentFields) {
      const result = optionalPaymentAmount.safeParse(values[amount]);
      if (!result.success) {
        context.addIssue({
          code: 'custom',
          path: [amount],
          message: result.error.issues[0]?.message,
        });
      }
    }
  });
export type PaymentFormValues = z.infer<typeof paymentFormSchema>;
export function paymentDefaults(): PaymentFormValues {
  return {
    paymentMethod: 'CASH',
    referenceNumber: '',
    tip: '',
    cashAmount: '',
    cardAmount: '',
    upiAmount: '',
    cardReference: '',
    upiReference: '',
    waPhone: '',
    waSendReceipt: true,
  };
}
export function paymentNeedsReference(method: PaymentFormValues['paymentMethod']): boolean {
  return method === 'CARD' || method === 'UPI';
}
function cents(value: string): bigint {
  const [whole = '', decimal = ''] = value.trim().split('.');
  return BigInt(whole || '0') * 100n + BigInt(decimal.padEnd(2, '0'));
}
function asPaymentAmount(minor: bigint): string {
  return (minor / 100n).toString() + '.' + (minor % 100n).toString().padStart(2, '0');
}
export function paymentTotalWithTip(total: string, tip: string): string | null {
  if (!optionalPaymentAmount.safeParse(tip).success) return null;
  const minor = cents(total) + cents(tip);
  return minor <= 999999999999n ? asPaymentAmount(minor) : null;
}

export function summarizeSplitPayment(total: string, values: Partial<PaymentFormValues>) {
  const amounts = splitPaymentFields.map((field) =>
    optionalPaymentAmount.safeParse(values[field.amount] ?? ''),
  );
  if (amounts.some((amount) => !amount.success)) return null;
  let received = 0n;
  const tenders = splitPaymentFields.flatMap(({ method, reference }, index) => {
    const amount = cents(amounts[index]?.data ?? '');
    if (amount === 0n) return [];
    received += amount;
    const referenceNumber = reference ? values[reference]?.trim() : undefined;
    return [
      { method, amount: asPaymentAmount(amount), ...(referenceNumber && { referenceNumber }) },
    ];
  });
  const balance = cents(total) - received;
  return {
    tenders,
    balance: asPaymentAmount(balance < 0n ? -balance : balance),
    overpaid: balance < 0n,
    ready: balance === 0n && tenders.length >= 2,
  };
}
export function toPaymentRequest(values: PaymentFormValues, total: string): RecordPaymentRequest {
  const split = values.paymentMethod === 'MIXED' ? summarizeSplitPayment(total, values) : null;
  return recordPaymentRequestSchema.parse({
    paymentMethod: split?.tenders[0]?.method ?? values.paymentMethod,
    amount: total,
    ...(split && { tenders: split.tenders }),
    ...(values.tip && { tipAmount: paymentTotalWithTip('0.00', values.tip) }),
    ...(paymentNeedsReference(values.paymentMethod) &&
      values.referenceNumber && { referenceNumber: values.referenceNumber }),
    // The receipt goes automatically to the guest's number on file; a typed number overrides it.
    ...(values.waSendReceipt
      ? values.waPhone && { waPhone: values.waPhone }
      : { waSendReceipt: false }),
  });
}
