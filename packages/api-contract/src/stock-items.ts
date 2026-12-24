import { z } from 'zod';

/** Mirrors the Prisma `Unit` enum. */
export const unitSchema = z.enum(['G', 'KG', 'ML', 'L', 'UNIT'], {
  errorMap: () => ({ message: 'Unit must be one of G, KG, ML, L, UNIT' }),
});

/** Ingredient master entry, as shown in the recipe picker. */
export const stockItemSchema = z
  .object({
    id: z.string().uuid(),
    name: z.string(),
    /** Default prep-waste buffer (percent) recipe lines inherit (REST-102). */
    wasteBufferPct: z.string(),
    /** Opening stock has been recorded; dishes using an unopened ingredient can't be ordered. */
    opened: z.boolean(),
  })
  .strict();

/**
 * A row of the recipe picker list (`GET /stock-items`): the entry plus its base unit and, for
 * liquids, the ml in one bottle (REST-158, so the bottle-to-peg wizard can read it with stock:read).
 */
export const stockItemListRowSchema = stockItemSchema
  .extend({
    baseUnit: z.enum(['G', 'ML', 'UNIT']).nullable(),
    unitVolumeMl: z.string().nullable(),
  })
  .strict();

export const stockItemListResponseSchema = z.array(stockItemListRowSchema);

export type Unit = z.infer<typeof unitSchema>;
export type StockItem = z.infer<typeof stockItemSchema>;
export type StockItemListRow = z.infer<typeof stockItemListRowSchema>;
export type StockItemListResponse = z.infer<typeof stockItemListResponseSchema>;
