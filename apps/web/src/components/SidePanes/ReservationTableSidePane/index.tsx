'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import type { Reservation } from '@rms/api-contract';
import { Permission } from '@rms/permissions';
import { MAX_PAGE_SIZE } from '@rms/shared';
import { useQueryClient } from '@tanstack/react-query';
import { Calendar, Link2 } from 'lucide-react';
import { type ReactElement, useEffect, useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';

import TablePicker from '@/components/TablePicker';
import {
  type PickerTable,
  seatSummary,
  selectedTableIds,
  selectionLabel,
  slotAvailability,
  slotWindow,
  type TableSelection,
} from '@/components/TablePicker/mapper';
import { Button } from '@/components/ui/button';
import { ContextualHelp } from '@/components/ui/contextual-help';
import { SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import usePermissions from '@/hooks/auth/usePermissions';
import { showUndoToast } from '@/lib/undo-toast';
import {
  assignReservationTableRequest,
  refreshReservationQueries,
  useAssignReservationTable,
  useReservations,
} from '@/services/api/requests/reservations';
import { useAssignableTables } from '@/services/api/requests/tables';
import { useHideSidePane } from '@/store/hooks/sidepane';

import {
  getReservationTableFormSchema,
  getReservationTableFormSettings,
  type ReservationTableFormValues,
  reservationTablesLabel,
  toReservationTableFormDefaults,
  toReservationTableRequest,
} from './mapper';

type ReservationTableSidePaneProps = { reservation: Reservation; onCancel?: () => void };
const FORM_ID = 'reservation-table-form';
const NO_TABLES: PickerTable[] = [];

export default function ReservationTableSidePane({
  reservation,
  onCancel,
}: ReservationTableSidePaneProps): ReactElement {
  const { mutateAsync: assignTable, isPending, isSuccess, data } = useAssignReservationTable();
  const { can } = usePermissions();
  const canAssign = can(Permission.RESERVATION_ASSIGN_TABLE);
  const tables = useAssignableTables(canAssign && can(Permission.FLOOR_READ));
  const at = new Date(reservation.reservationAt);
  // Bookings that could clash with this one's 90-minute hold, so their tables are greyed out.
  const slotBookings = useReservations(
    { page: 1, pageSize: MAX_PAGE_SIZE, sortDirection: 'asc', ...slotWindow(at) },
    canAssign && can(Permission.RESERVATION_READ),
  );
  const hideSidePane = useHideSidePane();
  const queryClient = useQueryClient();
  // Undo puts back the assignment the pane opened with.
  const [previous] = useState(() =>
    toReservationTableRequest(toReservationTableFormDefaults(reservation)),
  );
  const form = useForm<ReservationTableFormValues>({
    resolver: zodResolver(getReservationTableFormSchema()),
    defaultValues: toReservationTableFormDefaults(reservation),
  });
  const { reset } = form;
  const { isDirty } = form.formState;
  const [combine, setCombine] = useState(reservation.secondaryTables.length > 0);
  const tableId = useWatch({ control: form.control, name: 'tableId' });
  const secondaryTableIds = useWatch({ control: form.control, name: 'secondaryTableIds' });
  const selection: TableSelection = { tableId, secondaryTableIds };
  const selectedIds = selectedTableIds(selection);
  const options = tables.data ?? NO_TABLES;
  const seats = seatSummary(selectedIds, options, reservation.partySize);
  const coversParty = selectedIds.length === 0 || seats.fits;
  const settings = getReservationTableFormSettings(reservation);

  useEffect(() => {
    reset(toReservationTableFormDefaults(reservation));
  }, [reservation, reset]);

  useEffect(() => {
    if (isSuccess && data) {
      const label = reservationTablesLabel(data);
      showUndoToast(
        label ? `Table ${label} assigned to ${data.guest.guestName}.` : 'Table assignment cleared.',
        {
          undo: async () => {
            await assignReservationTableRequest(data.id, previous);
            await refreshReservationQueries(queryClient);
          },
          undoneMessage: 'Table assignment restored.',
          undoFailedMessage: 'Unable to restore the previous table.',
        },
      );
      hideSidePane();
    }
  }, [isSuccess, data, hideSidePane, previous, queryClient]);

  const setSelection = (next: TableSelection): void => {
    form.setValue('tableId', next.tableId, { shouldDirty: true });
    form.setValue('secondaryTableIds', next.secondaryTableIds, { shouldDirty: true });
  };

  const onSubmit = form.handleSubmit(async (values) => {
    if (!canAssign || !coversParty) return;
    try {
      await assignTable({ id: reservation.id, input: toReservationTableRequest(values) });
    } catch {
      // The mutation hook reports the error through useShowApiError; retain the picker for retry.
    }
  });

  const submitLabel =
    selectedIds.length === 0
      ? reservation.tableId
        ? 'Clear assignment'
        : 'Assign table'
      : selectedIds.length > 1
        ? `Assign ${selectionLabel(selectedIds, options)}`
        : 'Assign table';

  return (
    <>
      <SheetHeader>
        <div className="flex items-center gap-1">
          <SheetTitle>{settings.title}</SheetTitle>
          <ContextualHelp topic="Reservation table assignment" besideLabel>
            {'Choose the table staff should use to seat this reservation.'}
          </ContextualHelp>
        </div>
        <SheetDescription>{settings.description}</SheetDescription>
      </SheetHeader>

      <form
        id={FORM_ID}
        onSubmit={onSubmit}
        noValidate
        className="flex-1 space-y-4 overflow-y-auto px-4 pb-4"
      >
        <div className="flex items-start gap-3 rounded-lg border bg-muted/30 px-3 py-2.5">
          <span className="grid size-9 shrink-0 place-items-center rounded-md bg-blue-50 text-blue-700 dark:bg-blue-950/40 dark:text-blue-300">
            <Calendar className="size-4" aria-hidden />
          </span>
          <div className="min-w-0 text-sm">
            <p className="flex flex-wrap items-center gap-1.5 font-semibold">
              {reservation.guest.guestName} ×{reservation.partySize}
              <span className="rounded-full bg-blue-100 px-1.5 py-0.5 text-[10px] font-medium text-blue-700 dark:bg-blue-400/20 dark:text-blue-300">
                {reservation.status === 'SEATED' ? 'Seated' : 'Booked'}
              </span>
            </p>
            <p className="text-xs text-muted-foreground">{settings.when}</p>
          </div>
        </div>

        {tables.isPending && <p className="text-sm text-muted-foreground">Loading tables…</p>}
        {tables.isError && (
          <div className="space-y-2">
            <p role="alert" className="text-sm text-destructive">
              Unable to load tables.
            </p>
            <Button type="button" variant="outline" onClick={() => void tables.refetch()}>
              Try again
            </Button>
          </div>
        )}
        {tables.isSuccess && options.length === 0 && (
          <p className="text-sm text-muted-foreground">No active tables are available.</p>
        )}
        {tables.isSuccess && options.length > 0 && (
          <TablePicker
            tables={options}
            value={selection}
            onChange={setSelection}
            combine={combine}
            onCombineChange={setCombine}
            partySize={reservation.partySize}
            disabled={isPending || !canAssign}
            lockedLabel={(primary) => `Section locked by ${primary}`}
            availability={(table) =>
              slotAvailability(table, slotBookings.data?.data ?? [], at, reservation.id)
            }
          />
        )}
        <p className="text-xs text-muted-foreground">
          Capacity and overlapping reservations are checked again when you save.
        </p>
      </form>

      <SheetFooter>
        <Button
          type="submit"
          form={FORM_ID}
          className="min-h-11 gap-1.5"
          disabled={
            isPending ||
            tables.isPending ||
            tables.isError ||
            !canAssign ||
            !isDirty ||
            !coversParty
          }
        >
          {selectedIds.length > 1 && <Link2 className="size-4" aria-hidden />}
          {isPending ? 'Saving…' : submitLabel}
        </Button>
        <Button
          type="button"
          variant="outline"
          className="min-h-11"
          disabled={isPending}
          onClick={onCancel}
        >
          Cancel
        </Button>
      </SheetFooter>
    </>
  );
}
