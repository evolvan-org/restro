import type { CreateOrderRequest } from '@rms/api-contract';
import { z } from 'zod';

export const openOrderFormSchema = z.object({
  reservationId: z.union([z.literal(''), z.string().uuid('Select a reservation')]),
  /** Covers (REST-94): blank uses the reservation's party size. */
  guestCount: z.union([
    z.literal(''),
    z
      .string()
      .regex(/^\d{1,2}$/, 'Enter 1 to 99 guests')
      .refine((value) => Number(value) >= 1, 'Enter 1 to 99 guests'),
  ]),
});

export type OpenOrderFormValues = z.infer<typeof openOrderFormSchema>;

export function getOpenOrderFormDefaults(reservationId = ''): OpenOrderFormValues {
  return { reservationId, guestCount: '' };
}

export function toCreateOrderRequest(
  tableId: string,
  values: OpenOrderFormValues,
): CreateOrderRequest {
  if (!values.reservationId) throw new Error('An active reservation is required');
  return {
    tableId,
    reservationId: values.reservationId,
    ...(values.guestCount && { guestCount: Number(values.guestCount) }),
  };
}
