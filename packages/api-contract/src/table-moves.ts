import { z } from 'zod';

import { errorResponseSchema } from './common';

/**
 * REST-118: move a guest party to another table. A SEATED party moves with its reservation (if
 * any), active order (KOTs and bill follow the order) and open QR session; a BOOKED party only
 * changes the table it is held on. Requires `reservation:move-table`.
 */

/** Quick reasons offered as chips; any other text up to 255 characters is accepted too. */
export const TABLE_MOVE_REASON_PRESETS = [
  'AC / draft',
  'Noise',
  'More space',
  'Customer preference',
] as const;

export const tableMoveReasonSchema = z
  .string()
  .trim()
  .max(255, 'Reason must be 255 characters or fewer');

export const moveTableRequestSchema = z
  .object({
    toTableId: z.string().uuid('Table id must be a valid UUID'),
    reason: tableMoveReasonSchema.optional(),
  })
  .strict()
  .describe('Destination table and an optional reason recorded on the move history.');

/** Which party the picker is for: the visit seated on a table, or one reservation (exactly one). */
export const tableMoveOptionsQuerySchema = z
  .object({
    fromTableId: z.string().uuid().optional(),
    reservationId: z.string().uuid().optional(),
  })
  .strict();

export const tableMoveUnavailableReasonSchema = z.enum([
  /** Someone is seated there (seated moves only). */
  'OCCUPIED',
  /** Must be cleaned first (seated moves only). */
  'NEEDS_CLEANING',
  /** Any other non-available status, e.g. a custom one (seated moves only). */
  'NOT_AVAILABLE',
  /** Another booking or seated party within the reservation window. */
  'BOOKING_CLASH',
  /** Capacity is below the party size. */
  'TOO_SMALL',
  /** A guest QR session is still open on it. */
  'QR_SESSION_OPEN',
]);

const personSchema = z.object({ id: z.string().uuid(), name: z.string() });

export const tableMoveOptionSchema = z.object({
  id: z.string().uuid(),
  tableNumber: z.string(),
  capacity: z.number().int(),
  section: z.object({ id: z.string().uuid(), name: z.string(), sortOrder: z.number().int() }),
  status: z.object({ code: z.string(), name: z.string() }),
  captain: personSchema.nullable(),
  available: z.boolean(),
  unavailableReason: tableMoveUnavailableReasonSchema.nullable(),
  /** The booking that clashes, when `unavailableReason` is BOOKING_CLASH. */
  clash: z
    .object({
      guestName: z.string(),
      partySize: z.number().int(),
      reservationAt: z.string().datetime(),
      status: z.enum(['BOOKED', 'SEATED']),
    })
    .nullable(),
});

export const tableMovePartySchema = z.object({
  kind: z.enum(['BOOKED', 'SEATED']),
  reservationId: z.string().uuid().nullable(),
  guestName: z.string().nullable(),
  /** Null when a QR-only visit has no reservation and no covers recorded. */
  partySize: z.number().int().nullable(),
  reservationAt: z.string().datetime().nullable(),
  seatedAt: z.string().datetime().nullable(),
  fromTable: z.object({
    id: z.string().uuid(),
    tableNumber: z.string(),
    sectionName: z.string(),
  }),
  captain: personSchema.nullable(),
  order: z.object({ id: z.string().uuid(), itemCount: z.number().int() }).nullable(),
  qrGuestCount: z.number().int(),
});

export const tableMoveOptionsResponseSchema = z.object({
  party: tableMovePartySchema,
  tables: z.array(tableMoveOptionSchema),
});

const movedTableSchema = z.object({
  id: z.string().uuid(),
  tableNumber: z.string(),
  status: z.object({ code: z.string(), name: z.string() }),
});

export const moveTableResponseSchema = z.object({
  kind: z.enum(['BOOKED', 'SEATED']),
  reservationId: z.string().uuid().nullable(),
  orderId: z.string().uuid().nullable(),
  fromTable: movedTableSchema,
  toTable: movedTableSchema,
  previousCaptain: personSchema.nullable(),
  captain: personSchema.nullable(),
  captainChanged: z.boolean(),
  qrGuestsMoved: z.number().int(),
});

/**
 * A guest device opened the old table's QR link after its session moved: `movedTo` carries the new
 * table's link token so the phone can follow (409, code QR_TABLE_MOVED). Only ever sent to a phone
 * whose secret belongs to the moved session.
 */
export const qrTableMovedErrorSchema = errorResponseSchema
  .extend({
    statusCode: z.literal(409),
    code: z.literal('QR_TABLE_MOVED'),
    movedTo: z.object({ token: z.string(), tableNumber: z.string() }).strict(),
  })
  .strict();

export type MoveTableRequest = z.infer<typeof moveTableRequestSchema>;
export type MoveTableResponse = z.infer<typeof moveTableResponseSchema>;
export type TableMoveOptionsQuery = z.infer<typeof tableMoveOptionsQuerySchema>;
export type TableMoveOptionsResponse = z.infer<typeof tableMoveOptionsResponseSchema>;
export type TableMoveOption = z.infer<typeof tableMoveOptionSchema>;
export type TableMoveParty = z.infer<typeof tableMovePartySchema>;
export type TableMoveUnavailableReason = z.infer<typeof tableMoveUnavailableReasonSchema>;
export type QrTableMovedError = z.infer<typeof qrTableMovedErrorSchema>;
