'use client';

import type { Reservation, RestaurantTable } from '@rms/api-contract';
import { cn } from 'cn';
import { Calendar, ChevronDown, Clock, Link2, Sparkles } from 'lucide-react';
import Link from 'next/link';
import { type ReactElement, useState } from 'react';

import { formatClockTime, formatElapsed } from '@/components/FloorTile';
import {
  type AttentionLevel,
  elapsedMinutes,
  minutesLate,
  minutesUntil,
} from '@/components/FloorTile/attention';
import { reservationTablesLabel } from '@/components/SidePanes/ReservationTableSidePane/mapper';
import { Button, buttonVariants } from '@/components/ui/button';
import { tableOrderHref } from '@/lib/table-order';
import { useTransitionTableStatus } from '@/services/api/requests/tables';
import { useShowReservationNoShowModal } from '@/store/hooks/modal';
import { useShowSidePane } from '@/store/hooks/sidepane';
import { SidePaneType } from '@/store/types/sidepane';

export type AttentionEntry = { table: RestaurantTable; level: AttentionLevel };

type AttentionRailProps = {
  attention: AttentionEntry[];
  upNext: Reservation[];
  upNextTotal: number;
  nowMs: number;
  canViewOrder: boolean;
  /** order:write: a card's link opens the order for the booking at once (REST-160). */
  canStartOrder: boolean;
  canTransitionStatus: boolean;
  canEditReservation: boolean;
  canReadReservations: boolean;
  /** Table picked from a card, outlined on the floor. */
  highlightedId: string | null;
  /** Highlights the card's table on the floor (or clears it when already highlighted). */
  onLocate: (tableId: string) => void;
};

function compactTime(iso: string): string {
  return new Date(iso)
    .toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
    .replace(/\s?[AP]M/i, '');
}

const LEVEL_STYLE: Record<AttentionLevel, { icon: typeof Clock; tile: string }> = {
  'long-seated': {
    icon: Clock,
    tile: 'bg-amber-100 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300',
  },
  'cleaning-overdue': {
    icon: Sparkles,
    tile: 'bg-red-100 text-red-700 dark:bg-red-950/50 dark:text-red-300',
  },
  'arriving-late': {
    icon: Clock,
    tile: 'bg-amber-100 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300',
  },
  'arriving-soon': {
    icon: Calendar,
    tile: 'bg-blue-100 text-blue-700 dark:bg-blue-950/50 dark:text-blue-300',
  },
};

function AttentionCard({
  entry,
  nowMs,
  canViewOrder,
  canStartOrder,
  canTransitionStatus,
  canMarkNoShow,
  highlighted,
  onLocate,
}: {
  entry: AttentionEntry;
  nowMs: number;
  canViewOrder: boolean;
  canStartOrder: boolean;
  canTransitionStatus: boolean;
  canMarkNoShow: boolean;
  highlighted: boolean;
  onLocate: () => void;
}): ReactElement {
  const { mutateAsync: transitionTableStatus, isPending: isTransitionPending } =
    useTransitionTableStatus();
  const showNoShow = useShowReservationNoShowModal();
  const { table, level } = entry;
  const reservation = table.activeReservation;
  const style = LEVEL_STYLE[level];
  const Icon = style.icon;

  const markAvailable = async (): Promise<void> => {
    try {
      await transitionTableStatus({ id: table.id, input: { statusCode: 'AVAILABLE' } });
    } catch {
      // The mutation hook reports the failure and refreshes statuses; keep the card available.
    }
  };

  // Defaults only for an inconsistent snapshot (an arriving level without its reservation).
  let title = `Table ${table.tableNumber}`;
  let reason = 'Needs attention';
  let action: ReactElement | null = null;

  if (level === 'cleaning-overdue') {
    title = `${table.tableNumber} cleaning ${Math.round(elapsedMinutes(table.statusChangedAt, nowMs))}m`;
    reason = 'Cleaning overdue';
    if (canTransitionStatus && table.canUpdateStatus) {
      action = (
        <Button
          variant="outline"
          size="sm"
          disabled={isTransitionPending}
          onClick={() => void markAvailable()}
        >
          Mark available
        </Button>
      );
    }
  } else if (level === 'long-seated') {
    title = `${table.tableNumber} seated ${formatElapsed(elapsedMinutes(table.statusChangedAt, nowMs))}`;
    reason = 'Past the turn target';
    // A seated table may have an order without a reservation (e.g. a QR visit).
    if ((table.openOrderId || reservation) && canViewOrder) {
      const starts = !table.openOrderId && Boolean(reservation) && canStartOrder;
      action = (
        <Link
          href={
            table.openOrderId || !reservation
              ? tableOrderHref(table.id)
              : tableOrderHref(table.id, { reservationId: reservation.id, start: canStartOrder })
          }
          className={buttonVariants({ variant: 'outline', size: 'sm' })}
        >
          {starts ? 'Start order' : 'View order'}
        </Link>
      );
    }
  } else if (level === 'arriving-late' && reservation) {
    title = `${reservation.guest.guestName} ×${reservation.partySize}`;
    reason = `${table.tableNumber} · ${minutesLate(reservation.reservationAt, nowMs)} min late${
      reservation.holdUntil ? ` · held until ${formatClockTime(reservation.holdUntil)}` : ''
    }`;
    if (canMarkNoShow) {
      action = (
        <Button
          variant="outline"
          size="sm"
          onClick={() =>
            showNoShow({
              id: reservation.id,
              guestName: reservation.guest.guestName,
              partySize: reservation.partySize,
              reservationAt: reservation.reservationAt,
              tableNumber: table.tableNumber,
            })
          }
        >
          No-show
        </Button>
      );
    }
  } else if (reservation) {
    const mins = Math.max(0, Math.round(minutesUntil(reservation.reservationAt, nowMs)));
    title = `${reservation.guest.guestName} ×${reservation.partySize}`;
    reason = `${table.tableNumber} · arriving in ${mins} min`;
    if (canViewOrder) {
      action = (
        <Link
          href={
            table.openOrderId
              ? tableOrderHref(table.id)
              : tableOrderHref(table.id, { reservationId: reservation.id, start: canStartOrder })
          }
          className={buttonVariants({ variant: 'outline', size: 'sm' })}
        >
          {!table.openOrderId && canStartOrder ? 'Start order' : 'View order'}
        </Link>
      );
    }
  }

  return (
    <div
      className={cn(
        'flex flex-wrap items-center gap-2 rounded-[10px] border bg-card p-2.5 hover:border-input',
        highlighted && 'border-violet-600 ring-2 ring-violet-600 hover:border-violet-600',
      )}
    >
      <button
        type="button"
        aria-pressed={highlighted}
        aria-label={`${title}, ${reason}. Show table ${table.tableNumber} on the floor`}
        onClick={onLocate}
        className="flex min-w-0 flex-[1_1_150px] items-center gap-2.5 rounded-md text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <span className={cn('grid size-8 shrink-0 place-items-center rounded-lg', style.tile)}>
          <Icon className="size-4" aria-hidden />
        </span>
        <span className="min-w-0">
          <span className="block text-sm font-semibold break-words">{title}</span>
          <span className="block text-xs break-words text-muted-foreground">{reason}</span>
        </span>
      </button>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

function UpNextRow({
  reservation,
  canEditReservation,
}: {
  reservation: Reservation;
  canEditReservation: boolean;
}): ReactElement {
  const showSidePane = useShowSidePane();
  return (
    <div className="flex h-11 items-center gap-2 border-b px-3 text-sm last:border-b-0">
      <span className="w-10 shrink-0 font-semibold tabular-nums">
        {compactTime(reservation.reservationAt)}
      </span>
      <span className="min-w-0 flex-1 truncate">
        {reservation.guest.guestName} ×{reservation.partySize}
      </span>
      {reservation.table ? (
        <span className="inline-flex h-[22px] max-w-[45%] shrink-0 items-center gap-1 rounded-md bg-blue-50 px-2 text-xs font-semibold text-blue-700 dark:bg-blue-950/40 dark:text-blue-300">
          {reservation.secondaryTables.length > 0 && (
            <Link2 className="size-3 shrink-0" aria-hidden />
          )}
          <span className="truncate">{reservationTablesLabel(reservation)}</span>
        </span>
      ) : canEditReservation ? (
        <button
          type="button"
          onClick={() => showSidePane(SidePaneType.ReservationEdit, { reservation })}
          className="h-[22px] shrink-0 rounded-md border border-amber-200 bg-amber-50 px-2 text-xs font-semibold text-amber-800 hover:bg-amber-100 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200"
        >
          Assign
        </button>
      ) : (
        <span className="shrink-0 text-xs text-muted-foreground">No table</span>
      )}
    </div>
  );
}

/**
 * The floor board's activity rail: attention cards, most urgent first, filling the rail and
 * scrolling on their own, with "Up next" reservations pinned (and collapsible) at the foot.
 */
export default function AttentionRail(props: AttentionRailProps): ReactElement {
  const [upNextOpen, setUpNextOpen] = useState(true);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-12 shrink-0 items-center justify-between gap-2 border-b px-4">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          Needs attention
          <span
            className={cn(
              'grid h-5 min-w-5 place-items-center rounded-full px-1.5 text-xs font-bold tabular-nums',
              props.attention.length > 0
                ? 'bg-amber-500 text-stone-900'
                : 'bg-muted text-foreground',
            )}
          >
            {props.attention.length}
          </span>
        </h2>
        {props.attention.length > 1 && (
          <span className="text-xs text-muted-foreground">Most urgent first</span>
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3">
        {props.attention.length === 0 ? (
          <p className="rounded-[10px] border border-dashed px-3 py-6 text-center text-sm text-muted-foreground">
            All tables on track
          </p>
        ) : (
          <div className="space-y-2">
            {props.attention.map((entry) => (
              <AttentionCard
                key={entry.table.id}
                entry={entry}
                nowMs={props.nowMs}
                canViewOrder={props.canViewOrder}
                canStartOrder={props.canStartOrder}
                canTransitionStatus={props.canTransitionStatus}
                canMarkNoShow={props.canEditReservation}
                highlighted={props.highlightedId === entry.table.id}
                onLocate={() => props.onLocate(entry.table.id)}
              />
            ))}
          </div>
        )}
      </div>

      {props.canReadReservations && (
        <section className="flex max-h-[42%] min-h-0 shrink-0 flex-col border-t">
          <h2 className="shrink-0">
            <button
              type="button"
              aria-expanded={upNextOpen}
              onClick={() => setUpNextOpen(!upNextOpen)}
              className="flex h-11 w-full items-center justify-between gap-2 px-4 text-sm font-semibold"
            >
              <span className="flex items-center gap-2">
                Up next · 2 hrs
                <span className="grid h-5 min-w-5 place-items-center rounded-full bg-muted px-1.5 text-xs font-bold tabular-nums text-foreground">
                  {props.upNextTotal}
                </span>
              </span>
              <ChevronDown
                className={cn('size-4 transition-transform', !upNextOpen && '-rotate-90')}
                aria-hidden
              />
            </button>
          </h2>
          {upNextOpen && (
            <div className="min-h-0 overflow-y-auto overscroll-contain px-3 pb-3">
              {props.upNextTotal > props.upNext.length && (
                <p className="mb-2 text-xs text-muted-foreground">
                  Showing the earliest {props.upNext.length} of {props.upNextTotal} reservations.
                  View the reservation list for more.
                </p>
              )}
              {props.upNext.length === 0 ? (
                <p className="rounded-[10px] border border-dashed px-3 py-6 text-center text-sm text-muted-foreground">
                  No reservations in the next 2 hours
                </p>
              ) : (
                <div className="rounded-[10px] border bg-card">
                  {props.upNext.map((reservation) => (
                    <UpNextRow
                      key={reservation.id}
                      reservation={reservation}
                      canEditReservation={props.canEditReservation}
                    />
                  ))}
                </div>
              )}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
