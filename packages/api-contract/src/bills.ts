import { DATE_RANGE_PRESETS, type DateRangePreset } from '@rms/shared';
import { z } from 'zod';

import { billStatusSchema } from './bill-summary';
import {
  API_ERROR_CODES,
  dateOnlySchema,
  errorResponseSchema,
  paginatedResponseSchema,
  paginationQuerySchema,
} from './common';
import { taxClassSchema } from './menu-categories';
import { billWhatsAppChipSchema, whatsAppMessageSchema } from './whatsapp';

/** Decimal wire values; never transport billing money through binary floats. */
export const billMoneySchema = z.string().regex(/^\d{1,10}\.\d{2}$/);
export { billStatusSchema } from './bill-summary';
/** Methods staff record by hand (and guests ask for at the table). */
export const paymentMethodSchema = z.enum(['CASH', 'CARD', 'UPI', 'WALLET']);
/** Every method a settled payment can carry: the manual ones plus the online gateway. */
export const settledPaymentMethodSchema = z.enum(['CASH', 'CARD', 'UPI', 'WALLET', 'RAZORPAY']);
export type SettledPaymentMethod = z.infer<typeof settledPaymentMethodSchema>;
export const generateBillRequestSchema = z.object({}).strict();

/**
 * Optional inclusive restaurant-local date range. A bill's date is `paidAt` when PAID and
 * `generatedAt` otherwise, so list rows add up to the table totals for the same range.
 */
const billDateRangeFields = {
  from: dateOnlySchema
    .optional()
    .describe(
      'Inclusive restaurant-local start date (YYYY-MM-DD). Supply both dates or omit both.',
    ),
  to: dateOnlySchema
    .optional()
    .describe('Inclusive restaurant-local end date (YYYY-MM-DD). Supply both dates or omit both.'),
};

export function validateBillDateRange(
  { from, to }: { from?: string; to?: string },
  context: z.RefinementCtx,
): void {
  if (from === undefined && to === undefined) return;
  if (from === undefined || to === undefined) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: [from === undefined ? 'from' : 'to'],
      message: 'Supply both dates or omit both',
    });
    return;
  }
  // YYYY-MM-DD strings compare in calendar order.
  if (from > to) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['to'],
      message: 'End date must be on or after the start date',
    });
  }
}

/** Field shape of the bill list query, for OpenAPI. Validate with `billListQuerySchema`. */
export const billListParamsSchema = paginationQuerySchema
  .extend({
    status: billStatusSchema.optional(),
    includePaymentMethod: z.literal('true').optional(),
    tableId: z.string().uuid().optional().describe('Only bills for orders on this table'),
    ...billDateRangeFields,
  })
  .strict();
export const billListQuerySchema = billListParamsSchema.superRefine(validateBillDateRange);

/** Presets the server resolves against the restaurant-local today. */
export const BILL_TOTALS_PRESETS = DATE_RANGE_PRESETS.filter(
  (preset): preset is Exclude<DateRangePreset, 'allTime' | 'custom'> =>
    preset !== 'allTime' && preset !== 'custom',
);
export const billTotalsPresetSchema = z.enum(
  BILL_TOTALS_PRESETS as [(typeof BILL_TOTALS_PRESETS)[number], ...typeof BILL_TOTALS_PRESETS],
);

/** Field shape of the table totals query, for OpenAPI. Validate with `billTotalsQuerySchema`. */
export const billTotalsParamsSchema = z
  .object({
    tableId: z.string().uuid().optional().describe('Return only this table'),
    preset: billTotalsPresetSchema
      .optional()
      .describe(
        'Range resolved in the restaurant timezone. Use instead of from/to; omit both for all time.',
      ),
    ...billDateRangeFields,
  })
  .strict();
/**
 * Supply a `preset`, or `from` and `to`, or nothing. Nothing means "All time": the first bill's
 * local date through today.
 */
export const billTotalsQuerySchema = billTotalsParamsSchema.superRefine((query, context) => {
  if (query.preset !== undefined && (query.from !== undefined || query.to !== undefined)) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['preset'],
      message: 'Use either a preset or from/to dates, not both',
    });
    return;
  }
  validateBillDateRange(query, context);
});

const billAggregateMoneySchema = z.string().regex(/^\d+\.\d{2}$/);

// Response schemas are not .strict(): a field added to the API must not break older clients.
export const billTotalsSchema = z.object({
  /** Sum of PAID bill totals (GST included, tips excluded), dated by `paidAt`. */
  paidTotal: billAggregateMoneySchema,
  paidCount: z.number().int().nonnegative(),
  /** Sum of OPEN bill totals, dated by `generatedAt`. */
  pendingTotal: billAggregateMoneySchema,
  pendingCount: z.number().int().nonnegative(),
  cancelledCount: z.number().int().nonnegative(),
});

export const billTableTotalsSchema = z.object({
  id: z.string().uuid(),
  tableNumber: z.string(),
  capacity: z.number().int().nonnegative(),
  isActive: z.boolean(),
  totals: billTotalsSchema,
});

export const billSectionTotalsSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  sortOrder: z.number().int(),
  totals: billTotalsSchema,
  tables: z.array(billTableTotalsSchema),
});

export const billTableTotalsResponseSchema = z.object({
  range: z.object({
    from: dateOnlySchema,
    to: dateOnlySchema,
    /** True when neither a preset nor dates were supplied. */
    allTime: z.boolean(),
  }),
  timezone: z.string(),
  currency: z.string(),
  totals: billTotalsSchema,
  sections: z.array(billSectionTotalsSchema),
});

export const billTimelineParamsSchema = z
  .object({
    from: dateOnlySchema,
    to: dateOnlySchema,
    unit: z.enum(['day', 'month', 'year']),
    tableId: z.string().uuid().optional(),
  })
  .strict();
export const BILL_TIMELINE_DAILY_MAX_DAYS = 31;
export const BILL_TIMELINE_MONTHLY_MAX_DAYS = 5 * 366;

export const billTimelineQuerySchema = billTimelineParamsSchema
  .superRefine(validateBillDateRange)
  .superRefine(({ from, to, unit }, context) => {
    const maxDays =
      unit === 'day'
        ? BILL_TIMELINE_DAILY_MAX_DAYS
        : unit === 'month'
          ? BILL_TIMELINE_MONTHLY_MAX_DAYS
          : Infinity;
    if (Date.parse(to) - Date.parse(from) >= maxDays * 86_400_000) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['to'],
        message: `The requested interval is limited to ${maxDays} calendar days`,
      });
    }
  });

export const billTimelineSchema = z.object({
  unit: billTimelineParamsSchema.shape.unit,
  currency: z.string(),
  buckets: z.array(
    z.object({
      from: dateOnlySchema,
      to: dateOnlySchema,
      paidTotal: billAggregateMoneySchema,
    }),
  ),
});

export type BillTimelineQuery = z.infer<typeof billTimelineQuerySchema>;
export type BillTimeline = z.infer<typeof billTimelineSchema>;

export const billLineSchema = z
  .object({
    id: z.string().uuid(),
    name: z.string(),
    quantity: z.number().int().positive(),
    unitPrice: billMoneySchema,
    amount: z
      .string()
      .regex(/^\d+\.\d{2}$/)
      .describe(
        'Chargeable units × unit price (comped units excluded); it can exceed the stored bill total range before resync',
      ),
    taxClass: taxClassSchema,
    /** Billed units given free (REST-133). */
    compedQuantity: z.number().int().min(0),
  })
  .strict();

/** A split child of a SPLIT root bill (REST-132). */
export const billChildSchema = z
  .object({
    id: z.string().uuid(),
    billNumber: z.string(),
    splitLabel: z.string().nullable(),
    status: billStatusSchema,
    totalAmount: billMoneySchema,
    paidAmount: billMoneySchema,
    balanceAmount: billMoneySchema,
  })
  .strict();

export const billSchema = z
  .object({
    id: z.string().uuid(),
    orderId: z.string().uuid(),
    /** Set on split children; the root they were split from. */
    parentBillId: z.string().uuid().nullable(),
    splitLabel: z.string().nullable(),
    table: z
      .object({
        id: z.string().uuid(),
        tableNumber: z.string(),
        /** Tables merged into this one while the group is live (REST-117). */
        mergedTableNumbers: z.array(z.string()).default([]),
      })
      .strict(),
    billNumber: z.string().regex(/^INV-\d{4}-\d{6,}$/),
    generatedByUserId: z.string().uuid(),
    generatedAt: z.string().datetime(),
    paidAt: z.string().datetime().nullable(),
    /** The trading day this bill counts toward (REST-131). */
    businessDate: dateOnlySchema,
    updatedAt: z.string().datetime(),
    status: billStatusSchema,
    subtotal: billMoneySchema,
    discountAmount: billMoneySchema,
    gstRate: z.string().regex(/^\d{1,3}\.\d{2}$/),
    gstAmount: billMoneySchema,
    /** REST-133: comped value (information only), GST/VAT bases, liquor VAT and service charge. */
    compAmount: billMoneySchema,
    gstTaxableAmount: billMoneySchema,
    vatRate: z.string().regex(/^\d{1,3}\.\d{2}$/),
    vatTaxableAmount: billMoneySchema,
    vatAmount: billMoneySchema,
    serviceChargeRate: z.string().regex(/^\d{1,3}\.\d{2}$/),
    serviceChargeAmount: billMoneySchema,
    serviceChargeRemoved: z.boolean(),
    /** Prints of the PAID invoice so far (REST-134). */
    printCount: z.number().int().nonnegative(),
    /** Who approved a discount above the staff limit, when one did. */
    discountApprovedById: z.string().uuid().nullable(),
    totalAmount: billMoneySchema,
    cancellationReason: z.string().nullable(),
    /** Completed payments applied to the bill (each amount less its tip). */
    paidAmount: billMoneySchema,
    /** totalAmount − paidAmount; zero once the bill is PAID. */
    balanceAmount: billMoneySchema,
    /** Child bills of a SPLIT root; empty for every other bill. */
    children: z.array(billChildSchema),
    currency: z.string(),
    timezone: z.string(),
    /** Staff discount limit: above it needs bill:approve-discount or a manager's approval. */
    maxDiscountPercent: z.string().regex(/^\d{1,3}\.\d{2}$/),
    lines: z.array(billLineSchema),
  })
  .strict();

export const billListResponseSchema = paginatedResponseSchema(
  billSchema.extend({
    paymentMethod: settledPaymentMethodSchema.nullable().optional(),
    /** Latest WhatsApp message status for this bill, for the list-row chip. */
    waChip: billWhatsAppChipSchema.optional(),
  }),
);
/** A manager's email + approval PIN, entered on the actor's screen (REST-133). */
export const managerApprovalSchema = z
  .object({
    email: z.string().trim().toLowerCase().email('Enter a valid email'),
    pin: z.string().regex(/^\d{4,6}$/, 'PIN is 4–6 digits'),
  })
  .strict();

export const updateBillRequestSchema = z
  .object({
    discount: z
      .object({
        type: z.enum(['AMOUNT', 'PERCENT']),
        value: z
          .string()
          .regex(/^\d{1,10}(\.\d{1,2})?$/, 'Use a non-negative decimal with up to 2 decimals'),
      })
      .strict()
      .optional(),
    resyncItems: z.literal(true).optional(),
    /** Why the discount was given (optional); kept in the bill's history (REST-94). */
    discountReason: z.string().trim().max(255).optional(),
    /** Needed for a discount above the staff limit unless the actor holds bill:approve-discount. */
    approval: managerApprovalSchema.optional(),
  })
  .strict()
  .refine((input) => input.discount !== undefined || input.resyncItems === true, {
    message: 'Provide a discount or request an item resync',
  });

/** Remove (guest declined) or restore the optional service charge (REST-133). */
export const updateServiceChargeRequestSchema = z
  .object({
    applied: z.boolean(),
    reason: z.string().trim().max(255).optional(),
  })
  .strict()
  .refine((value) => value.applied || !!value.reason, {
    message: 'Give a reason for removing the service charge',
    path: ['reason'],
  });

/** Sets how many billed units of a line are free; an increase needs approval (REST-133). */
export const compBillLineRequestSchema = z
  .object({
    quantity: z.number().int().min(0).max(9999),
    reason: z.string().trim().min(1, 'Reason is required').max(255),
    approval: managerApprovalSchema.optional(),
  })
  .strict();
export const cancelBillRequestSchema = z
  .object({ reason: z.string().trim().max(255).optional() })
  .strict();

export const billCancellationReasonSchema = z
  .object({
    id: z.string().uuid(),
    code: z.string(),
    name: z.string().min(1).max(255),
  })
  .strict();
export const billCancellationReasonsResponseSchema = z.array(billCancellationReasonSchema);
export type BillCancellationReasonsResponse = z.infer<typeof billCancellationReasonsResponseSchema>;

export const paymentTenderInputSchema = z
  .object({
    method: paymentMethodSchema,
    amount: billMoneySchema.refine((amount) => Number(amount) > 0, 'Enter an amount over zero'),
    referenceNumber: z.string().trim().max(255).optional(),
  })
  .strict();

export const paymentTenderSchema = paymentTenderInputSchema
  .extend({
    method: settledPaymentMethodSchema,
    /** Includes this tender's tip, if any. */
    amount: billMoneySchema,
    tipAmount: billMoneySchema.optional(),
    referenceNumber: z.string().nullable(),
    recordedByUserId: z.string().uuid().optional(),
    paidAt: z.string().datetime().optional(),
    qrShareId: z.string().uuid().optional(),
  })
  .strict();
export const paymentTendersSchema = z.array(paymentTenderSchema).min(1);
export type PaymentTender = z.infer<typeof paymentTenderSchema>;

export const recordPaymentRequestSchema = z
  .object({
    paymentMethod: paymentMethodSchema,
    amount: billMoneySchema,
    tipAmount: billMoneySchema.optional(),
    referenceNumber: z.string().trim().max(255).optional(),
    tenders: z.array(paymentTenderInputSchema).min(2).max(4).optional(),
    /**
     * Client key for one payment attempt. A repeat with the same key is refused, so a double
     * submit cannot record the same money twice (REST-132).
     */
    idempotencyKey: z.string().trim().min(8).max(64).optional(),
    // WhatsApp receipt (REST-119)
    waPhone: z
      .string()
      .regex(/^\+91[6-9]\d{9}$/, 'Enter a valid Indian mobile number (+91 followed by 10 digits)')
      .optional(),
    waSendReceipt: z.boolean().optional(),
    /**
     * Answers BILL_PARTY_UNCONFIRMED: the seated party this bill belongs to, so paying it completes
     * their visit; null when the bill is another party's and the seated party stays at the table.
     */
    billPartyReservationId: z.string().uuid().nullable().optional(),
  })
  .strict();

/** A party staff seated at a table, as shown when asking whose bill or QR order it is. */
export const seatedPartySchema = z
  .object({
    reservationId: z.string().uuid(),
    guestName: z.string(),
    phoneNumber: z.string(),
    partySize: z.number().int(),
  })
  .strict();

/** 409 body when a bill's order isn't linked to the party seated at its table. */
export const billPartyUnconfirmedErrorSchema = errorResponseSchema
  .extend({
    statusCode: z.literal(409),
    code: z.literal(API_ERROR_CODES.BILL_PARTY_UNCONFIRMED),
    seatedParties: z.array(seatedPartySchema).min(1),
  })
  .strict();

/** Who received which tip: one row per waiter (null user = not attributed). */
export const tipBreakdownEntrySchema = z
  .object({
    userId: z.string().uuid().nullable(),
    name: z.string().nullable(),
    amount: billMoneySchema,
    qrShareId: z.string().uuid().optional(),
    razorpayPaymentId: z.string().optional(),
  })
  .strict();
export const tipBreakdownSchema = z.array(tipBreakdownEntrySchema);
export type TipBreakdownEntry = z.infer<typeof tipBreakdownEntrySchema>;

export const paymentSchema = z
  .object({
    id: z.string().uuid(),
    billId: z.string().uuid(),
    /** Null when a guest paid online or the gateway webhook settled the bill. */
    recordedByUserId: z.string().uuid().nullable(),
    paymentMethod: settledPaymentMethodSchema,
    amount: billMoneySchema,
    tipAmount: billMoneySchema,
    status: z.enum(['PENDING', 'COMPLETED', 'FAILED']),
    referenceNumber: z.string().nullable(),
    /** Why a FAILED attempt failed; null otherwise. */
    failureReason: z.string().nullable(),
    paidAt: z.string().datetime().nullable(),
    tenders: paymentTendersSchema.optional(),
    tipBreakdown: tipBreakdownSchema.optional(),
  })
  .strict();

export const recordPaymentResponseSchema = z
  .object({
    payment: paymentSchema,
    bill: billSchema,
    order: z
      .object({
        id: z.string().uuid(),
        /** SUBMITTED while the bill still has a balance (partial payment); COMPLETED when settled. */
        status: z.enum(['SUBMITTED', 'COMPLETED']),
        completedAt: z.string().datetime().nullable(),
      })
      .strict(),
    /** WhatsApp message log entry, present when waSendReceipt=true was requested. */
    waMessage: whatsAppMessageSchema.nullable().optional(),
  })
  .strict();

export const billInvoiceSchema = z
  .object({
    bill: billSchema,
    restaurant: z
      .object({
        name: z.string(),
        address: z.string().nullable(),
        gstNumber: z.string().nullable(),
      })
      .strict(),
    cgst: z.object({ rate: z.string(), amount: billMoneySchema }).strict(),
    sgst: z.object({ rate: z.string(), amount: billMoneySchema }).strict(),
    /** Liquor VAT, when charged (REST-133). */
    vat: z.object({ rate: z.string(), amount: billMoneySchema }).strict().nullable(),
    /** Optional service charge, when charged (REST-133). */
    serviceCharge: z.object({ rate: z.string(), amount: billMoneySchema }).strict().nullable(),
    // Read-only invoice summary, not a payment-recording request contract.
    payment: z
      .object({
        method: settledPaymentMethodSchema,
        tipAmount: billMoneySchema,
        amount: billMoneySchema,
        referenceNumber: z.string().nullable(),
        paidAt: z.string().datetime().nullable(),
        tenders: paymentTendersSchema.optional(),
        tipBreakdown: tipBreakdownSchema.optional(),
      })
      .strict()
      .nullable(),
  })
  .strict();

/** Split a root bill: equal by guest count, custom amounts, or by order item (REST-132). */
export const splitBillRequestSchema = z.discriminatedUnion('mode', [
  z
    .object({
      mode: z.literal('EQUAL'),
      guests: z.number().int().min(2).max(20),
      /** Optional labels, one per guest; defaults to "Guest 1", "Guest 2", ... */
      labels: z.array(z.string().trim().min(1).max(80)).max(20).optional(),
    })
    .strict(),
  z
    .object({
      mode: z.literal('CUSTOM'),
      shares: z
        .array(
          z
            .object({
              label: z.string().trim().min(1).max(80),
              amount: billMoneySchema.refine(
                (amount) => Number(amount) > 0,
                'Enter an amount over zero',
              ),
            })
            .strict(),
        )
        .min(2)
        .max(20),
    })
    .strict(),
  z
    .object({
      mode: z.literal('BY_ITEM'),
      shares: z
        .array(
          z
            .object({
              label: z.string().trim().min(1).max(80),
              items: z
                .array(
                  z
                    .object({
                      orderItemId: z.string().uuid(),
                      quantity: z.number().int().positive(),
                    })
                    .strict(),
                )
                .min(1),
            })
            .strict(),
        )
        .min(2)
        .max(20),
    })
    .strict(),
]);
export const splitBillResponseSchema = z
  .object({ parent: billSchema, children: z.array(billSchema) })
  .strict();

/** A logged attempt that did not take the money. It never counts toward the balance. */
export const recordFailedPaymentRequestSchema = z
  .object({
    paymentMethod: paymentMethodSchema,
    amount: billMoneySchema.refine((amount) => Number(amount) > 0, 'Enter an amount over zero'),
    tipAmount: billMoneySchema.optional(),
    referenceNumber: z.string().trim().max(255).optional(),
    failureReason: z.string().trim().min(1, 'Say why the payment failed').max(255),
  })
  .strict();
export const recordFailedPaymentResponseSchema = z.object({ payment: paymentSchema }).strict();
export const billPaymentsResponseSchema = z.array(paymentSchema);

export type Bill = z.infer<typeof billSchema>;
export type BillChild = z.infer<typeof billChildSchema>;
export type SplitBillRequest = z.infer<typeof splitBillRequestSchema>;
export type SplitBillResponse = z.infer<typeof splitBillResponseSchema>;
export type RecordFailedPaymentRequest = z.infer<typeof recordFailedPaymentRequestSchema>;
export type RecordFailedPaymentResponse = z.infer<typeof recordFailedPaymentResponseSchema>;
export type BillPayments = z.infer<typeof billPaymentsResponseSchema>;
export type BillListQuery = z.infer<typeof billListQuerySchema>;
export type BillTotalsQuery = z.infer<typeof billTotalsQuerySchema>;
export type BillTotals = z.infer<typeof billTotalsSchema>;
export type BillTableTotals = z.infer<typeof billTableTotalsSchema>;
export type BillSectionTotals = z.infer<typeof billSectionTotalsSchema>;
export type BillTableTotalsResponse = z.infer<typeof billTableTotalsResponseSchema>;
export type BillListResponse = z.infer<typeof billListResponseSchema>;
export type UpdateBillRequest = z.infer<typeof updateBillRequestSchema>;
export type ManagerApproval = z.infer<typeof managerApprovalSchema>;
export type UpdateServiceChargeRequest = z.infer<typeof updateServiceChargeRequestSchema>;
export type CompBillLineRequest = z.infer<typeof compBillLineRequestSchema>;
export type CancelBillRequest = z.infer<typeof cancelBillRequestSchema>;
export type BillInvoice = z.infer<typeof billInvoiceSchema>;

export type GenerateBillRequest = z.infer<typeof generateBillRequestSchema>;
export type PaymentMethod = z.infer<typeof paymentMethodSchema>;
export type RecordPaymentRequest = z.infer<typeof recordPaymentRequestSchema>;
export type SeatedParty = z.infer<typeof seatedPartySchema>;
export type BillPartyUnconfirmedError = z.infer<typeof billPartyUnconfirmedErrorSchema>;
export type Payment = z.infer<typeof paymentSchema>;
export type RecordPaymentResponse = z.infer<typeof recordPaymentResponseSchema>;

/** Where a bill print goes (REST-134). */
export const billPrintChannelSchema = z.enum(['A4', 'THERMAL_BROWSER', 'THERMAL_DIRECT']);
/** Recorded before a bill is printed from the browser; direct thermal records it server-side. */
export const recordBillPrintRequestSchema = z
  .object({
    channel: billPrintChannelSchema.exclude(['THERMAL_DIRECT']),
    approval: managerApprovalSchema.optional(),
  })
  .strict();
export const billPrintSchema = z
  .object({
    copy: z.enum(['PROFORMA', 'ORIGINAL', 'DUPLICATE']),
    printCount: z.number().int().nonnegative(),
  })
  .strict();
export const sendBillReceiptRequestSchema = z.discriminatedUnion('channel', [
  z
    .object({
      channel: z.literal('EMAIL'),
      email: z.string().trim().toLowerCase().email('Enter a valid email').max(255),
      saveToGuest: z.boolean().default(false),
    })
    .strict(),
  z
    .object({
      channel: z.literal('WHATSAPP'),
      phone: z.string().regex(/^\+\d{8,15}$/, 'Use +<country code><number>'),
    })
    .strict(),
]);
export const sendBillReceiptResponseSchema = z
  .object({ channel: z.enum(['EMAIL', 'WHATSAPP']), status: z.enum(['SENT', 'FAILED']) })
  .strict();

export type BillPrintChannel = z.infer<typeof billPrintChannelSchema>;
export type RecordBillPrintRequest = z.infer<typeof recordBillPrintRequestSchema>;
export type BillPrint = z.infer<typeof billPrintSchema>;
export type SendBillReceiptRequest = z.infer<typeof sendBillReceiptRequestSchema>;
export type SendBillReceiptResponse = z.infer<typeof sendBillReceiptResponseSchema>;
