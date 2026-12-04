import { z } from 'zod';

import { paginatedResponseSchema, paginationQuerySchema } from './common';
import { inventoryBaseUnitSchema } from './inventory';
import { unitSchema } from './stock-items';

/*
 * Stock counts (REST-94). A manager starts one open count (DRAFT) per restaurant, staff fill in
 * lines (last write wins), and submit snapshots the system quantity for Loss Detective. Submitting
 * never touches stock; "Apply counts to stock" posts ADJUSTMENT movements afterwards.
 */

const id = z.string().uuid();
const timestamp = z.string().datetime();
const decimal = z.string();
const countQuantity = z
  .string()
  .regex(/^\d{1,9}(?:\.\d{1,3})?$/, 'Enter a quantity with up to 3 decimal places');

export const STOCK_COUNT_STATUSES = ['DRAFT', 'SUBMITTED', 'CANCELLED'] as const;
export const stockCountStatusSchema = z.enum(STOCK_COUNT_STATUSES);
export type StockCountStatus = z.infer<typeof stockCountStatusSchema>;

/** "CS-0031". */
export function stockCountLabel(number: number): string {
  return `CS-${String(number).padStart(4, '0')}`;
}

export const startStockCountRequestSchema = z
  .object({
    /** Defaults to the restaurant's blind setting; only `loss:read` holders may turn it off. */
    blind: z.boolean().optional(),
    /** Spot count: only these ingredients. Omitted = every ingredient with stock. */
    stockItemIds: z
      .array(id)
      .min(1, 'Pick at least one ingredient')
      .max(500)
      .refine((ids) => new Set(ids).size === ids.length, 'An ingredient is listed twice')
      .optional(),
    note: z.string().trim().max(500).optional(),
  })
  .strict();

/** Counted amount in any unit that fits the ingredient (kg/g, L/ml, units; bottles with a size). */
export const upsertStockCountLineRequestSchema = z
  .object({ quantity: countQuantity, unit: unitSchema })
  .strict();

/** COUNTED by hand, or ASSUMED from system stock by "Fill with expected". */
export const stockCountLineSourceSchema = z.enum(['COUNTED', 'ASSUMED']);
export type StockCountLineSource = z.infer<typeof stockCountLineSourceSchema>;

export const stockCountListQuerySchema = paginationQuerySchema.extend({
  status: stockCountStatusSchema.optional(),
});

const userRef = z.object({ id, name: z.string() }).strict();

export const stockCountSummarySchema = z
  .object({
    id,
    number: z.number().int(),
    status: stockCountStatusSchema,
    blind: z.boolean(),
    /** Limited to some ingredients. */
    spot: z.boolean(),
    note: z.string(),
    startedBy: userRef,
    startedAt: timestamp,
    submittedBy: userRef.nullable(),
    submittedAt: timestamp.nullable(),
    appliedBy: userRef.nullable(),
    appliedAt: timestamp.nullable(),
    /** Ingredients counted so far. */
    countedItems: z.number().int(),
  })
  .strict();
export const stockCountListResponseSchema = paginatedResponseSchema(stockCountSummarySchema);

export const stockCountLineSchema = z
  .object({
    /** Base units (g, ml, unit). */
    countedQuantity: decimal,
    enteredQuantity: decimal,
    enteredUnit: unitSchema,
    source: stockCountLineSourceSchema,
    /** Who counted it, or who pressed "Fill with expected" for an assumed line. */
    countedBy: userRef,
    countedAt: timestamp,
    /** System quantity at the moment it was counted; set on submit. */
    systemQuantity: decimal.nullable(),
    /** counted − system, once submitted. */
    difference: decimal.nullable(),
  })
  .strict();

export const stockCountSheetItemSchema = z
  .object({
    stockItemId: id,
    name: z.string(),
    baseUnit: inventoryBaseUnitSchema,
    /** ml in one unit for liquids; lets bottles be counted for an ml item and vice versa. */
    unitVolumeMl: decimal.nullable(),
    /** A daily spot count is asked for (Loss Detective case action). */
    dueToday: z.boolean(),
    /** Stock went below zero or waste was disputed. */
    recountNeeded: z.boolean(),
    /** Never counted in a submitted count before (open counts only), so "Fill with expected" can take it. */
    firstCount: z.boolean(),
    /** What the system expects on hand now; null while a blind count is open. */
    expectedQuantity: decimal.nullable(),
    line: stockCountLineSchema.nullable(),
  })
  .strict();

export const stockCountSheetSchema = stockCountSummarySchema
  .extend({
    /** Grouped by storage area (null = not set, listed last). Due-today items come first. */
    areas: z.array(
      z.object({ name: z.string().nullable(), items: z.array(stockCountSheetItemSchema) }).strict(),
    ),
    totalItems: z.number().int(),
  })
  .strict();

export type StartStockCountRequest = z.infer<typeof startStockCountRequestSchema>;
export type UpsertStockCountLineRequest = z.infer<typeof upsertStockCountLineRequestSchema>;
export type StockCountListQuery = z.infer<typeof stockCountListQuerySchema>;
export type StockCountSummary = z.infer<typeof stockCountSummarySchema>;
export type StockCountListResponse = z.infer<typeof stockCountListResponseSchema>;
export type StockCountLine = z.infer<typeof stockCountLineSchema>;
export type StockCountSheetItem = z.infer<typeof stockCountSheetItemSchema>;
export type StockCountSheet = z.infer<typeof stockCountSheetSchema>;
