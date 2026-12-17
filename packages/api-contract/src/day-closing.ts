import { z } from 'zod';

import { billMoneySchema } from './bills';
import { dateOnlySchema } from './common';

/** A signed money amount: variances can be negative. */
const signedMoneySchema = z.string().regex(/^-?\d{1,10}\.\d{2}$/);

// ---------------------------------------------------------------------------
// Settings – GET/PUT /restaurant/settings/day-closing
// ---------------------------------------------------------------------------

export const dayClosingSettingsSchema = z
  .object({
    /** Minutes after local midnight when the business day rolls over (00:00–08:00). */
    cutoffMinute: z.number().int().min(0).max(480),
    /** A cash variance above this (either way) needs a note to close the day. */
    cashVarianceAlert: billMoneySchema,
  })
  .strict();

export const updateDayClosingSettingsRequestSchema = dayClosingSettingsSchema;
export const dayClosingSettingsResponseSchema = dayClosingSettingsSchema;

export type DayClosingSettings = z.infer<typeof dayClosingSettingsSchema>;
export type UpdateDayClosingSettingsRequest = z.infer<typeof updateDayClosingSettingsRequestSchema>;
export type DayClosingSettingsResponse = z.infer<typeof dayClosingSettingsResponseSchema>;

// ---------------------------------------------------------------------------
// Reconciliation snapshot
// ---------------------------------------------------------------------------

export const dayClosingTotalsSchema = z.object({
  bills: z.object({
    paidCount: z.number().int(),
    cancelledCount: z.number().int(),
    cancelledTotal: billMoneySchema,
    subtotal: billMoneySchema,
    discount: billMoneySchema,
    taxableValue: billMoneySchema,
    gst: billMoneySchema,
    total: billMoneySchema,
  }),
  /** Tips are inside the method amounts; shown separately for information. */
  tips: billMoneySchema,
  /** Money taken per method, split tenders counted per leg, tips included. */
  methods: z.object({
    CASH: billMoneySchema,
    CARD: billMoneySchema,
    UPI: billMoneySchema,
  }),
  payments: z.number().int(),
});

export const dayClosingAttentionSchema = z.object({
  lossFlags: z.object({
    total: z.number().int(),
    byKind: z.object({
      VOID_AFTER_COOKING: z.number().int(),
      REPEATED_VOIDS: z.number().int(),
      BILL_CANCELLED_AFTER_COOKING: z.number().int(),
      LARGE_DISCOUNT: z.number().int(),
    }),
  }),
  openLossCases: z.number().int(),
  wasteNeedsReview: z.number().int(),
  openFoodIncidents: z.number().int(),
  cancelledBills: z.number().int(),
  cashVarianceAlert: z.boolean(),
  carriedOrders: z.number().int(),
  carriedBills: z.number().int(),
});

export const dayClosingBlockersSchema = z.object({
  openOrders: z.array(
    z.object({
      id: z.string().uuid(),
      tableNumber: z.string(),
      status: z.string(),
      openedAt: z.string().datetime(),
    }),
  ),
  openBills: z.array(
    z.object({
      id: z.string().uuid(),
      billNumber: z.string(),
      tableNumber: z.string(),
      totalAmount: billMoneySchema,
    }),
  ),
});

export const dayClosingStatusSchema = z.enum(['OPEN', 'CLOSED']);

export const dayClosingRecordSchema = z.object({
  id: z.string().uuid(),
  businessDate: dateOnlySchema,
  status: dayClosingStatusSchema,
  openedAt: z.string().datetime(),
  closedAt: z.string().datetime().nullable(),
  closedBy: z.object({ id: z.string().uuid(), name: z.string() }).nullable(),
  expectedCash: billMoneySchema,
  countedCash: billMoneySchema.nullable(),
  cashVariance: signedMoneySchema.nullable(),
  totals: dayClosingTotalsSchema,
  attention: dayClosingAttentionSchema,
  notes: z.string().nullable(),
  forceClosed: z.boolean(),
  overrideReason: z.string().nullable(),
  carriedOrders: z.number().int(),
  carriedBills: z.number().int(),
  /** Backfilled from history: closed without a reconciliation. */
  legacy: z.boolean(),
  reopenedAt: z.string().datetime().nullable(),
  reopenedBy: z.object({ id: z.string().uuid(), name: z.string() }).nullable(),
  reopenReason: z.string().nullable(),
  /** Restaurant currency and timezone, so the stored snapshot prints without another request. */
  currency: z.string(),
  timezone: z.string(),
});

export const dayClosingListSchema = z.object({ items: z.array(dayClosingRecordSchema) });

// ---------------------------------------------------------------------------
// Preview – GET /day-closing/preview
// ---------------------------------------------------------------------------

export const dayClosingPreviewQuerySchema = z.object({ date: dateOnlySchema.optional() }).strict();

export const dayClosingPreviewSchema = z.object({
  businessDate: dateOnlySchema,
  currency: z.string(),
  status: dayClosingStatusSchema,
  totals: dayClosingTotalsSchema,
  blockers: dayClosingBlockersSchema,
  attention: dayClosingAttentionSchema,
  canClose: z.boolean(),
  /** Only the owner may close with open orders or bills still on the day. */
  canOverride: z.boolean(),
  /** Earlier days with sales that were never closed. */
  earlierUnclosed: z.array(dateOnlySchema),
  /** The stored snapshot when the day is already closed. */
  closing: dayClosingRecordSchema.nullable(),
});

// ---------------------------------------------------------------------------
// Close / reopen
// ---------------------------------------------------------------------------

export const closeDayRequestSchema = z
  .object({
    date: dateOnlySchema,
    countedCash: billMoneySchema,
    /** Required when the cash variance is above the restaurant's alert threshold. */
    notes: z.string().trim().max(500).optional(),
    /** Owner only: close with open orders or bills, which carry to the next business day. */
    override: z
      .object({ reason: z.string().trim().min(3).max(255) })
      .strict()
      .optional(),
  })
  .strict();

export const reopenDayRequestSchema = z
  .object({ reason: z.string().trim().min(3).max(255) })
  .strict();

export type DayClosingTotals = z.infer<typeof dayClosingTotalsSchema>;
export type DayClosingAttention = z.infer<typeof dayClosingAttentionSchema>;
export type DayClosingBlockers = z.infer<typeof dayClosingBlockersSchema>;
export type DayClosingRecord = z.infer<typeof dayClosingRecordSchema>;
export type DayClosingList = z.infer<typeof dayClosingListSchema>;
export type DayClosingPreviewQuery = z.infer<typeof dayClosingPreviewQuerySchema>;
export type DayClosingPreview = z.infer<typeof dayClosingPreviewSchema>;
export type CloseDayRequest = z.infer<typeof closeDayRequestSchema>;
export type ReopenDayRequest = z.infer<typeof reopenDayRequestSchema>;
