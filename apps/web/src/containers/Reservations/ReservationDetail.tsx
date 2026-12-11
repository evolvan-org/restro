'use client';

import type { Reservation } from '@rms/api-contract';
import { cn } from 'cn';
import { TriangleAlert, X } from 'lucide-react';
import Link from 'next/link';
import type { ReactElement } from 'react';

import { reservationTablesLabel } from '@/components/SidePanes/ReservationTableSidePane/mapper';
import { Button, buttonVariants } from '@/components/ui/button';
import { formatClockTime } from '@/lib/qr';

import {
  initials,
  isLate,
  minutesLate,
  primaryAction,
  type ReservationAbilities,
  statusBadge,
  tableAction,
} from './mapper';

type ReservationDetailProps = {
  reservation: Reservation;
  abilities: ReservationAbilities;
  nowMs: number;
  /** Captain's name, when the actor can see captains. */
  captainName: string | null;
  onClose: () => void;
  onAssign: () => void;
  onMove: () => void;
  onEdit: () => void;
  onNoShow: () => void;
  onCancel: () => void;
  onRebook: () => void;
};

const AVATAR_PALETTE = [
  'bg-amber-100 text-amber-900',
  'bg-green-100 text-green-900',
  'bg-secondary text-secondary-foreground',
  'bg-rose-100 text-rose-900',
  'bg-sky-100 text-sky-900',
];

const dateTimeFormatter = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric',
  month: 'short',
  hour: 'numeric',
  minute: '2-digit',
});

function avatarClass(name: string): string {
  return AVATAR_PALETTE[(name.charCodeAt(0) + name.length) % AVATAR_PALETTE.length] ?? '';
}

function whenLabel(iso: string, nowMs: number): string {
  const date = new Date(iso);
  const today = new Date(nowMs);
  const sameDay = date.toDateString() === today.toDateString();
  return sameDay
    ? `${formatClockTime(iso)} · Today`
    : date.toLocaleString('en-IN', {
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        hour: 'numeric',
        minute: '2-digit',
      });
}

/**
 * What the API can tell us about a booking's history: when it was made and when it last changed.
 * Per-event history (who seated it, when the table was assigned) isn't recorded yet.
 */
function activity(reservation: Reservation): { text: string; when: string; tone: string }[] {
  const entries = [
    {
      text: 'Created',
      when: dateTimeFormatter.format(new Date(reservation.createdAt)),
      tone: 'bg-muted-foreground/50',
    },
  ];
  if (reservation.updatedAt !== reservation.createdAt) {
    const closed = ['CANCELLED', 'NO_SHOW'].includes(reservation.status);
    entries.push({
      text: 'Last updated',
      when: dateTimeFormatter.format(new Date(reservation.updatedAt)),
      tone: closed
        ? 'bg-destructive'
        : reservation.status === 'BOOKED'
          ? 'bg-muted-foreground/50'
          : 'bg-green-600',
    });
  }
  return entries;
}

export default function ReservationDetail(props: ReservationDetailProps): ReactElement {
  const { reservation, abilities, nowMs } = props;
  const name = reservation.guest.guestName;
  const late = isLate(reservation, nowMs);
  const badge = statusBadge(reservation, nowMs);
  const tables = reservationTablesLabel(reservation);
  const action = primaryAction(reservation, abilities, nowMs);
  const tableMode = tableAction(reservation, abilities);
  const booked = reservation.status === 'BOOKED';
  const open = booked || reservation.status === 'SEATED';
  const terminal = !open;
  const onTable = tableMode === 'move' ? props.onMove : props.onAssign;
  const tableButton = reservation.tableId ? 'Change table' : 'Assign table';

  return (
    <div className="flex flex-1 flex-col gap-5 px-6 py-5">
      <div className="flex items-start gap-3">
        <div
          aria-hidden
          className={cn(
            'grid size-11 shrink-0 place-items-center rounded-full font-bold',
            avatarClass(name),
          )}
        >
          {initials(name)}
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <h2 className="truncate text-lg font-semibold">{name}</h2>
          <div className="flex flex-wrap items-center gap-2">
            <span className={cn('rounded-md px-2 py-0.5 text-xs font-medium', badge.className)}>
              {badge.label}
            </span>
            <span className="text-xs text-muted-foreground">{reservation.guest.phoneNumber}</span>
          </div>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label="Close details"
          onClick={props.onClose}
        >
          <X aria-hidden />
        </Button>
      </div>

      {late && (
        <div className="flex gap-2 rounded-md bg-amber-100 px-3 py-2.5 text-sm text-amber-900 dark:bg-amber-400/20 dark:text-amber-200">
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-amber-600" aria-hidden />
          <span>
            Due at {formatClockTime(reservation.reservationAt)}, {minutesLate(reservation, nowMs)}{' '}
            minutes ago. The table is held until the late-arrival grace ends.
          </span>
        </div>
      )}

      <dl className="grid grid-cols-[88px_minmax(0,1fr)] gap-x-3 gap-y-3 text-sm">
        <dt className="text-muted-foreground">Time</dt>
        <dd className="font-medium">{whenLabel(reservation.reservationAt, nowMs)}</dd>
        <dt className="text-muted-foreground">Party</dt>
        <dd className="font-medium">
          {reservation.partySize} {reservation.partySize === 1 ? 'guest' : 'guests'}
        </dd>
        <dt className="text-muted-foreground">Table</dt>
        <dd className="flex items-center gap-2 font-medium">
          {tables ?? <span className="font-normal italic text-muted-foreground">Unassigned</span>}
          {tableMode && (
            <button
              type="button"
              onClick={onTable}
              className="font-medium text-primary underline-offset-4 hover:underline"
            >
              {reservation.tableId ? 'Change' : 'Assign'}
            </button>
          )}
        </dd>
        <dt className="text-muted-foreground">Captain</dt>
        <dd>
          {reservation.captainUserId ? (props.captainName ?? 'Assigned') : 'Not assigned yet'}
        </dd>
        <dt className="text-muted-foreground">Notes</dt>
        <dd className="whitespace-pre-wrap break-words text-muted-foreground">
          {reservation.notes || 'No notes'}
        </dd>
        {reservation.cancellationReason && (
          <>
            <dt className="text-muted-foreground">Reason</dt>
            <dd className="break-words text-destructive">{reservation.cancellationReason}</dd>
          </>
        )}
      </dl>

      <section
        aria-labelledby="reservation-activity"
        className="flex flex-col gap-2.5 border-t pt-4"
      >
        <h3
          id="reservation-activity"
          className="text-xs font-bold uppercase tracking-wider text-muted-foreground"
        >
          Activity
        </h3>
        {activity(reservation).map((entry) => (
          <div key={entry.text} className="flex items-start gap-2.5 text-sm">
            <span aria-hidden className={cn('mt-1.5 size-2 shrink-0 rounded-full', entry.tone)} />
            <span className="flex-1">{entry.text}</span>
            <span className="text-xs text-muted-foreground">{entry.when}</span>
          </div>
        ))}
      </section>

      <div className="mt-auto flex flex-col gap-2">
        {action?.kind === 'assign' && (
          <Button type="button" className="h-10" onClick={props.onAssign}>
            {action.label}
          </Button>
        )}
        {action?.kind === 'seat' && (
          <Link href={action.href} className={cn(buttonVariants(), 'h-10')}>
            Seat guest at {tables}
          </Link>
        )}
        {action?.kind === 'bill' && (
          <Link href={action.href} className={cn(buttonVariants(), 'h-10')}>
            {action.label}
          </Link>
        )}

        {open && (abilities.canWrite || tableMode) && (
          <div className="grid grid-cols-2 gap-2">
            {abilities.canWrite && (
              <Button type="button" variant="secondary" onClick={props.onEdit}>
                Edit details
              </Button>
            )}
            {tableMode && (
              <Button type="button" variant="secondary" onClick={onTable}>
                {tableButton}
              </Button>
            )}
          </div>
        )}

        {open && abilities.canWrite && (
          <div className="flex items-center justify-between pt-1">
            {booked ? (
              <Button
                type="button"
                variant="link"
                className="h-auto px-0"
                disabled={!late}
                title={late ? undefined : 'Available once the booking time has passed'}
                onClick={props.onNoShow}
              >
                Mark no-show
              </Button>
            ) : (
              <span />
            )}
            <Button
              type="button"
              variant="link"
              className="h-auto px-0 text-destructive"
              onClick={props.onCancel}
            >
              Cancel reservation
            </Button>
          </div>
        )}

        {terminal && abilities.canWrite && (
          <Button type="button" variant="secondary" onClick={props.onRebook}>
            Rebook this guest
          </Button>
        )}
      </div>
    </div>
  );
}
