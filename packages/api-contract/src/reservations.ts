import { z } from 'zod';

import { billSummarySchema } from './bill-summary';
import { paginatedResponseSchema, paginationQuerySchema } from './common';
import { managerApprovalSchema } from './manager-approval';
import { e164PhoneSchema, phoneVerificationTokenSchema } from './phone-verification';
import { openQrVisitSchema, restaurantTableSchema } from './tables';

// Preserve the existing export while keeping the constant's definition in @rms/shared.
export { RESERVATION_DURATION_MINUTES } from '@rms/shared';

/** Upper bound for a single party; also keeps the value inside Postgres INT4. */
export const MAX_PARTY_SIZE = 1000;

const guestNameSchema = z
  .string()
  .trim()
  .min(1, 'Guest name is required')
  .max(255, 'Guest name must be 255 characters or fewer');

const guestPhoneSchema = e164PhoneSchema;

/**
 * Proof from `POST /reservations/guests/phone-otp/verify`. Required for every guest, including ones
 * verified before, unless `phoneOverride` is sent (REST-179).
 */
const guestPhoneVerificationTokenSchema = phoneVerificationTokenSchema.optional();

/** Staff continue without a code: the caller's own permission, or a manager's email + PIN. */
export const phoneOverrideSchema = z
  .object({ approval: managerApprovalSchema.optional() })
  .strict();

function withPartySizeConstraints(schema: z.ZodNumber): z.ZodNumber {
  return schema
    .int('Party size must be a whole number')
    .min(1, 'Party size must be at least 1')
    .max(MAX_PARTY_SIZE, `Party size must be ${MAX_PARTY_SIZE} or fewer`);
}

const partySizeSchema = withPartySizeConstraints(
  z.coerce.number({ invalid_type_error: 'Party size is required' }),
);

const updatePartySizeSchema = withPartySizeConstraints(
  z.number({ invalid_type_error: 'Party size must be a number' }),
);

const reservationNotesSchema = z
  .string()
  .trim()
  .max(255, 'Notes must be 255 characters or fewer')
  .optional();

export const reservationStatusSchema = z.enum([
  'BOOKED',
  'SEATED',
  'COMPLETED',
  'CANCELLED',
  'NO_SHOW',
]);

/** Final states: a NO_SHOW (REST-143) can't be cancelled, edited or seated any more. */
export const TERMINAL_RESERVATION_STATUSES: readonly ReservationStatus[] = [
  'CANCELLED',
  'COMPLETED',
  'NO_SHOW',
];

export const EDITABLE_RESERVATION_STATUSES: readonly ReservationStatus[] = ['BOOKED', 'SEATED'];
export const ACTIVE_RESERVATION_STATUSES: readonly ReservationStatus[] = ['BOOKED', 'SEATED'];

export const guestSchema = z
  .object({
    id: z.string().uuid(),
    guestName: z.string(),
    phoneNumber: z.string(),
    /** True once the guest confirmed this number with a code. Every new visit still needs one. */
    phoneVerified: z.boolean(),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
  })
  .strict();

export const reservationTableSchema = restaurantTableSchema.pick({
  id: true,
  tableNumber: true,
  capacity: true,
  currentStatus: true,
});

/** Secondary (merged) tables beside the primary `tableId`. All must share the primary's section. */
export const secondaryTableIdsSchema = z
  .array(z.string().uuid('Table id must be a valid UUID'))
  .max(20, 'Select at most 20 tables to merge')
  .refine((ids) => new Set(ids).size === ids.length, { message: 'Tables must not repeat' })
  .default([]);

export const reservationSchema = z
  .object({
    id: z.string().uuid(),
    billSummary: billSummarySchema.nullable(),
    guestId: z.string().uuid(),
    tableId: z.string().uuid().nullable(),
    table: reservationTableSchema.nullable(),
    secondaryTables: z.array(reservationTableSchema),
    captainUserId: z.string().uuid().nullable(),
    createdByUserId: z.string().uuid(),
    reservationAt: z.string().datetime(),
    partySize: z.number().int(),
    status: reservationStatusSchema,
    notes: z.string().nullable(),
    cancellationReason: z.string().nullable(),
    guest: guestSchema,
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
  })
  .strict();

export const reservationListQuerySchema = paginationQuerySchema.extend({
  sortDirection: z
    .enum(['asc', 'desc'])
    .optional()
    .describe('Defaults to descending reservation time'),
  tableId: z.string().uuid().optional(),
  status: reservationStatusSchema.optional(),
  // Inclusive reservationAt window (ISO-8601). Used by the floor board "Up next" list.
  // An inverted window (from > to) is valid input and simply matches no reservations.
  from: z.string().datetime({ offset: true }).optional(),
  to: z.string().datetime({ offset: true }).optional(),
  // REST-144: only reservations still in play: seated, or booked and not past the restaurant's
  // late-arrival grace (an overdue booking is a no-show even before the sweep marks it).
  live: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .optional()
    .describe('`true` keeps only seated reservations and bookings not past their grace'),
});

export const reservationListResponseSchema = paginatedResponseSchema(reservationSchema);

export const cancelReservationRequestSchema = z
  .object({
    reason: z.string().trim().max(255, 'Reason must be 255 characters or fewer').optional(),
  })
  .strict();

export const assignReservationTableRequestSchema = z
  .object({
    tableId: z.string().uuid('Table id must be a valid UUID').nullable(),
    secondaryTableIds: secondaryTableIdsSchema,
  })
  .strict()
  .describe(
    'Assign or reassign the primary table plus any merged same-section tables; a null tableId ' +
      'clears the assignment (secondaryTableIds must then be empty). BOOKED and SEATED only.',
  );

export const assignReservationTableResponseSchema = reservationSchema;

export const guestLookupQuerySchema = z
  .object({
    phoneNumber: guestPhoneSchema,
  })
  .strict();

export const guestLookupResponseSchema = guestSchema.nullable();

export const createWalkInRequestSchema = z
  .object({
    guestName: guestNameSchema,
    phoneNumber: guestPhoneSchema,
    phoneVerificationToken: guestPhoneVerificationTokenSchema,
    phoneOverride: phoneOverrideSchema.optional(),
    partySize: partySizeSchema,
    tableId: z.string().uuid('Table id must be a valid UUID'),
    secondaryTableIds: secondaryTableIdsSchema,
    notes: reservationNotesSchema,
    /**
     * Staff confirm these are the guests already ordering at the table (by QR) before anyone
     * recorded them. Only allowed when the table's open visit has no party linked to it yet.
     */
    attachToOpenOrder: openQrVisitSchema.optional(),
  })
  .strict();

export const createReservationRequestSchema = z
  .object({
    guestName: guestNameSchema,
    phoneNumber: guestPhoneSchema,
    phoneVerificationToken: guestPhoneVerificationTokenSchema,
    phoneOverride: phoneOverrideSchema.optional(),
    partySize: partySizeSchema,
    reservationAt: z
      .string({ required_error: 'Reservation date and time is required' })
      .datetime({
        offset: true,
        message: 'Reservation date and time must be a valid ISO-8601 datetime',
      })
      .refine((value) => new Date(value).getTime() > Date.now(), {
        message: 'Reservation date and time must be in the future',
      }),
    tableId: z.string().uuid('Table id must be a valid UUID').optional(),
    secondaryTableIds: secondaryTableIdsSchema,
    notes: reservationNotesSchema,
  })
  .strict();

export const updateReservationGuestSchema = z
  .object({
    guestName: guestNameSchema.optional(),
    phoneNumber: guestPhoneSchema.optional(),
  })
  .strict();

export const updateReservationRequestSchema = createReservationRequestSchema
  .pick({ reservationAt: true, partySize: true, notes: true })
  .partial()
  .extend({
    partySize: updatePartySizeSchema.optional(),
    guest: updateReservationGuestSchema.optional(),
    /** This or `phoneOverride` is required when `guest.phoneNumber` changes the guest's number. */
    phoneVerificationToken: guestPhoneVerificationTokenSchema,
    phoneOverride: phoneOverrideSchema.optional(),
  })
  .strict()
  .describe(
    'Partial update of a BOOKED or SEATED reservation. Supplied times must be in the future; ' +
      'reservationAt cannot be changed after seating. ' +
      'Guest changes update the shared guest profile for all its reservations.',
  );

export type PhoneOverride = z.infer<typeof phoneOverrideSchema>;
export type ReservationStatus = z.infer<typeof reservationStatusSchema>;
export type Guest = z.infer<typeof guestSchema>;
export type Reservation = z.infer<typeof reservationSchema>;
export type AssignReservationTableRequest = z.infer<typeof assignReservationTableRequestSchema>;
export type AssignReservationTableResponse = z.infer<typeof assignReservationTableResponseSchema>;
export type ReservationListQuery = z.infer<typeof reservationListQuerySchema>;
export type ReservationListResponse = z.infer<typeof reservationListResponseSchema>;
export type GuestLookupQuery = z.infer<typeof guestLookupQuerySchema>;
export type GuestLookupResponse = z.infer<typeof guestLookupResponseSchema>;
export type CreateWalkInRequest = z.infer<typeof createWalkInRequestSchema>;
export type CreateReservationRequest = z.infer<typeof createReservationRequestSchema>;
export type CancelReservationRequest = z.infer<typeof cancelReservationRequestSchema>;
export type UpdateReservationGuest = z.infer<typeof updateReservationGuestSchema>;
export type UpdateReservationRequest = z.infer<typeof updateReservationRequestSchema>;
