import { z } from 'zod';

import { dateOnlySchema, paginatedResponseSchema, paginationQuerySchema } from './common';
import { inventoryBaseUnitSchema } from './inventory';
import { unitSchema } from './stock-items';

/*
 * Waste management (REST-102): staff log waste with one photo, stock is deducted FIFO, and entries
 * beyond the recipe buffer that break the restaurant's limits are escalated for review.
 */

const id = z.string().uuid();
const timestamp = z.string().datetime();
const money = z.string().describe('Decimal string in rupees');
const decimal = z.string();

export const WASTE_ENTRY_STATUSES = [
  'LOGGED',
  'IN_BUFFER',
  'NEEDS_REVIEW',
  'ACKNOWLEDGED',
  'DISPUTED',
] as const;
export const wasteEntryStatusSchema = z.enum(WASTE_ENTRY_STATUSES);
export type WasteEntryStatus = z.infer<typeof wasteEntryStatusSchema>;
export const WASTE_STATUS_LABELS: Record<WasteEntryStatus, string> = {
  LOGGED: 'Logged',
  IN_BUFFER: 'In buffer',
  NEEDS_REVIEW: 'Needs review',
  ACKNOWLEDGED: 'Acknowledged',
  DISPUTED: 'Disputed',
};

export const wasteEscalationSchema = z.enum(['SINGLE_ENTRY', 'DAILY_THRESHOLD']);
export type WasteEscalation = z.infer<typeof wasteEscalationSchema>;
export const wasteSubjectSchema = z.enum(['DISH', 'INGREDIENT']);
export type WasteSubject = z.infer<typeof wasteSubjectSchema>;
export const wasteStationSchema = z.enum(['KITCHEN', 'BAR']);
export type WasteStation = z.infer<typeof wasteStationSchema>;

/** Photos are compressed on the phone; this is a generous server-side cap. */
export const WASTE_PHOTO_MAX_BYTES = 8 * 1024 * 1024;

// ---------------------------------------------------------------------------
// Policy
// ---------------------------------------------------------------------------

const percent = z
  .string()
  .regex(/^\d{1,2}(?:\.\d{1,2})?$/, 'Enter a percentage with up to 2 decimal places')
  .refine((value) => Number(value) > 0, 'The threshold must be above 0%');
const rupees = z
  .string()
  .regex(/^\d{1,9}(?:\.\d{1,2})?$/, 'Enter an amount with up to 2 decimal places')
  .refine((value) => Number(value) > 0, 'The limit must be above ₹0');

export const wastePolicySchema = z
  .object({
    /** Waste beyond the recipe buffer, as % of the day's food cost. */
    dailyThresholdPct: decimal,
    /** One entry costing more than this (beyond buffer) escalates immediately. */
    singleEntryLimit: money,
  })
  .strict();
export const updateWastePolicyRequestSchema = z
  .object({ dailyThresholdPct: percent, singleEntryLimit: rupees })
  .strict();

export const WASTE_POLICY_PRESETS = [
  { key: 'STRICT', label: 'Strict', dailyThresholdPct: '1.00', singleEntryLimit: '250.00' },
  {
    key: 'BALANCED',
    label: 'Balanced',
    dailyThresholdPct: '2.00',
    singleEntryLimit: '500.00',
    recommended: true,
  },
  { key: 'LENIENT', label: 'Lenient', dailyThresholdPct: '3.50', singleEntryLimit: '1000.00' },
] as const;

// ---------------------------------------------------------------------------
// Reasons
// ---------------------------------------------------------------------------

const reasonName = z.string().trim().min(1, 'Enter a reason').max(80);

export const wasteReasonSchema = z
  .object({
    id,
    name: z.string(),
    coveredByBuffer: z.boolean(),
    isSystem: z.boolean(),
    isActive: z.boolean(),
    sortOrder: z.number().int(),
  })
  .strict();
export const wasteReasonListResponseSchema = z.array(wasteReasonSchema);
export const wasteReasonListQuerySchema = z.object({
  activeOnly: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
});
export const createWasteReasonRequestSchema = z
  .object({ name: reasonName, coveredByBuffer: z.boolean().default(false) })
  .strict();
export const updateWasteReasonRequestSchema = z
  .object({
    name: reasonName.optional(),
    coveredByBuffer: z.boolean().optional(),
    isActive: z.boolean().optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, 'Nothing to change');

// ---------------------------------------------------------------------------
// Logging
// ---------------------------------------------------------------------------

const wasteQuantity = z
  .string({ required_error: 'Enter a quantity' })
  .regex(/^\d{1,7}(?:\.\d{1,3})?$/, 'Enter up to 3 decimal places')
  .refine((value) => Number(value) > 0, 'Quantity must be greater than zero');

export const wasteItemSchema = z.discriminatedUnion('subject', [
  z
    .object({
      subject: z.literal('DISH'),
      menuItemId: id,
      /** Required when the dish has portions (Half / Full). */
      variantId: id.optional(),
      /** Portions. */
      quantity: wasteQuantity,
    })
    .strict(),
  z
    .object({
      subject: z.literal('INGREDIENT'),
      stockItemId: id,
      quantity: wasteQuantity,
      /**
       * kg / g for G; L / ml for ML; units for UNIT. A liquid with `unitVolumeMl` also takes the
       * other side (units for an ml item, ml / L for a unit item).
       */
      unit: unitSchema,
      /**
       * Take it from this batch (REST-151: the batch "Record waste" in Inventory). It can't take
       * more than the batch has left.
       */
      batchId: id.optional(),
    })
    .strict(),
]);
export type WasteItem = z.infer<typeof wasteItemSchema>;

export const wasteEstimateRequestSchema = z
  .object({
    item: wasteItemSchema,
    reasonId: id,
    /**
     * Logging a dish voided after cooking started (REST-115): the cost comes from the sale that
     * already deducted it, and no stock is deducted a second time.
     */
    kotItemVoidId: id.optional(),
  })
  .strict();

export const createWasteEntryRequestSchema = wasteEstimateRequestSchema.extend({
  note: z.string().trim().max(500).optional(),
});

/** Multipart body: the `photo` file plus this JSON in the `entry` field. */
export const createWasteEntryFieldsSchema = z
  .object({
    entry: z
      .string({ required_error: 'Entry details are missing' })
      .transform((value, context) => {
        try {
          return JSON.parse(value) as unknown;
        } catch {
          context.addIssue({ code: z.ZodIssueCode.custom, message: 'Entry details are not JSON' });
          return z.NEVER;
        }
      })
      .pipe(createWasteEntryRequestSchema),
  })
  .strict();

export const wasteLineSchema = z
  .object({
    stockItemId: id,
    name: z.string(),
    baseUnit: inventoryBaseUnitSchema.nullable(),
    /** Base quantity removed (g, ml or unit). */
    quantity: decimal,
    cost: money,
    coveredQuantity: decimal,
    coveredCost: money,
    batchNumbers: z.array(z.string()),
    /** Ingredient balance after this entry; negative means a recount is needed. */
    stockAfter: decimal,
  })
  .strict();
export type WasteLine = z.infer<typeof wasteLineSchema>;

export const wasteDaySchema = z
  .object({
    day: dateOnlySchema,
    /** Cost of today's sales deductions (₹). */
    foodCost: money,
    /** Waste beyond the buffer counted so far today (₹). */
    countedCost: money,
    /** `countedCost` as % of `foodCost`; null before the first sale of the day. */
    percent: decimal.nullable(),
    thresholdPct: decimal,
    /** ₹ of counted waste left before the threshold; null before the first sale. */
    headroom: money.nullable(),
  })
  .strict();
export type WasteDay = z.infer<typeof wasteDaySchema>;

export const wasteEstimateResponseSchema = z
  .object({
    itemName: z.string(),
    lines: z.array(wasteLineSchema),
    cost: money,
    countedCost: money,
    /** What the entry would become if logged now. */
    status: z.enum(['LOGGED', 'IN_BUFFER', 'NEEDS_REVIEW']),
    escalation: wasteEscalationSchema.nullable(),
    singleEntryLimit: money,
    /** The day after this entry. */
    day: wasteDaySchema,
  })
  .strict();

const person = z.object({ id, name: z.string() }).strict();

export const wasteEntrySchema = z
  .object({
    id,
    subject: wasteSubjectSchema,
    itemName: z.string(),
    menuItemId: id.nullable(),
    stockItemId: id.nullable(),
    variantName: z.string().nullable(),
    quantity: decimal,
    /** Null for a dish (quantity is portions). */
    unit: unitSchema.nullable(),
    station: wasteStationSchema.nullable(),
    reason: z.object({ id, name: z.string() }).strict(),
    cost: money,
    countedCost: money,
    status: wasteEntryStatusSchema,
    escalation: wasteEscalationSchema.nullable(),
    note: z.string().nullable(),
    /** False while the photo is still to be added (logged from a display without a camera). */
    hasPhoto: z.boolean(),
    loggedBy: person,
    reviewedBy: person.nullable(),
    reviewedAt: timestamp.nullable(),
    disputeReason: z.string().nullable(),
    reviewNote: z.string().nullable(),
    localDay: dateOnlySchema,
    createdAt: timestamp,
    lines: z.array(wasteLineSchema),
  })
  .strict();
export type WasteEntry = z.infer<typeof wasteEntrySchema>;

export const wasteEntryListQuerySchema = paginationQuerySchema.extend({
  status: wasteEntryStatusSchema.optional(),
  reasonId: id.optional(),
  station: wasteStationSchema.optional(),
  q: z.string().trim().max(100).optional().describe('Item or person name'),
  from: dateOnlySchema.optional().describe('Restaurant-local day, inclusive'),
  to: dateOnlySchema.optional().describe('Restaurant-local day, inclusive'),
  mine: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true')
    .describe('Only my entries (always on without waste:read)'),
  photoMissing: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true')
    .describe('Only entries still waiting for their photo, from anyone'),
});
export const wasteEntryListResponseSchema = paginatedResponseSchema(wasteEntrySchema);

export const WASTE_DISPUTE_REASONS = [
  'Quantity looks wrong',
  'Not actually expired',
  'Photo unclear',
  'Recount needed',
] as const;

export const reviewWasteEntryRequestSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('ACKNOWLEDGE') }).strict(),
  z
    .object({
      action: z.literal('DISPUTE'),
      reason: z.enum(WASTE_DISPUTE_REASONS, {
        errorMap: () => ({ message: 'Pick what looks wrong' }),
      }),
      note: z.string().trim().max(500).optional(),
    })
    .strict(),
]);

// ---------------------------------------------------------------------------
// Picking what was wasted
// ---------------------------------------------------------------------------

export const wasteOptionsResponseSchema = z
  .object({
    dishes: z.array(
      z
        .object({
          id,
          name: z.string(),
          station: wasteStationSchema,
          variants: z.array(z.object({ id, name: z.string(), portionFactor: decimal }).strict()),
          /** Recipe cost of one (full) portion; null without a recipe or costs. */
          portionCost: money.nullable(),
          hasRecipe: z.boolean(),
          /** Entries in the last 7 days, for "Frequent". */
          recentCount: z.number().int(),
        })
        .strict(),
    ),
    ingredients: z.array(
      z
        .object({
          id,
          name: z.string(),
          baseUnit: inventoryBaseUnitSchema,
          /** ml in one unit (liquids); when set, ml / L / units can all be logged. */
          unitVolumeMl: decimal.nullable(),
          /** ₹ per base unit (g, ml or unit); null when unknown. */
          unitCost: decimal.nullable(),
          currentStock: decimal,
          recentCount: z.number().int(),
        })
        .strict(),
    ),
    reasons: z.array(wasteReasonSchema),
    singleEntryLimit: money,
  })
  .strict();

// ---------------------------------------------------------------------------
// Overview
// ---------------------------------------------------------------------------

export const wasteOverviewQuerySchema = z.object({
  station: wasteStationSchema.optional(),
});

export const wasteOverviewResponseSchema = z
  .object({
    today: wasteDaySchema,
    singleEntryLimit: money,
    totals: z
      .object({
        entries: z.number().int(),
        kitchen: z.number().int(),
        bar: z.number().int(),
        needsReview: z.number().int(),
        needsReviewCost: money,
        inBuffer: z.number().int(),
        /** Covered cost that did not count. */
        inBufferCost: money,
        /** All waste today before the buffer. */
        totalCost: money,
      })
      .strict(),
    /** Last 14 local days, oldest first. */
    trend: z.array(
      z
        .object({
          day: dateOnlySchema,
          percent: decimal.nullable(),
          countedCost: money,
          foodCost: money,
        })
        .strict(),
    ),
    byReason: z.array(z.object({ name: z.string(), cost: money }).strict()),
    byItem: z.array(z.object({ name: z.string(), cost: money }).strict()),
  })
  .strict();

export type WastePolicy = z.infer<typeof wastePolicySchema>;
export type UpdateWastePolicyRequest = z.infer<typeof updateWastePolicyRequestSchema>;
export type WasteReason = z.infer<typeof wasteReasonSchema>;
export type WasteReasonListResponse = z.infer<typeof wasteReasonListResponseSchema>;
export type WasteReasonListQuery = z.infer<typeof wasteReasonListQuerySchema>;
export type CreateWasteReasonRequest = z.infer<typeof createWasteReasonRequestSchema>;
export type UpdateWasteReasonRequest = z.infer<typeof updateWasteReasonRequestSchema>;
export type WasteEstimateRequest = z.infer<typeof wasteEstimateRequestSchema>;
export type CreateWasteEntryRequest = z.infer<typeof createWasteEntryRequestSchema>;
export type CreateWasteEntryFields = z.infer<typeof createWasteEntryFieldsSchema>;
export type WasteEstimateResponse = z.infer<typeof wasteEstimateResponseSchema>;
export type WasteEntryListQuery = z.infer<typeof wasteEntryListQuerySchema>;
export type WasteEntryListResponse = z.infer<typeof wasteEntryListResponseSchema>;
export type ReviewWasteEntryRequest = z.infer<typeof reviewWasteEntryRequestSchema>;
export type WasteOptionsResponse = z.infer<typeof wasteOptionsResponseSchema>;
export type WasteOverviewQuery = z.infer<typeof wasteOverviewQuerySchema>;
export type WasteOverviewResponse = z.infer<typeof wasteOverviewResponseSchema>;
