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
    /** Presets "Guest still pays" when the voided units were already started (REST-151). */
    chargeIfPrepared: z.boolean(),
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
    chargeIfPrepared: z.boolean().default(false),
  })
  .strict();
export const updateVoidReasonRequestSchema = z
  .object({
    name: reasonName.optional(),
    requiresNote: z.boolean().optional(),
    usuallyInnocent: z.boolean().optional(),
    chargeIfPrepared: z.boolean().optional(),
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
  'GIVEN_TO_GUEST',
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
    /**
     * "Guest still pays" (REST-151): keep the started units on the bill at full price. Defaults to
     * the reason's `chargeIfPrepared`; ignored when no voided unit was started.
     */
    chargeGuest: z.boolean().optional(),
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
    /** The units stayed on the bill at full price (REST-151). */
    chargedToGuest: z.boolean(),
    /** Set when the kitchen or bar wasted it from its display (REST-151). */
    stationWaste: z.enum(['AWAITING_CAPTAIN', 'REMADE', 'TAKEN_OFF_BILL']).nullable(),
    /**
     * "Served to another table" linked to that table's ticket line (REST-151): the dish's stock
     * was put back, since that ticket deducts it.
     */
    servedTo: z
      .object({ kotItemId: id, tableNumber: z.string(), kotNumber: z.string() })
      .strict()
      .nullable()
      .default(null),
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

/**
 * Send started units of a line to waste (REST-151). ORDER: from the order screen, the units come
 * off the bill and a photo is required. STATION: from the kitchen or bar display, one ticket line;
 * the units stay billed until the captain picks Remake or Take off bill, and the photo may follow.
 */
export const wasteOrderItemRequestSchema = z
  .object({
    source: z.enum(['ORDER', 'STATION']),
    /** Required for STATION: the ticket line being wasted. */
    kotItemId: id.optional(),
    quantity: z.number().int().positive().max(999),
    /** A waste reason (not a void reason). */
    wasteReasonId: id,
    note: z.string().trim().max(500).optional(),
    /**
     * ORDER only: "Guest still pays" (e.g. they changed their mind but accept the charge). The dish
     * is logged as waste and stays on the bill at full price. Ignored from a display.
     */
    chargeGuest: z.boolean().optional(),
  })
  .strict()
  .refine((input) => input.source !== 'STATION' || Boolean(input.kotItemId), {
    message: 'Pick the ticket line to waste',
    path: ['kotItemId'],
  });

/** Multipart body: an optional `photo` file plus this JSON in the `entry` field. */
export const wasteOrderItemFieldsSchema = z
  .object({
    entry: z
      .string({ required_error: 'Waste details are missing' })
      .transform((value, context) => {
        try {
          return JSON.parse(value) as unknown;
        } catch {
          context.addIssue({ code: z.ZodIssueCode.custom, message: 'Waste details are not JSON' });
          return z.NEVER;
        }
      })
      .pipe(wasteOrderItemRequestSchema),
  })
  .strict();

/**
 * Log an already-voided dish as waste (REST-151), from the void dialog right after the void
 * (ORDER: photo required) or from a kitchen / bar display (STATION: the photo may follow).
 */
export const wasteVoidRequestSchema = z
  .object({
    source: z.enum(['ORDER', 'STATION']),
    wasteReasonId: id,
    note: z.string().trim().max(500).optional(),
  })
  .strict();
export type WasteVoidRequest = z.infer<typeof wasteVoidRequestSchema>;

/** Multipart body: an optional `photo` file plus this JSON in the `entry` field. */
export const wasteVoidFieldsSchema = z
  .object({
    entry: z
      .string({ required_error: 'Waste details are missing' })
      .transform((value, context) => {
        try {
          return JSON.parse(value) as unknown;
        } catch {
          context.addIssue({ code: z.ZodIssueCode.custom, message: 'Waste details are not JSON' });
          return z.NEVER;
        }
      })
      .pipe(wasteVoidRequestSchema),
  })
  .strict();

/** The captain's answer to a dish the kitchen wasted: cook it again, or take it off the bill. */
export const settleKitchenWasteRequestSchema = z
  .object({ decision: z.enum(['REMAKE', 'TAKE_OFF_BILL']) })
  .strict();

/** Voids after cooking still waiting for a resolution, optionally for one station. */
export const pendingVoidsQuerySchema = z.object({ destination: kotDestinationSchema.optional() });
export const pendingVoidsResponseSchema = z.array(itemVoidSchema);

export const RESOLVE_VOID_ACTIONS = [
  'SERVED_ELSEWHERE',
  'RETURN_TO_STOCK',
  'GIVEN_TO_GUEST',
] as const;
export const resolveVoidActionSchema = z.enum(RESOLVE_VOID_ACTIONS);
export type ResolveVoidAction = z.infer<typeof resolveVoidActionSchema>;

/**
 * Outcomes a station may record for a void, by where and how far the dish got (REST-151). Logging
 * as waste (always allowed) goes through the waste quick log, so it is not listed here. A cooked
 * kitchen dish can't go back into stock; a bar item (sealed bottle or can) can. "Given to guest"
 * only fits a void the guest paid for.
 */
export function allowedVoidActions(entry: {
  destination: 'KITCHEN' | 'BAR' | null;
  kotStatusAtVoid: 'PENDING' | 'PREPARING' | 'READY' | 'COMPLETED' | null;
  chargedToGuest: boolean;
}): ResolveVoidAction[] {
  const status = entry.kotStatusAtVoid;
  if (status === null || status === 'PENDING') return [];
  if (status === 'PREPARING') {
    return [
      'RETURN_TO_STOCK',
      'SERVED_ELSEWHERE',
      ...(entry.chargedToGuest ? (['GIVEN_TO_GUEST'] as const) : []),
    ];
  }
  return [
    ...(entry.destination === 'BAR' ? (['RETURN_TO_STOCK'] as const) : []),
    'SERVED_ELSEWHERE',
    ...(entry.chargedToGuest ? (['GIVEN_TO_GUEST'] as const) : []),
  ];
}

/** Outcomes recorded directly. Logging as waste goes through the waste quick log. */
export const resolveVoidRequestSchema = z
  .object({
    action: resolveVoidActionSchema,
    note: note.optional(),
    /**
     * SERVED_ELSEWHERE only (REST-151): the other table's ticket line the dish went to. Its stock
     * goes back, since that ticket deducts the dish itself.
     */
    servedToKotItemId: id.optional(),
  })
  .strict()
  .refine((input) => !input.servedToKotItemId || input.action === 'SERVED_ELSEWHERE', {
    message: 'Only "Served to another table" takes a ticket line',
    path: ['servedToKotItemId'],
  });

/** Other tables' ticket lines a voided dish can be served to (REST-151). */
export const serveTargetSchema = z
  .object({
    kotItemId: id,
    tableNumber: z.string(),
    kotNumber: z.string(),
    itemName: z.string(),
    status: kotStatusSchema,
    /** Units on the line not yet covered by another voided dish. */
    free: z.number().int().positive(),
  })
  .strict();
export const serveTargetsResponseSchema = z.array(serveTargetSchema);
export type ServeTarget = z.infer<typeof serveTargetSchema>;

/**
 * The signed-in user's active void restriction (from a Loss Detective case): until then, their
 * voids after cooking need another manager. Null when there is none.
 */
export const myVoidRestrictionResponseSchema = z
  .object({ restriction: z.object({ until: timestamp }).strict().nullable() })
  .strict();

export type VoidReason = z.infer<typeof voidReasonSchema>;
export type WasteOrderItemRequest = z.infer<typeof wasteOrderItemRequestSchema>;
export type SettleKitchenWasteRequest = z.infer<typeof settleKitchenWasteRequestSchema>;
export type MyVoidRestrictionResponse = z.infer<typeof myVoidRestrictionResponseSchema>;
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
