import { z } from 'zod';

import { billSummarySchema } from './bill-summary';
import {
  API_ERROR_CODES,
  errorResponseSchema,
  paginatedResponseSchema,
  paginationQuerySchema,
} from './common';

const tableNumberSchema = z
  .string()
  .trim()
  .min(1, 'Table number is required')
  .max(50, 'Table number must be 50 characters or fewer');

const activeStateQuerySchema = z.preprocess((value) => {
  if (value === undefined || value === '') {
    return undefined;
  }
  if (value === 'true') {
    return true;
  }
  if (value === 'false') {
    return false;
  }
  return value;
}, z.boolean().optional());

const optionalUuidSchema = z.preprocess(
  (value) => (value === '' ? undefined : value),
  z.string().uuid('Select a status').optional(),
);

const optionalCaptainIdSchema = z.preprocess(
  (value) => (value === '' ? null : value),
  z.string().uuid('Captain id must be a valid UUID').nullable().optional(),
);

export const tableSectionSchema = z
  .object({
    id: z.string().uuid(),
    name: z.string().min(1),
  })
  .strict();

export const tableStatusSummarySchema = z
  .object({
    id: z.string().uuid(),
    code: z.string().min(1),
    name: z.string().min(1),
  })
  .strict();

export const tableCaptainSchema = z
  .object({
    id: z.string().uuid(),
    name: z.string(),
    role: z.string(),
  })
  .strict();

export const tableActiveQrGuestSchema = z
  .object({
    id: z.string().uuid(),
    displayName: z.string(),
    phoneNumber: z.string(),
  })
  .strict();

/** The table's open QR visit and the phones that joined it. */
export const tableActiveQrSessionSchema = z
  .object({
    id: z.string().uuid(),
    /** The party staff confirmed this visit belongs to; null while unconfirmed. */
    reservationId: z.string().uuid().nullable(),
    startedAt: z.string().datetime(),
    guestCount: z.number().int().nonnegative(),
    guests: z.array(tableActiveQrGuestSchema),
  })
  .strict();

/** The table's open visit no party has claimed yet, as the client sends it back to confirm. */
export const openQrVisitSchema = z
  .object({
    kind: z.enum(['qr-session', 'order']),
    id: z.string().uuid(),
  })
  .strict();

export const openQrVisitErrorSchema = errorResponseSchema.extend({
  code: z.literal(API_ERROR_CODES.TABLE_HAS_OPEN_QR_VISIT),
  openVisit: openQrVisitSchema,
});

/**
 * REST-144: the reservation a table represents right now: the seated party, or the booking holding
 * the table (from the hold lead time before it until the restaurant's late-arrival grace after it).
 * Never a booking further ahead or one past its grace, so a free table can't show another guest.
 */
export const tableActiveReservationSchema = z
  .object({
    id: z.string().uuid(),
    reservationAt: z.string().datetime(),
    partySize: z.number().int(),
    status: z.enum(['BOOKED', 'SEATED']),
    notes: z.string().nullable(),
    /** BOOKED: when the table stops being held and the booking becomes a no-show. SEATED: null. */
    holdUntil: z.string().datetime().nullable(),
    guest: z
      .object({
        id: z.string().uuid(),
        guestName: z.string(),
        phoneNumber: z.string(),
      })
      .strict(),
  })
  .strict();

const tableLifecycleStatusCodes = ['AVAILABLE', 'RESERVED', 'OCCUPIED', 'NEEDS_CLEANING'] as const;

export const tableLifecycleStatusCodeSchema = z
  .string()
  .trim()
  .transform((code) => code.toUpperCase())
  .refine((code) => tableLifecycleStatusCodes.some((status) => status === code), {
    message: 'Choose a built-in table status',
  });

export const tableLifecycleStatusSchema = z
  .object({
    code: tableLifecycleStatusCodeSchema,
    name: z.string().min(1),
    sortOrder: z.number().int(),
  })
  .strict();

export const tableLifecycleStatusListResponseSchema = z.array(tableLifecycleStatusSchema);

export const TABLE_STATUS_REASON_REQUIRED =
  'A reason (5-255 characters) is required for manual table status changes';

export const TABLE_STATUS_OPEN_ORDER =
  'Complete or void the open order before changing the table to Available, Reserved, or Cleaning.';
export const TABLE_STATUS_SEATED_RESERVATION =
  'Complete or cancel the seated reservation before changing the table to Available, Reserved, or Cleaning.';

export function requiresTableWithoutActiveService(statusCode: string): boolean {
  return ['AVAILABLE', 'RESERVED', 'NEEDS_CLEANING'].includes(statusCode);
}

export const tableStatusReasonSchema = z
  .string()
  .trim()
  .min(5, 'Reason must be at least 5 characters')
  .max(255, 'Reason cannot exceed 255 characters');

export function getTableStatusTransition(
  from: string,
  to: string,
): 'RESERVATION' | 'WALK_IN' | 'DIRECT' | 'REASON' {
  if (from === 'AVAILABLE' && to === 'RESERVED') return 'RESERVATION';
  if (from === 'AVAILABLE' && to === 'OCCUPIED') return 'WALK_IN';
  if (from === 'NEEDS_CLEANING' && to === 'AVAILABLE') return 'DIRECT';
  return 'REASON';
}

export const transitionTableStatusRequestSchema = z
  .object({
    statusCode: tableLifecycleStatusCodeSchema,
    reason: tableStatusReasonSchema.optional(),
  })
  .strict();

export const tableMergeMemberSchema = z
  .object({
    id: z.string().uuid(),
    tableNumber: z.string(),
    capacity: z.number().int(),
  })
  .strict();

/**
 * Tables shown as one merged group (REST-117). ACTIVE: physically linked now (the primary owns the
 * order, bill and QR session). RESERVED: an upcoming booking holds these tables together.
 */
export const tableMergeGroupSchema = z
  .object({
    kind: z.enum(['ACTIVE', 'RESERVED']),
    primaryTableId: z.string().uuid(),
    /** Primary first, then linked tables by table number. */
    tables: z.array(tableMergeMemberSchema).min(2),
  })
  .strict();

export const restaurantTableSchema = z
  .object({
    id: z.string().uuid(),
    tableNumber: z.string(),
    capacity: z.number().int(),
    isActive: z.boolean(),
    section: tableSectionSchema,
    currentStatus: tableStatusSummarySchema,
    canUpdateStatus: z.boolean(),
    captainUserId: z.string().uuid().nullable(),
    captain: tableCaptainSchema.nullable(),
    // UTC timestamp used by the floor-board elapsed timer.
    statusChangedAt: z.string().datetime(),
    activeReservation: tableActiveReservationSchema.nullable(),
    activeQrSession: tableActiveQrSessionSchema.nullable(),
    billSummary: billSummarySchema.nullable(),
    openOrderId: z.string().uuid().nullable(),
    /** The kitchen or bar has started a ticket of the open order, so it can't be voided whole. */
    openOrderStarted: z.boolean().default(false),
    readyKotCount: z
      .number()
      .int()
      .nonnegative()
      .describe('Tickets with something ready and not yet served, across current active orders'),
    mergeGroup: tableMergeGroupSchema.nullable(),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
  })
  .strict();

export const tableListQuerySchema = paginationQuerySchema.extend({
  search: z
    .string()
    .trim()
    .max(50, 'Search must be 50 characters or fewer')
    .optional()
    .describe('Case-insensitive match on table number'),
  sectionId: z.string().uuid().optional(),
  statusId: z.string().uuid().optional(),
  isActive: activeStateQuerySchema,
});

const tableDetailsSchema = z
  .object({
    tableNumber: tableNumberSchema,
    capacity: z
      .number()
      .int()
      .positive('Capacity must be greater than zero')
      .max(100, 'Capacity must not exceed 100'),
    sectionId: z.string().uuid('Select a section'),
    currentStatusId: optionalUuidSchema,
    captainUserId: optionalCaptainIdSchema.describe(
      'Optional captain responsible for the table; null clears it.',
    ),
  })
  .strict();

export const createTableRequestSchema = tableDetailsSchema;

export const updateTableRequestSchema = tableDetailsSchema
  .omit({ currentStatusId: true })
  .partial()
  .refine(
    ({ tableNumber, capacity, sectionId, captainUserId }) =>
      tableNumber !== undefined ||
      capacity !== undefined ||
      sectionId !== undefined ||
      captainUserId !== undefined,
    { message: 'At least one field must be provided for update' },
  );

export const updateTableActiveRequestSchema = z
  .object({
    isActive: z.boolean(),
  })
  .strict();

export const assignTableCaptainRequestSchema = z
  .object({
    captainUserId: z.string().uuid('Captain id must be a valid UUID').nullable(),
  })
  .strict()
  .describe('Assign or change a table captain; null clears the assignment.');

export const assignTableCaptainResponseSchema = restaurantTableSchema;
export const captainOptionsResponseSchema = z.array(tableCaptainSchema);

/** Upper bound on tables in one bulk captain request (the whole floor of a large restaurant). */
export const MAX_BULK_CAPTAIN_TABLES = 200;

export const assignTablesCaptainRequestSchema = z
  .object({
    assignments: z
      .array(
        z
          .object({
            captainUserId: z
              .string()
              .uuid('Captain id must be a valid UUID')
              .nullable()
              .describe('Target captain; null clears the assignment.'),
            tables: z
              .array(
                z
                  .object({
                    tableId: z.string().uuid('Table id must be a valid UUID'),
                    expectedCaptainUserId: z
                      .string()
                      .uuid('Captain id must be a valid UUID')
                      .nullable()
                      .describe(
                        'The captain the client saw; the table is skipped as a conflict when it differs.',
                      ),
                  })
                  .strict(),
              )
              .min(1, 'Select at least one table'),
          })
          .strict(),
      )
      .min(1, 'Provide at least one assignment'),
  })
  .strict()
  .superRefine(({ assignments }, ctx) => {
    const tableIds = assignments.flatMap((assignment) => assignment.tables.map((t) => t.tableId));
    if (tableIds.length > MAX_BULK_CAPTAIN_TABLES) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['assignments'],
        message: `Assign at most ${MAX_BULK_CAPTAIN_TABLES} tables at once`,
      });
    }
    if (new Set(tableIds).size !== tableIds.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['assignments'],
        message: 'Each table may appear only once',
      });
    }
  })
  .describe(
    'Assign, change or clear captains on many tables at once. Tables whose current captain differs from expectedCaptainUserId are left unchanged and returned as conflicts.',
  );

export const assignTablesCaptainResponseSchema = z
  .object({
    updated: z.array(restaurantTableSchema).describe('Tables that were changed, as they are now'),
    conflicts: z
      .array(restaurantTableSchema)
      .describe('Tables skipped because someone else changed their captain, as they are now'),
  })
  .strict();

/** Upper bound on tables merged into one group. */
export const MAX_MERGED_TABLES = 20;

export const mergeTablesRequestSchema = z
  .object({
    tableIds: z
      .array(z.string().uuid('Table id must be a valid UUID'))
      .min(1, 'Select at least one table to merge')
      .max(MAX_MERGED_TABLES - 1, `Merge at most ${MAX_MERGED_TABLES} tables`)
      .refine((ids) => new Set(ids).size === ids.length, { message: 'Tables must not repeat' }),
  })
  .strict()
  .describe(
    'Link Available, same-section tables to the primary table in the path. The primary keeps the ' +
      'order, bill and QR session; linked tables follow its status.',
  );

export const tableListResponseSchema = paginatedResponseSchema(restaurantTableSchema);
/** The floor board needs every active table for local filters and complete counts. */
export const tableBoardQuerySchema = z
  .object({ includeUnassignedMergeMembers: z.literal('true').optional() })
  .strict();
export const tableBoardResponseSchema = z.object({ data: z.array(restaurantTableSchema) }).strict();
export const tableOptionsResponseSchema = z
  .object({
    sections: z.array(tableSectionSchema),
    statuses: z.array(tableStatusSummarySchema),
  })
  .strict();
export const createTableResponseSchema = restaurantTableSchema;
export const updateTableResponseSchema = restaurantTableSchema;
export const updateTableActiveResponseSchema = restaurantTableSchema;
export const transitionTableStatusResponseSchema = restaurantTableSchema;
/** Every table of the affected group, as it is now. */
export const mergeTablesResponseSchema = z
  .object({ data: z.array(restaurantTableSchema) })
  .strict();
export const unmergeTablesResponseSchema = mergeTablesResponseSchema;

export type TableSection = z.infer<typeof tableSectionSchema>;
export type TableStatusSummary = z.infer<typeof tableStatusSummarySchema>;
export type TableCaptain = z.infer<typeof tableCaptainSchema>;
export type TableActiveReservation = z.infer<typeof tableActiveReservationSchema>;
export type TableMergeMember = z.infer<typeof tableMergeMemberSchema>;
export type TableMergeGroup = z.infer<typeof tableMergeGroupSchema>;
export type MergeTablesRequest = z.infer<typeof mergeTablesRequestSchema>;
export type MergeTablesResponse = z.infer<typeof mergeTablesResponseSchema>;
export type UnmergeTablesResponse = z.infer<typeof unmergeTablesResponseSchema>;
export type AssignTableCaptainRequest = z.infer<typeof assignTableCaptainRequestSchema>;
export type AssignTableCaptainResponse = z.infer<typeof assignTableCaptainResponseSchema>;
export type CaptainOptionsResponse = z.infer<typeof captainOptionsResponseSchema>;
export type AssignTablesCaptainRequest = z.infer<typeof assignTablesCaptainRequestSchema>;
export type AssignTablesCaptainResponse = z.infer<typeof assignTablesCaptainResponseSchema>;
export type TableLifecycleStatusCode = z.infer<typeof tableLifecycleStatusCodeSchema>;
export type TableLifecycleStatus = z.infer<typeof tableLifecycleStatusSchema>;
export type TableLifecycleStatusListResponse = z.infer<
  typeof tableLifecycleStatusListResponseSchema
>;
export type TransitionTableStatusRequest = z.infer<typeof transitionTableStatusRequestSchema>;
export type TransitionTableStatusResponse = z.infer<typeof transitionTableStatusResponseSchema>;
export type RestaurantTable = z.infer<typeof restaurantTableSchema>;
export type TableActiveQrGuest = z.infer<typeof tableActiveQrGuestSchema>;
export type TableActiveQrSession = z.infer<typeof tableActiveQrSessionSchema>;
export type OpenQrVisit = z.infer<typeof openQrVisitSchema>;
export type OpenQrVisitError = z.infer<typeof openQrVisitErrorSchema>;
export type TableListQuery = z.infer<typeof tableListQuerySchema>;
export type TableListResponse = z.infer<typeof tableListResponseSchema>;
export type TableBoardQuery = z.infer<typeof tableBoardQuerySchema>;
export type TableBoardResponse = z.infer<typeof tableBoardResponseSchema>;
export type TableOptionsResponse = z.infer<typeof tableOptionsResponseSchema>;
export type CreateTableRequest = z.infer<typeof createTableRequestSchema>;
export type CreateTableResponse = z.infer<typeof createTableResponseSchema>;
export type UpdateTableRequest = z.infer<typeof updateTableRequestSchema>;
export type UpdateTableResponse = z.infer<typeof updateTableResponseSchema>;
export type UpdateTableActiveRequest = z.infer<typeof updateTableActiveRequestSchema>;
export type UpdateTableActiveResponse = z.infer<typeof updateTableActiveResponseSchema>;
