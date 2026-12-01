import { z } from 'zod';

import { inventoryBaseUnitSchema } from './inventory';
import { kotDestinationSchema, orderSchema } from './orders';
import { kotStatusSchema } from './preparation';

/*
 * Voids (REST-115): a captain voids a whole order before prep or unsent / pending items; a manager
 * voids items the kitchen or bar has started. Voids after cooking are resolved on station phones.
 */

const id = z.string().uuid();
const timestamp = z.string().datetime();
const reasonName = z.string().trim().min(1, 'Enter a reason').max(80);
const note = z.string().trim().max(255);

export const voidReasonScopeSchema = z.enum(['ORDER', 'ITEM']);
export type VoidReasonScope = z.infer<typeof voidReasonScopeSchema>;

export const voidReasonSchema = z
  .object({
    id,
    scope: voidReasonScopeSchema,
    name: z.string(),
    /** "Other": the dialog asks for text. */
    requiresNote: z.boolean(),
    /** Loss Detective lists voids with this reason as innocent explanations. */
    usuallyInnocent: z.boolean(),
    isSystem: z.boolean(),
    isActive: z.boolean(),
    sortOrder: z.number().int(),
  })
  .strict();
export const voidReasonListResponseSchema = z.array(voidReasonSchema);
export const voidReasonListQuerySchema = z.object({
  scope: voidReasonScopeSchema.optional(),
  activeOnly: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
});
export const createVoidReasonRequestSchema = z
  .object({
    scope: voidReasonScopeSchema,
    name: reasonName,
    requiresNote: z.boolean().default(false),
    usuallyInnocent: z.boolean().default(false),
  })
  .strict();
export const updateVoidReasonRequestSchema = z
  .object({
    name: reasonName.optional(),
    requiresNote: z.boolean().optional(),
    usuallyInnocent: z.boolean().optional(),
    isActive: z.boolean().optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, 'Nothing to change');

export const VOID_RESOLUTION_STATUSES = [
  'NOT_REQUIRED',
  'PENDING_RESOLUTION',
  'LOGGED_AS_WASTE',
  'SERVED_ELSEWHERE',
  'RETURNED_TO_STOCK',
] as const;
export const voidResolutionStatusSchema = z.enum(VOID_RESOLUTION_STATUSES);
export type VoidResolutionStatus = z.infer<typeof voidResolutionStatusSchema>;

/** Void a whole order. Only while no ticket has left PENDING and nothing is paid. */
export const voidOrderRequestSchema = z
  .object({
    reasonId: id,
    note: note.optional(),
    /** true: free the table (Available); false: keep the guests seated (table stays Occupied). */
    releaseTable: z.boolean(),
  })
  .strict();

/**
 * Void units of one order line. Without `kotItemId`, units are taken unsent first, then from
 * pending tickets, then from started ones. Units on a started ticket need `order:void-sent`.
 */
export const voidOrderItemRequestSchema = z
  .object({
    /** Defaults to every active unit of the line. */
    quantity: z.number().int().positive().max(999).optional(),
    /** Void from this KOT line only (plain items; combo lines are voided by order line). */
    kotItemId: id.optional(),
    reasonId: id,
    note: note.optional(),
  })
  .strict();

const userRef = z.object({ id, name: z.string() }).strict();

/** One void action, as the resolution sheet, the evidence drawer and audit views show it. */
export const itemVoidSchema = z
  .object({
    id,
    orderId: id,
    orderItemId: id,
    kotId: id.nullable(),
    kotItemId: id.nullable(),
    kotNumber: z.string().nullable(),
    destination: kotDestinationSchema.nullable(),
    tableNumber: z.string(),
    itemName: z.string(),
    menuItemId: id,
    variantId: id.nullable(),
    quantity: z.number().int().positive(),
    kotStatusAtVoid: kotStatusSchema.nullable(),
    reason: z.string().describe('Reason name, plus the text typed for "Other"'),
    voidedBy: userRef.extend({ role: z.string().nullable().default(null) }),
    voidedAt: timestamp,
    resolutionStatus: voidResolutionStatusSchema,
    resolvedBy: userRef.nullable(),
    resolvedAt: timestamp.nullable(),
    resolutionNote: z.string().nullable(),
    wasteEntryId: id.nullable(),
    /**
     * Detail view only: the ingredients this void's share of the sale holds, i.e. what "put stock
     * back" returns or "log as waste" moves.
     */
    stock: z
      .array(
        z
          .object({
            stockItemId: id,
            name: z.string(),
            baseUnit: inventoryBaseUnitSchema.nullable(),
            quantity: z.string().describe('Base quantity (g, ml or unit)'),
          })
          .strict(),
      )
      .optional(),
  })
  .strict();

export const voidOrderResponseSchema = z
  .object({ order: orderSchema, voids: z.array(itemVoidSchema) })
  .strict();
export const voidOrderItemResponseSchema = voidOrderResponseSchema;

/** Voids after cooking still waiting for a resolution, optionally for one station. */
export const pendingVoidsQuerySchema = z.object({ destination: kotDestinationSchema.optional() });
export const pendingVoidsResponseSchema = z.array(itemVoidSchema);

/** Outcomes recorded directly. Logging as waste goes through the waste quick log. */
export const resolveVoidRequestSchema = z
  .object({
    action: z.enum(['SERVED_ELSEWHERE', 'RETURN_TO_STOCK']),
    note: note.optional(),
  })
  .strict();

export type VoidReason = z.infer<typeof voidReasonSchema>;
export type VoidReasonListResponse = z.infer<typeof voidReasonListResponseSchema>;
export type VoidReasonListQuery = z.infer<typeof voidReasonListQuerySchema>;
export type CreateVoidReasonRequest = z.infer<typeof createVoidReasonRequestSchema>;
export type UpdateVoidReasonRequest = z.infer<typeof updateVoidReasonRequestSchema>;
export type VoidOrderRequest = z.infer<typeof voidOrderRequestSchema>;
export type VoidOrderItemRequest = z.infer<typeof voidOrderItemRequestSchema>;
export type ItemVoid = z.infer<typeof itemVoidSchema>;
export type VoidOrderResponse = z.infer<typeof voidOrderResponseSchema>;
export type VoidOrderItemResponse = z.infer<typeof voidOrderItemResponseSchema>;
export type PendingVoidsQuery = z.infer<typeof pendingVoidsQuerySchema>;
export type ResolveVoidRequest = z.infer<typeof resolveVoidRequestSchema>;
