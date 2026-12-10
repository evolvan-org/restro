import {
  type AssignReservationTableRequest,
  assignReservationTableRequestSchema,
  type Reservation,
} from '@rms/api-contract';
import { formatTableLabel, RESERVATION_DURATION_MINUTES } from '@rms/shared';
import { z } from 'zod';

const reservationTableFormSchema = z.object({
  tableId: z.union([assignReservationTableRequestSchema.shape.tableId.unwrap(), z.literal('')]),
  secondaryTableIds: z.array(z.string().uuid()),
});

export type ReservationTableFormValues = z.infer<typeof reservationTableFormSchema>;

export function getReservationTableFormSchema(): typeof reservationTableFormSchema {
  return reservationTableFormSchema;
}

export function toReservationTableFormDefaults(
  reservation: Reservation,
): ReservationTableFormValues {
  return {
    tableId: reservation.tableId ?? '',
    secondaryTableIds: reservation.secondaryTables.map((table) => table.id),
  };
}

export function toReservationTableRequest(
  values: ReservationTableFormValues,
): AssignReservationTableRequest {
  return assignReservationTableRequestSchema.parse({
    tableId: values.tableId || null,
    secondaryTableIds: values.tableId ? values.secondaryTableIds : [],
  });
}

/** "T1 + T3" for a reservation's primary and merged tables, or null when unassigned. */
export function reservationTablesLabel(
  reservation: Pick<Reservation, 'table' | 'secondaryTables'>,
): string | null {
  return reservation.table
    ? formatTableLabel(
        reservation.table.tableNumber,
        reservation.secondaryTables.map((table) => table.tableNumber),
      )
    : null;
}

function formatTime(date: Date): string {
  return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

export function getReservationTableFormSettings(reservation: Reservation): {
  title: string;
  description: string;
  when: string;
} {
  const at = new Date(reservation.reservationAt);
  const until = new Date(at.getTime() + RESERVATION_DURATION_MINUTES * 60_000);
  const isToday = at.toDateString() === new Date().toDateString();
  const day = isToday
    ? 'Today'
    : at.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' });
  return {
    title: reservation.tableId ? 'Change tables' : 'Assign tables',
    description: `${reservation.guest.guestName} · party of ${reservation.partySize}. Choose one table, or combine tables in one section.`,
    when: `${day} ${formatTime(at)} · holds tables until ${formatTime(until)} (${RESERVATION_DURATION_MINUTES} min)`,
  };
}
