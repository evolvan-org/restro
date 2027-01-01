import { z } from 'zod';

import {
  dateOnlySchema,
  errorResponseSchema,
  paginatedResponseSchema,
  paginationQuerySchema,
} from './common';
import { servingGroupSchema, taxClassSchema } from './menu-categories';
import { orderSelectionSnapshotSchema } from './order-selections';
import { kotStatusSchema, preparationSchema } from './preparation';
import { dispatchSettingsSchema } from './restaurant-settings';
import { servingTypeSchema } from './serving-types';
import { openQrVisitSchema, tableActiveQrSessionSchema } from './tables';
import { thermalTicketPrintStatusSchema } from './thermal-printing';

export const orderStatusSchema = z.enum(['OPEN', 'SUBMITTED', 'COMPLETED', 'CANCELLED']);

export const orderItemSchema = z
  .object({
    id: z.string().uuid(),
    menuItemId: z.string().uuid(),
    name: z.string(),
    /** Portion ordered (e.g. "Half"); null for items without portions. */
    variantId: z.string().uuid().nullable(),
    variantName: z.string().nullable(),
    itemType: servingTypeSchema,
    quantity: z.number().int().positive(),
    sentQuantity: z
      .number()
      .int()
      .min(0)
      .describe('Units already on a KOT; the remainder (quantity - sentQuantity) is unsent'),
    voidedQuantity: z
      .number()
      .int()
      .min(0)
      .default(0)
      .describe('Sent units voided (REST-115); active units = quantity - voidedQuantity'),
    chargedVoidQuantity: z
      .number()
      .int()
      .min(0)
      .default(0)
      .describe('Of the voided units, those still billed ("guest still pays", REST-151)'),
    /** How the line is taxed: GST or liquor VAT (REST-133). */
    taxClass: taxClassSchema,
    /** Billed units given free (REST-133). */
    compedQuantity: z.number().int().min(0),
    /**
     * Units the kitchen or bar wasted from its display, still on the bill until the captain picks
     * Remake or Take off bill (REST-151).
     */
    kitchenWaste: z
      .array(
        z.object({ voidId: z.string().uuid(), quantity: z.number().int().positive() }).strict(),
      )
      .default([]),
    /** Active sent units per kitchen stage, for the void dialog and the line's status chip. */
    kitchen: z
      .array(z.object({ status: kotStatusSchema, quantity: z.number().int().positive() }).strict())
      .default([]),
    /** Served 1st, 2nd or 3rd (REST-182). */
    servingGroup: servingGroupSchema,
    /** The menu category's usual group, for "Use menu order". */
    menuServingGroup: servingGroupSchema,
    lineTotal: z
      .string()
      .describe('Billed units (active plus charged voids) times unit price, 2 fraction digits'),
    unitPrice: z.string().describe('Price snapshot as a decimal string with 2 fraction digits'),
    specialInstructions: z.string().nullable(),
    selections: orderSelectionSnapshotSchema.nullable().optional(),
    status: z.enum(['ACTIVE', 'CANCELLED']),
    stockUsageIssues: z.array(z.string()).optional(),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
  })
  .strict();

export const orderGuestSummarySchema = z
  .object({
    id: z.string().uuid(),
    guestName: z.string(),
    phoneNumber: z.string(),
  })
  .strict();

export const orderReservationSummarySchema = z
  .object({
    id: z.string().uuid(),
    partySize: z.number().int(),
    status: z.enum(['BOOKED', 'SEATED', 'COMPLETED', 'CANCELLED', 'NO_SHOW']),
    reservationAt: z.string().datetime(),
    guest: orderGuestSummarySchema,
  })
  .strict();

export const orderSchema = z
  .object({
    id: z.string().uuid(),
    tableId: z.string().uuid(),
    table: z
      .object({
        id: z.string().uuid(),
        tableNumber: z.string(),
        /** Tables merged into this one while the group is live (REST-117). */
        mergedTableNumbers: z.array(z.string()).default([]),
      })
      .strict(),
    reservationId: z.string().uuid().nullable(),
    reservation: orderReservationSummarySchema.nullable().default(null),
    qrSession: tableActiveQrSessionSchema.nullable().default(null),
    createdByUserId: z.string().uuid(),
    guestCount: z.number().int().positive().nullable().default(null),
    status: orderStatusSchema,
    readyToServe: z
      .boolean()
      .describe('True when at least one KOT exists and all KOTs are COMPLETED; derived read only'),
    kitchenStarted: z
      .boolean()
      .describe('A station has started a ticket, so the order can no longer be voided as a whole'),
    /** Latest serving group the captain started (REST-182). */
    servingGroup: servingGroupSchema,
    /** The lowest group still waiting for the captain; null when none is. */
    nextServingGroup: z
      .object({
        group: servingGroupSchema,
        itemCount: z.number().int().positive().describe('Order lines waiting in this group'),
        reminder: z.boolean().describe('Everything started has been served'),
      })
      .strict()
      .nullable(),
    notes: z.string().nullable(),
    openedAt: z.string().datetime(),
    completedAt: z.string().datetime().nullable(),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
    items: z.array(orderItemSchema),
    total: z.string().describe('Sum of ACTIVE lines as a decimal string with 2 fraction digits'),
    /**
     * Rates and saved discount the bill uses (the restaurant defaults before a bill exists).
     * `serviceChargeRate` is '0.00' when off or removed (REST-133).
     */
    billing: z
      .object({
        gstRate: z.string(),
        vatRate: z.string(),
        serviceChargeRate: z.string(),
        discountAmount: z.string(),
      })
      .strict()
      .optional(),
  })
  .strict();

export const createOrderRequestSchema = z
  .object({
    tableId: z.string().uuid('Table id must be a UUID'),
    reservationId: z.string().uuid('Select an active reservation'),
    /** Covers; defaults to the reservation's party size (REST-94 bill-per-cover checks). */
    guestCount: z.number().int().min(1, 'At least 1 guest').max(99).optional(),
    /**
     * Staff confirm the booking is the party already ordering at the table by QR (the visit from a
     * `TABLE_HAS_OPEN_QR_VISIT` 409). Only allowed while no party is linked to that visit.
     */
    attachToOpenOrder: openQrVisitSchema.optional(),
  })
  .strict();

export const currentOrderQuerySchema = z
  .object({ tableId: z.string().uuid('Table id must be a UUID') })
  .strict();

export const completeOrderResponseSchema = orderSchema;

/** Preserve the standard error fields while allowing the client to resume the existing order. */
export const orderAlreadyOpenErrorSchema = errorResponseSchema
  .extend({ statusCode: z.literal(409), existingOrder: orderSchema })
  .strict();

export type Order = z.infer<typeof orderSchema>;
export type OrderItem = z.infer<typeof orderItemSchema>;
export type CreateOrderRequest = z.infer<typeof createOrderRequestSchema>;
export type CurrentOrderQuery = z.infer<typeof currentOrderQuerySchema>;
export type CompleteOrderResponse = z.infer<typeof completeOrderResponseSchema>;
export type OrderAlreadyOpenError = z.infer<typeof orderAlreadyOpenErrorSchema>;

/**
 * Adding an item identical to an active line (same item, note and price snapshot) raises that
 * line's quantity, even if part of it was already sent; the next KOT carries only the unsent
 * remainder. Otherwise it creates a new line with its own price snapshot.
 */
export const addOrderItemRequestSchema = z
  .object({
    menuItemId: z.string().uuid(),
    /** Required when the item has portions; the line takes that portion's price. */
    variantId: z.string().uuid().optional(),
    modifierIds: z
      .array(z.string().uuid())
      .max(400)
      .refine((ids) => new Set(ids).size === ids.length, 'Select each option only once')
      .optional(),
    quantity: z.number().int().min(1).max(2147483647),
    specialInstructions: z.string().max(255).optional(),
  })
  .strict();

export const orderItemMutationResponseSchema = z
  .object({
    item: orderItemSchema,
    order: orderSchema,
  })
  .strict();

export type AddOrderItemRequest = z.infer<typeof addOrderItemRequestSchema>;
export type OrderItemMutationResponse = z.infer<typeof orderItemMutationResponseSchema>;

export const updateOrderItemQuantityRequestSchema = addOrderItemRequestSchema.pick({
  quantity: true,
});

export const updateOrderItemInstructionsRequestSchema = z
  .object({
    specialInstructions: z
      .string()
      .trim()
      .max(255)
      .nullable()
      .transform((value) => value || null),
  })
  .strict();

export type UpdateOrderItemQuantityRequest = z.infer<typeof updateOrderItemQuantityRequestSchema>;
export type UpdateOrderItemInstructionsRequest = z.infer<
  typeof updateOrderItemInstructionsRequestSchema
>;

export const kotDestinationSchema = z.enum(['KITCHEN', 'BAR']);
export { kotStatusSchema } from './preparation';

export const kotItemSchema = z
  .object({
    id: z.string().uuid(),
    orderItemId: z.string().uuid(),
    menuItemId: z.string().uuid(),
    name: z.string(),
    quantity: z.number().int().positive(),
    specialInstructions: z.string().nullable(),
    status: kotStatusSchema,
    stockUsageIssue: z.string().nullable().optional(),
    /** Units voided after sending (REST-115): shown struck through with a VOIDED badge. */
    voidedQuantity: z.number().int().min(0).default(0),
    /** Served 1st, 2nd or 3rd (REST-182). */
    servingGroup: servingGroupSchema,
    /** When the captain started this dish's group; null while it waits. */
    calledAt: z.string().datetime().nullable(),
    readyQuantity: z.number().int().min(0).describe('Units ticked off, including those served'),
    servedQuantity: z.number().int().min(0).describe('Of the ready units, those sent to the table'),
    /** Reason of the latest void on this line, for the station screen. */
    voidReason: z.string().nullable().default(null),
    /**
     * REST-151: voided dishes from other tables served in its place, so the kitchen doesn't cook
     * those units again.
     */
    coveredBy: z
      .array(z.object({ tableNumber: z.string(), quantity: z.number().int().positive() }).strict())
      .default([]),
  })
  .strict();

export const kotSchema = z
  .object({
    id: z.string().uuid(),
    orderId: z.string().uuid(),
    kotNumber: z.string().regex(/^KOT-\d{6,}$/),
    destination: kotDestinationSchema,
    status: kotStatusSchema,
    preparation: preparationSchema.optional(),
    printStatus: thermalTicketPrintStatusSchema.nullable().optional(),
    createdAt: z.string().datetime(),
    items: z.array(kotItemSchema),
  })
  .strict();

export const fireOrderRequestSchema = z.object({}).strict();

export const fireOrderResponseSchema = z
  .object({
    kots: z.array(kotSchema).min(1).max(2),
    order: orderSchema,
  })
  .strict();

export type KotDestination = z.infer<typeof kotDestinationSchema>;
export type KotStatus = z.infer<typeof kotStatusSchema>;
export type KotItem = z.infer<typeof kotItemSchema>;
export type Kot = z.infer<typeof kotSchema>;
export type FireOrderRequest = z.infer<typeof fireOrderRequestSchema>;
export type FireOrderResponse = z.infer<typeof fireOrderResponseSchema>;

/** The statuses a station screen works: everything not yet COMPLETED. */
export const ACTIVE_KOT_STATUSES = ['PENDING', 'PREPARING', 'READY'] as const satisfies KotStatus[];

export const kotQueueItemSchema = kotSchema.extend({
  table: z
    .object({
      id: z.string().uuid(),
      tableNumber: z.string(),
      mergedTableNumbers: z.array(z.string()).default([]),
      section: z.object({ id: z.string().uuid(), name: z.string() }).strict(),
    })
    .strict(),
  /** Present on tickets from an approved guest QR round: "QR · approved by <name>". */
  qr: z
    .object({
      approvedBy: z.string(),
      /** When the chef's Ready reached the guest's tracker. */
      guestNotifiedAt: z.string().datetime().nullable(),
    })
    .strict()
    .nullable()
    .default(null),
});

/** A complete active station snapshot, without pagination. */
export const kotBoardQuerySchema = z.object({ destination: kotDestinationSchema }).strict();
export const kotBoardResponseSchema = z.object({ data: z.array(kotQueueItemSchema) }).strict();
export type KotBoardQuery = z.infer<typeof kotBoardQuerySchema>;
export type KotBoardResponse = z.infer<typeof kotBoardResponseSchema>;

export const kotQueueQuerySchema = paginationQuerySchema
  .extend({
    destination: kotDestinationSchema,
    status: z
      .union([kotStatusSchema, z.array(kotStatusSchema).min(1)])
      .optional()
      .transform((value) =>
        value === undefined ? ACTIVE_KOT_STATUSES : typeof value === 'string' ? [value] : value,
      ),
  })
  .strict();

export const kotQueueResponseSchema = paginatedResponseSchema(kotQueueItemSchema);

export type KotQueueItem = z.infer<typeof kotQueueItemSchema>;
export type KotQueueQuery = z.infer<typeof kotQueueQuerySchema>;
export type KotQueueResponse = z.infer<typeof kotQueueResponseSchema>;

const dispatchTableSchema = kotQueueItemSchema.shape.table;

/** A dish on a slip: only the units that are ready and not yet sent (REST-182). */
export const dispatchItemSchema = z
  .object({
    kotItemId: z.string().uuid(),
    name: z.string(),
    quantity: z.number().int().positive(),
    totalQuantity: z.number().int().positive().describe('Units ordered, less any voided'),
    servingGroup: servingGroupSchema,
    specialInstructions: z.string().nullable(),
    coveredBy: kotItemSchema.shape.coveredBy,
  })
  .strict();

/** REST-180: one slip on the Dispatch screen, holding what is ready for an order. */
export const dispatchOrderSchema = z
  .object({
    orderId: z.string().uuid(),
    table: dispatchTableSchema,
    captainName: z.string().nullable(),
    /** Started dishes of this table that aren't fully ready yet. */
    cookingCount: z.number().int().nonnegative(),
    /** When the longest-waiting dish on this slip became ready. */
    readySince: z.string().datetime(),
    tickets: z
      .array(
        z
          .object({
            id: z.string().uuid(),
            kotNumber: z.string(),
            destination: kotDestinationSchema,
            items: z.array(dispatchItemSchema).min(1),
          })
          .strict(),
      )
      .min(1),
  })
  .strict();

/** A ticket with started dishes that will reach dispatch once its station marks them ready. */
export const dispatchCookingSchema = z
  .object({
    kotId: z.string().uuid(),
    orderId: z.string().uuid(),
    table: dispatchTableSchema,
    destination: kotDestinationSchema,
    status: z.enum(['PENDING', 'PREPARING']),
    sentAt: z.string().datetime(),
  })
  .strict();

export const dispatchBoardResponseSchema = z
  .object({
    settings: dispatchSettingsSchema,
    sections: z.array(z.object({ id: z.string().uuid(), name: z.string() }).strict()),
    ready: z.array(dispatchOrderSchema),
    cooking: z.array(dispatchCookingSchema),
  })
  .strict();

const uniqueBy =
  <T>(key: (entry: T) => string) =>
  (entries: T[]): boolean =>
    new Set(entries.map(key)).size === entries.length;

/** Sends exactly what the slip shows, or nothing when any of it changed. */
export const sendDispatchRequestSchema = z
  .object({
    orderId: z.string().uuid(),
    items: z
      .array(
        z.object({ kotItemId: z.string().uuid(), quantity: z.number().int().positive() }).strict(),
      )
      .min(1)
      .max(500)
      .refine(
        uniqueBy(({ kotItemId }) => kotItemId),
        'Dishes must not repeat',
      ),
  })
  .strict();
export const sendDispatchResponseSchema = sendDispatchRequestSchema;

export type DispatchOrder = z.infer<typeof dispatchOrderSchema>;
export type DispatchItem = z.infer<typeof dispatchItemSchema>;
export type DispatchCooking = z.infer<typeof dispatchCookingSchema>;
export type DispatchBoardResponse = z.infer<typeof dispatchBoardResponseSchema>;
export type SendDispatchRequest = z.infer<typeof sendDispatchRequestSchema>;
export type SendDispatchResponse = z.infer<typeof sendDispatchResponseSchema>;

/**
 * Dish-level progress (REST-182). START begins called dishes; READY sets how many units are ready
 * (lower to undo, never below what was served); SERVE completes ready units where dispatch is off.
 */
export const updateKotItemsRequestSchema = z.discriminatedUnion('action', [
  z
    .object({
      action: z.literal('START'),
      itemIds: z
        .array(z.string().uuid())
        .min(1)
        .refine(
          uniqueBy((id) => id),
          'Dishes must not repeat',
        ),
    })
    .strict(),
  z
    .object({
      action: z.literal('READY'),
      items: z
        .array(
          z
            .object({
              id: z.string().uuid(),
              expectedReadyQuantity: z
                .number()
                .int()
                .min(0)
                .describe('Ready units the caller saw; stale writes return 409'),
              readyQuantity: z.number().int().min(0),
            })
            .strict(),
        )
        .min(1)
        .refine(
          uniqueBy(({ id }) => id),
          'Dishes must not repeat',
        ),
    })
    .strict(),
  z
    .object({
      action: z.literal('SERVE'),
      items: z
        .array(z.object({ id: z.string().uuid(), quantity: z.number().int().positive() }).strict())
        .min(1)
        .refine(
          uniqueBy(({ id }) => id),
          'Dishes must not repeat',
        ),
    })
    .strict(),
]);
export type UpdateKotItemsRequest = z.infer<typeof updateKotItemsRequestSchema>;

/** Moves dishes between Serve 1st, 2nd and 3rd until the kitchen or bar starts them. */
export const arrangeServingGroupsRequestSchema = z
  .object({
    items: z
      .array(
        z.object({ orderItemId: z.string().uuid(), servingGroup: servingGroupSchema }).strict(),
      )
      .min(1)
      .refine(
        uniqueBy(({ orderItemId }) => orderItemId),
        'Dishes must not repeat',
      ),
  })
  .strict();
export type ArrangeServingGroupsRequest = z.infer<typeof arrangeServingGroupsRequestSchema>;

/** `expectedGroup` is the group on the button, so two people tapping Start start only one. */
export const startNextGroupRequestSchema = z.object({ expectedGroup: servingGroupSchema }).strict();
export type StartNextGroupRequest = z.infer<typeof startNextGroupRequestSchema>;

export const updateKotStatusResponseSchema = kotQueueItemSchema;

export type UpdateKotStatusResponse = z.infer<typeof updateKotStatusResponseSchema>;

/**
 * Captain dashboard: orders on the tables the caller is the assigned captain of. `open` is every
 * OPEN/SUBMITTED order; `closed` is today's (restaurant-local) COMPLETED orders.
 */
export const captainOrderViewSchema = z.enum(['open', 'closed']);

export const captainOrderListQuerySchema = z
  .object({ view: captainOrderViewSchema.default('open') })
  .strict();

export const captainOrderSummarySchema = z
  .object({
    id: z.string().uuid(),
    table: z
      .object({
        id: z.string().uuid(),
        tableNumber: z.string(),
        /** Tables merged into this one while the group is live (REST-117). */
        mergedTableNumbers: z.array(z.string()).default([]),
      })
      .strict(),
    status: orderStatusSchema,
    bill: z
      .object({
        billNumber: z.string(),
        status: z.enum(['OPEN', 'PAID', 'CANCELLED', 'SPLIT']),
      })
      .strict()
      .nullable(),
    itemCount: z.number().int().nonnegative().describe('Units across ACTIVE lines'),
    itemNames: z.array(z.string()).describe('Distinct ACTIVE item names, in the order added'),
    kotCounts: z
      .object({
        pending: z.number().int().nonnegative(),
        preparing: z.number().int().nonnegative(),
        ready: z.number().int().nonnegative(),
        completed: z.number().int().nonnegative(),
      })
      .strict(),
    openedAt: z.string().datetime(),
    completedAt: z.string().datetime().nullable(),
    total: z
      .string()
      .describe('Paid bill total when settled, otherwise the sum of ACTIVE lines (2 decimals)'),
  })
  .strict();

export const captainOrderListResponseSchema = z
  .object({
    data: z.array(captainOrderSummarySchema),
    openCount: z.number().int().nonnegative(),
    closedCount: z.number().int().nonnegative(),
    currency: z.string().min(1),
  })
  .strict();

export type CaptainOrderView = z.infer<typeof captainOrderViewSchema>;
export type CaptainOrderListQuery = z.infer<typeof captainOrderListQuerySchema>;
export type CaptainOrderSummary = z.infer<typeof captainOrderSummarySchema>;
export type CaptainOrderListResponse = z.infer<typeof captainOrderListResponseSchema>;

/**
 * Orders page: every order (owner / `table:assign-captain`) or only orders on the caller's own
 * tables (`table:be-captain`). The server decides the scope; a captain's `captainId` is ignored.
 */
export const orderListQueryParamsSchema = paginationQuerySchema
  .extend({
    status: orderStatusSchema.optional(),
    from: dateOnlySchema
      .optional()
      .describe('Inclusive restaurant-local start date (YYYY-MM-DD) on openedAt'),
    to: dateOnlySchema
      .optional()
      .describe('Inclusive restaurant-local end date (YYYY-MM-DD) on openedAt'),
    captainId: z
      .string()
      .uuid()
      .optional()
      .describe('Current table captain; ignored for callers scoped to their own tables'),
    tableNumber: z.string().trim().min(1).max(20).optional().describe('Partial table number'),
  })
  .strict();

export const orderListQuerySchema = orderListQueryParamsSchema.superRefine(
  ({ from, to }, context) => {
    if (from !== undefined && to !== undefined && from > to) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['to'],
        message: 'End date must be on or after the start date',
      });
    }
  },
);

export const orderListItemSchema = captainOrderSummarySchema
  .extend({
    captain: z
      .object({ id: z.string().uuid(), name: z.string() })
      .strict()
      .nullable()
      .describe("The table's current captain"),
  })
  .strict();

export const orderListResponseSchema = paginatedResponseSchema(orderListItemSchema).extend({
  currency: z.string().min(1),
  timezone: z.string().min(1),
});

export type OrderListQuery = z.infer<typeof orderListQuerySchema>;
export type OrderListItem = z.infer<typeof orderListItemSchema>;
export type OrderListResponse = z.infer<typeof orderListResponseSchema>;
