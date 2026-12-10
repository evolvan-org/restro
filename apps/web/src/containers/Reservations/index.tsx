'use client';

import {
  ACTIVE_RESERVATION_STATUSES,
  EDITABLE_RESERVATION_STATUSES,
  type ReservationStatus,
  TERMINAL_RESERVATION_STATUSES,
} from '@rms/api-contract';
import { Permission } from '@rms/permissions';
import { DEFAULT_PAGE_SIZE } from '@rms/shared';
import { Plus } from 'lucide-react';
import Link from 'next/link';
import type { ReactElement } from 'react';
import { useForm, useWatch } from 'react-hook-form';

import { reservationTablesLabel } from '@/components/SidePanes/ReservationTableSidePane/mapper';
import { Badge } from '@/components/ui/badge';
import { Button, buttonVariants } from '@/components/ui/button';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import usePermissionGuard from '@/hooks/auth/usePermissionGuard';
import usePermissions from '@/hooks/auth/usePermissions';
import useNow from '@/hooks/useNow';
import { useReservations } from '@/services/api/requests/reservations';
import {
  useShowChangeTableModal,
  useShowReservationCancelModal,
  useShowReservationNoShowModal,
} from '@/store/hooks/modal';
import {
  useShowReservationFormSidePane,
  useShowSidePane,
  useShowWalkInFormSidePane,
} from '@/store/hooks/sidepane';
import { SidePaneType } from '@/store/types/sidepane';

type ReservationFilters = { status: ReservationStatus | ''; page: number };

const STATUS_FILTERS: { value: ReservationStatus | ''; label: string }[] = [
  { value: '', label: 'All statuses' },
  { value: 'BOOKED', label: 'Booked' },
  { value: 'SEATED', label: 'Seated' },
  { value: 'COMPLETED', label: 'Completed' },
  { value: 'CANCELLED', label: 'Cancelled' },
  { value: 'NO_SHOW', label: 'No show' },
];

const dateFormatter = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'short',
});

function statusClassName(status: ReservationStatus): string {
  switch (status) {
    case 'SEATED':
      return 'bg-green-600 text-white hover:bg-green-600';
    case 'BOOKED':
      return 'bg-blue-100 text-blue-800 hover:bg-blue-100 dark:bg-blue-400/20 dark:text-blue-300 dark:hover:bg-blue-400/20';
    case 'COMPLETED':
      return 'bg-secondary text-secondary-foreground hover:bg-secondary';
    case 'CANCELLED':
    case 'NO_SHOW':
      return 'bg-destructive/10 text-destructive hover:bg-destructive/10';
  }
}

export default function Reservations(): ReactElement | null {
  const isAllowed = usePermissionGuard([Permission.RESERVATION_READ]);
  const { can } = usePermissions();
  const canRead = can(Permission.RESERVATION_READ);
  const canWrite = can(Permission.RESERVATION_WRITE);
  const canAssign = can(Permission.RESERVATION_ASSIGN_TABLE);
  const canMove = can(Permission.RESERVATION_MOVE_TABLE);
  const canReadBill = can(Permission.BILL_READ);
  const canAct = canWrite || canAssign || canMove || canReadBill;
  const filters = useForm<ReservationFilters>({ defaultValues: { status: '', page: 1 } });
  const status = useWatch({ control: filters.control, name: 'status' });
  const page = useWatch({ control: filters.control, name: 'page' });
  const reservations = useReservations(
    { page, pageSize: DEFAULT_PAGE_SIZE, status: status || undefined },
    canRead,
  );
  const showWalkInForm = useShowWalkInFormSidePane();
  const showReservationForm = useShowReservationFormSidePane();
  const showCancellationForm = useShowReservationCancelModal();
  const showSidePane = useShowSidePane();
  const showChangeTable = useShowChangeTableModal();
  const showNoShow = useShowReservationNoShowModal();
  // Re-render every 30 s so "No-show" appears once a booking's time has passed.
  const nowMs = useNow(30_000);

  if (!isAllowed) return null;

  const rows = reservations.data?.data ?? [];
  const meta = reservations.data?.meta;

  return (
    <main className="mx-auto w-full max-w-6xl px-6 py-10 sm:py-14">
      <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
        <div className="max-w-2xl">
          <p className="text-sm font-medium text-muted-foreground">Service flow</p>
          <h1 className="mt-1 text-3xl font-semibold tracking-tight">Reservations</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            Track booked guests and walk-ins through service.
          </p>
        </div>
        {canWrite && (
          <div className="flex gap-2">
            <Button type="button" variant="outline" onClick={() => showWalkInForm()}>
              <Plus aria-hidden />
              Walk-in
            </Button>
            <Button type="button" onClick={() => showReservationForm()}>
              <Plus aria-hidden />
              Reservation
            </Button>
          </div>
        )}
      </div>

      <form
        aria-label="Reservation filters"
        onSubmit={(event) => event.preventDefault()}
        className="mb-4 flex flex-wrap items-center gap-3"
      >
        <NativeSelect
          aria-label="Filter by status"
          {...filters.register('status', {
            onChange: () => filters.setValue('page', 1),
          })}
        >
          {STATUS_FILTERS.map((filter) => (
            <NativeSelectOption key={filter.value} value={filter.value}>
              {filter.label}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </form>

      {reservations.isError ? (
        <div className="space-y-3 rounded-md border px-4 py-6 text-center">
          <p role="alert" className="text-sm text-destructive">
            Unable to load reservations.
          </p>
          <Button type="button" variant="outline" onClick={() => reservations.refetch()}>
            Try again
          </Button>
        </div>
      ) : (
        <div className="rounded-md border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Guest</TableHead>
                <TableHead>Phone</TableHead>
                <TableHead>Party</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Reservation time</TableHead>
                <TableHead>Table</TableHead>
                <TableHead>Notes</TableHead>
                <TableHead>Cancellation reason</TableHead>
                {canAct && <TableHead>Actions</TableHead>}
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((reservation) => (
                <TableRow key={reservation.id}>
                  <TableCell className="font-medium">{reservation.guest.guestName}</TableCell>
                  <TableCell>{reservation.guest.phoneNumber}</TableCell>
                  <TableCell>{reservation.partySize}</TableCell>
                  <TableCell>
                    <Badge className={statusClassName(reservation.status)}>
                      {reservation.status.replace('_', ' ')}
                    </Badge>
                    {/* REST-144: past its time but not yet a no-show (the server marks that once
                        the late-arrival grace ends), so the table is still held for the guest. */}
                    {reservation.status === 'BOOKED' &&
                      new Date(reservation.reservationAt).getTime() < nowMs && (
                        <Badge className="ml-1.5 bg-amber-100 text-amber-800 hover:bg-amber-100 dark:bg-amber-400/20 dark:text-amber-300 dark:hover:bg-amber-400/20">
                          Late
                        </Badge>
                      )}
                  </TableCell>
                  <TableCell>{dateFormatter.format(new Date(reservation.reservationAt))}</TableCell>
                  <TableCell>
                    {reservationTablesLabel(reservation)
                      ? `Table ${reservationTablesLabel(reservation)}`
                      : 'Unassigned'}
                  </TableCell>
                  <TableCell className="max-w-60 truncate">{reservation.notes ?? '-'}</TableCell>
                  <TableCell className="max-w-60 whitespace-normal break-words">
                    {reservation.cancellationReason ?? '-'}
                  </TableCell>
                  {canAct && (
                    <TableCell>
                      {canReadBill && reservation.billSummary && (
                        <div className="mb-2 flex flex-wrap gap-2">
                          <Link
                            href={`/billing/${reservation.billSummary.id}`}
                            className={buttonVariants({ variant: 'outline', size: 'sm' })}
                          >
                            View bill
                          </Link>
                          {reservation.billSummary.status !== 'CANCELLED' && (
                            <Link
                              href={`/billing/${reservation.billSummary.id}/invoice`}
                              className={buttonVariants({ variant: 'outline', size: 'sm' })}
                            >
                              Invoice
                            </Link>
                          )}
                        </div>
                      )}
                      {canMove &&
                      reservation.tableId &&
                      ACTIVE_RESERVATION_STATUSES.includes(reservation.status) ? (
                        // REST-118: moves the party with its order and QR session.
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="mr-2"
                          aria-label={`Change table for ${reservation.guest.guestName}`}
                          onClick={() => showChangeTable({ reservationId: reservation.id })}
                        >
                          Change table
                        </Button>
                      ) : (
                        canAssign &&
                        ACTIVE_RESERVATION_STATUSES.includes(reservation.status) && (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="mr-2"
                            aria-label={`Assign table for ${reservation.guest.guestName}`}
                            onClick={() =>
                              showSidePane(SidePaneType.ReservationTable, { reservation })
                            }
                          >
                            {reservation.tableId ? 'Change table' : 'Assign table'}
                          </Button>
                        )
                      )}
                      {canWrite && EDITABLE_RESERVATION_STATUSES.includes(reservation.status) && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="mr-2"
                          aria-label={`Edit reservation for ${reservation.guest.guestName}`}
                          onClick={() =>
                            showSidePane(SidePaneType.ReservationEdit, { reservation })
                          }
                        >
                          Edit
                        </Button>
                      )}
                      {canWrite &&
                        reservation.status === 'BOOKED' &&
                        new Date(reservation.reservationAt).getTime() <= nowMs && (
                          // REST-143: the guest didn't turn up; the server also does this
                          // automatically once the late-arrival grace has passed.
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="mr-2"
                            aria-label={`Mark ${reservation.guest.guestName} as a no-show`}
                            onClick={() =>
                              showNoShow({
                                id: reservation.id,
                                guestName: reservation.guest.guestName,
                                partySize: reservation.partySize,
                                reservationAt: reservation.reservationAt,
                                tableNumber: reservation.table?.tableNumber ?? null,
                              })
                            }
                          >
                            No-show
                          </Button>
                        )}
                      {canWrite && !TERMINAL_RESERVATION_STATUSES.includes(reservation.status) && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          aria-label={`Cancel reservation for ${reservation.guest.guestName}`}
                          onClick={() => showCancellationForm(reservation)}
                        >
                          Cancel
                        </Button>
                      )}
                    </TableCell>
                  )}
                </TableRow>
              ))}

              {rows.length === 0 && (
                <TableRow>
                  <TableCell
                    colSpan={canAct ? 9 : 8}
                    className="py-10 text-center text-muted-foreground"
                  >
                    {reservations.isPending
                      ? 'Loading reservations...'
                      : status
                        ? 'No reservations match this status.'
                        : 'No reservations are in the flow yet.'}
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </div>
      )}

      {meta && meta.total > 0 && (
        <div className="mt-4 flex items-center justify-between gap-4 text-sm text-muted-foreground">
          <p>
            {meta.total} {meta.total === 1 ? 'reservation' : 'reservations'} · Page {meta.page} of{' '}
            {meta.totalPages}
          </p>
          <div className="flex gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={meta.page <= 1 || reservations.isFetching}
              onClick={() => filters.setValue('page', page - 1)}
            >
              Previous
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={meta.page >= meta.totalPages || reservations.isFetching}
              onClick={() => filters.setValue('page', page + 1)}
            >
              Next
            </Button>
          </div>
        </div>
      )}
    </main>
  );
}
