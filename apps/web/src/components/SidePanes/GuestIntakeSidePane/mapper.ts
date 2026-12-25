import {
  type CreateReservationRequest,
  createReservationRequestSchema,
  type CreateWalkInRequest,
  createWalkInRequestSchema,
  phoneDigitsError,
  type PhoneOverride,
  type RestaurantTable,
} from '@rms/api-contract';
import { z } from 'zod';

export type IntakeTable = Pick<RestaurantTable, 'id' | 'tableNumber' | 'capacity'>;
export type IntakeMode = 'WALK_IN' | 'RESERVATION';

function reservationIso(value: string): string {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : value;
}

export const guestIntakeFormSchema = createReservationRequestSchema
  .omit({
    reservationAt: true,
    tableId: true,
    secondaryTableIds: true,
    phoneVerificationToken: true,
    phoneOverride: true,
  })
  .extend({
    mode: z.enum(['WALK_IN', 'RESERVATION']),
    tableId: z.string(),
    /** Tables merged with the primary `tableId` (REST-117). */
    secondaryTableIds: z.array(z.string()),
    reservationAt: z.string(),
  })
  .superRefine((values, context) => {
    // REST-148: a 10-digit mobile number, with or without +91.
    const phoneError = phoneDigitsError(values.phoneNumber.trim());
    if (phoneError) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['phoneNumber'], message: phoneError });
    }
    const field = values.mode === 'WALK_IN' ? 'tableId' : 'reservationAt';
    const result =
      values.mode === 'WALK_IN'
        ? createWalkInRequestSchema.shape.tableId.safeParse(values.tableId)
        : createReservationRequestSchema.shape.reservationAt.safeParse(
            reservationIso(values.reservationAt),
          );
    if (!result.success)
      for (const issue of result.error.issues)
        context.addIssue({ code: z.ZodIssueCode.custom, path: [field], message: issue.message });
  });
export type GuestIntakeValues = z.infer<typeof guestIntakeFormSchema>;

/** `tables`: preselected tables, primary first (one table, or a floor-board merge). */
export function guestIntakeDefaults(
  mode: IntakeMode,
  tables: readonly IntakeTable[] = [],
): GuestIntakeValues {
  const seats = tables.reduce((sum, table) => sum + table.capacity, 0);
  return {
    mode,
    guestName: '',
    phoneNumber: '',
    partySize:
      tables.length > 1 ? seats : mode === 'WALK_IN' ? 1 : Math.min(2, tables[0]?.capacity ?? 2),
    tableId: tables[0]?.id ?? '',
    secondaryTableIds: tables.slice(1).map((table) => table.id),
    reservationAt: '',
    notes: '',
  };
}

export function toGuestIntakeRequest(
  values: GuestIntakeValues,
  phoneProof: { phoneVerificationToken?: string; phoneOverride?: PhoneOverride } = {},
):
  | { mode: 'WALK_IN'; input: CreateWalkInRequest }
  | { mode: 'RESERVATION'; input: CreateReservationRequest } {
  const common = {
    guestName: values.guestName,
    phoneNumber: values.phoneNumber,
    ...phoneProof,
    partySize: values.partySize,
    notes: values.notes,
  };
  return values.mode === 'WALK_IN'
    ? {
        mode: 'WALK_IN',
        input: createWalkInRequestSchema.parse({
          ...common,
          tableId: values.tableId,
          secondaryTableIds: values.secondaryTableIds,
        }),
      }
    : {
        mode: 'RESERVATION',
        input: createReservationRequestSchema.parse({
          ...common,
          reservationAt: reservationIso(values.reservationAt),
          ...(values.tableId
            ? { tableId: values.tableId, secondaryTableIds: values.secondaryTableIds }
            : {}),
        }),
      };
}

export function intakeModeSettings(mode: IntakeMode): {
  title: string;
  description: string;
  submit: string;
  pending: string;
} {
  return mode === 'WALK_IN'
    ? {
        title: 'Seat a walk-in',
        description: 'Seat an arriving guest at an available table.',
        submit: 'Register walk-in',
        pending: 'Registering…',
      }
    : {
        title: 'New reservation',
        description: 'Book a future visit. Tables can be picked now or assigned later.',
        submit: 'Book reservation',
        pending: 'Booking…',
      };
}

export function localDateTimeNow(): string {
  const now = new Date();
  now.setMinutes(now.getMinutes() - now.getTimezoneOffset());
  return now.toISOString().slice(0, 16);
}

/** `datetime-local` input value as a Date, or null until it is a valid time. */
export function reservationDate(value: string): Date | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
}
