'use client';

import { Popover } from '@base-ui/react/popover';
import { Tooltip } from '@base-ui/react/tooltip';
import type { DraggableSyntheticListeners } from '@dnd-kit/core';
import {
  EDITABLE_RESERVATION_STATUSES,
  getTableStatusTransition,
  requiresTableWithoutActiveService,
  type RestaurantTable,
  TABLE_STATUS_OPEN_ORDER,
  TABLE_STATUS_SEATED_RESERVATION,
} from '@rms/api-contract';
import { Permission } from '@rms/permissions';
import { cn } from 'cn';
import {
  ArrowRightLeft,
  Calendar,
  Check,
  Clock,
  Link2,
  QrCode,
  Trash2,
  TriangleAlert,
  Users,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { type MouseEvent, type ReactElement, type ReactNode, useState } from 'react';
import { toast } from 'sonner';

import TableCaptainAction from '@/components/TableCaptainAction';
import TableStatusDialog, { type StatusChange } from '@/components/TableStatusDialog';
import { Button, buttonVariants } from '@/components/ui/button';
import { Sheet, SheetContent, SheetTrigger } from '@/components/ui/sheet';
import VoidOrderDialog from '@/components/VoidDialogs/VoidOrderDialog';
import usePermissions from '@/hooks/auth/usePermissions';
import useMediaQuery from '@/hooks/useMediaQuery';
import useTableStatusTransition from '@/hooks/useTableStatusTransition';
import { firstNameOf, initialsOf } from '@/lib/qr';
import { tableOrderHref } from '@/lib/table-order';
import { getReservation } from '@/services/api/requests/reservations';
import { useFloorBoardThresholds } from '@/services/api/requests/restaurant-settings';
import { useShowChangeTableModal, useShowReservationNoShowModal } from '@/store/hooks/modal';
import { useShowSidePane } from '@/store/hooks/sidepane';
import { SidePaneType } from '@/store/types/sidepane';

import {
  elapsedMinutes,
  type FloorBoardThresholds,
  getTableAttention,
  minutesLate,
  minutesUntil,
} from './attention';
import {
  groupLabel,
  groupSeats,
  MergedTablesList,
  MergeGroupActions,
  MergeInlinePicker,
  MergeMarker,
  type TileMerge,
} from './merge';
import { qrAriaSuffix, QrTileLine, type QrTileMarker, qrTileStyle } from './qr';
import styles from './ready.module.css';

export type StatusColorClasses = {
  /** Tile background + border. */
  bg: string;
  border: string;
  /** Status label text colour. */
  label: string;
  /** Strip + status dot. */
  dot: string;
  strip: string;
  /** Popover status pill. */
  pill: string;
};

const SYSTEM_STATUS_COLORS: Record<string, StatusColorClasses> = {
  AVAILABLE: {
    bg: 'bg-green-50 dark:bg-green-950/30',
    border: 'border-green-200 dark:border-green-900',
    label: 'text-green-700 dark:text-green-300',
    dot: 'bg-green-500',
    strip: 'bg-green-500',
    pill: 'bg-green-100 text-green-700 dark:bg-green-400/20 dark:text-green-300',
  },
  OCCUPIED: {
    bg: 'bg-slate-100 dark:bg-slate-900/40',
    border: 'border-slate-300 dark:border-slate-700',
    label: 'text-slate-700 dark:text-slate-300',
    dot: 'bg-slate-500',
    strip: 'bg-slate-500',
    pill: 'bg-secondary text-secondary-foreground',
  },
  RESERVED: {
    bg: 'bg-blue-50 dark:bg-blue-950/30',
    border: 'border-blue-200 dark:border-blue-900',
    label: 'text-blue-700 dark:text-blue-300',
    dot: 'bg-blue-500',
    strip: 'bg-blue-500',
    pill: 'bg-blue-100 text-blue-700 dark:bg-blue-400/20 dark:text-blue-300',
  },
  NEEDS_CLEANING: {
    bg: 'bg-red-50 dark:bg-red-950/30',
    border: 'border-red-200 dark:border-red-900',
    label: 'text-red-700 dark:text-red-300',
    dot: 'bg-red-500',
    strip: 'bg-red-500',
    pill: 'bg-red-100 text-red-700 dark:bg-red-400/20 dark:text-red-300',
  },
};

export const DEFAULT_STATUS_COLOR: StatusColorClasses = {
  bg: 'bg-muted/20',
  border: 'border-border',
  label: 'text-muted-foreground',
  dot: 'bg-muted-foreground/40',
  strip: 'bg-muted-foreground/40',
  pill: 'bg-muted text-muted-foreground',
};

export function buildStatusColorMap(
  statuses: readonly { code: string }[],
): Record<string, StatusColorClasses> {
  return Object.fromEntries(
    statuses
      .filter(({ code }) => SYSTEM_STATUS_COLORS[code])
      .map(({ code }) => [code, SYSTEM_STATUS_COLORS[code]]),
  );
}

/** Elapsed minutes formatted as `H:MM` for the tile and popover timers. */
export function formatElapsed(minutes: number): string {
  const clamped = Math.max(0, Math.floor(minutes));
  return `${Math.floor(clamped / 60)}:${String(clamped % 60).padStart(2, '0')}`;
}

/** A reservation / status timestamp as a wall-clock time, e.g. `7:30 PM`. */
export function formatClockTime(iso: string): string {
  return new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

/** Initials avatar for a captain (floor tiles in assign mode, the captains rail). */
export function CaptainAvatar({
  name,
  className,
}: {
  name: string;
  className?: string;
}): ReactElement {
  return (
    <span
      aria-hidden
      className={cn(
        'grid size-4 shrink-0 place-items-center rounded-full bg-primary text-[8px] font-bold leading-none text-primary-foreground',
        className,
      )}
    >
      {initialsOf(name)}
    </span>
  );
}

/** Assign-captains mode (REST-99): the tile becomes a selectable, draggable checkbox. */
export type TileAssignState = {
  selected: boolean;
  /** Skipped by a bulk assignment because someone else changed its captain. */
  conflict: boolean;
  /** Another captain's table while the board is focused on one captain. */
  dimmed: boolean;
  onToggle: (event: MouseEvent<HTMLButtonElement>) => void;
  /** Drag onto a captain (mouse, touch and pen), wired by the floor board's dnd-kit context. */
  drag?: {
    setNodeRef: (element: HTMLElement | null) => void;
    listeners: DraggableSyntheticListeners;
    isDragging: boolean;
  };
};

type FloorTileProps = {
  table: RestaurantTable;
  colorClasses: StatusColorClasses;
  nowMs: number;
  canReserve: boolean;
  canEditReservation: boolean;
  canViewOrder: boolean;
  canStartOrder: boolean;
  canReadBill: boolean;
  canAssignCaptain: boolean;
  canTransitionStatus: boolean;
  /** REST-115: offers "Void order" while the open order has nothing being prepared. */
  canVoidOrder?: boolean;
  statuses: readonly { id: string; code: string; name: string }[];
  onWalkInClick: (table: RestaurantTable) => void;
  /** Optional size overrides (merged last); omitted by the floor board, which keeps its sizes. */
  className?: string;
  /** QR ordering marker (pending guest order, bill request, no captain). */
  qr?: QrTileMarker;
  /** Set while the floor board is in assign-captains mode; replaces the actions popover. */
  assign?: TileAssignState;
  /**
   * Height of the sticky bars above the tile (px). Used as the popups' top collision padding, so
   * Base UI flips them below the tile instead of drawing them over those bars.
   */
  popupTopInset?: number;
  /** Merged groups (REST-117): the group's primary row and the section's tables. */
  merge?: TileMerge;
};

export default function FloorTile(props: FloorTileProps): ReactElement {
  const { table, colorClasses, nowMs, statuses } = props;
  // REST-144: the server only sends the seated party or the booking holding the table, so the
  // tile renders it as-is instead of re-deriving the hold window here.
  const reservation = table.activeReservation;
  const statusCode = table.currentStatus.code;
  const [open, setOpen] = useState(false);
  const [voiding, setVoiding] = useState(false);
  const [statusChange, setStatusChange] = useState<StatusChange | null>(null);
  const statusTransition = useTableStatusTransition();
  const isPhone = useMediaQuery('(max-width: 767px)');

  const qrSession = table.activeQrSession;
  const firstQrGuest = qrSession?.guests[0];
  const thresholds = useFloorBoardThresholds();
  const attention = getTableAttention(table, nowMs, thresholds);
  const hasReadyTickets = table.readyKotCount > 0;
  const elapsed = elapsedMinutes(table.statusChangedAt, nowMs);
  // Base UI flips a popup to the other side when it would cross this padding.
  const collisionPadding = {
    top: 12 + (props.popupTopInset ?? 0),
    right: 12,
    bottom: 12,
    left: 12,
  };

  const group = table.mergeGroup;
  const isPrimary = group?.primaryTableId === table.id;
  // A linked table defers to its primary: no timer of its own, just where it belongs.
  const linkedTo = group && !isPrimary ? (group.tables[0]?.tableNumber ?? '') : null;
  const showsTimer = statusCode === 'OCCUPIED' || statusCode === 'NEEDS_CLEANING';
  const tileTime = linkedTo
    ? null
    : showsTimer
      ? formatElapsed(elapsed)
      : statusCode === 'RESERVED' && reservation
        ? formatClockTime(reservation.reservationAt)
        : null;
  const subLine = linkedTo
    ? `↳ Linked · ${linkedTo}`
    : hasReadyTickets
      ? `${table.readyKotCount} ready to serve`
      : statusCode === 'AVAILABLE'
        ? 'Free'
        : attention === 'arriving-late' && reservation
          ? `Late · ${minutesLate(reservation.reservationAt, nowMs)} min`
          : table.captain
            ? firstNameOf(table.captain.name)
            : reservation
              ? `${reservation.guest.guestName} ×${reservation.partySize}`
              : firstQrGuest && qrSession
                ? `${firstNameOf(firstQrGuest.displayName)} ×${qrSession.guestCount}`
                : '—';

  const ariaLabel = `Table ${table.tableNumber}, ${table.capacity} seats, ${table.currentStatus.name}${
    attention ? ', needs attention' : ''
  }${hasReadyTickets ? `, ${table.readyKotCount} tickets ready to serve` : ''}${
    group ? `, merged group ${groupLabel(group)}${isPrimary ? ', primary table' : ''}` : ''
  }${qrAriaSuffix(props.qr)}. Open actions`;
  const qrLine =
    props.qr && (props.qr.waitingSince || props.qr.noCaptain || props.qr.billRequested);

  const assign = props.assign;
  const captainLine = table.captain ? (
    <span className="flex min-w-0 items-center gap-1 text-[11px] xl:text-xs">
      <CaptainAvatar name={table.captain.name} />
      <span className="truncate">{firstNameOf(table.captain.name)}</span>
    </span>
  ) : (
    <span className="flex min-w-0 items-center gap-1 text-[11px] font-medium text-amber-700 xl:text-xs dark:text-amber-300">
      <span
        aria-hidden
        className="size-4 shrink-0 rounded-full border border-dashed border-amber-500"
      />
      <span className="truncate">No captain</span>
    </span>
  );

  const tileInner = (
    <>
      {assign && (
        <span
          aria-hidden
          className={cn(
            'absolute -left-[7px] -top-[7px] grid size-5 place-items-center rounded-full border-2',
            assign.selected
              ? 'border-primary bg-primary text-primary-foreground'
              : 'border-input bg-background',
          )}
        >
          {assign.selected && <Check className="size-3" strokeWidth={3} />}
        </span>
      )}
      {assign?.conflict ? (
        <span
          aria-hidden
          className="absolute -right-[7px] -top-[7px] grid size-5 place-items-center rounded-full border-2 border-white bg-red-500 text-white"
        >
          <TriangleAlert className="size-3" />
        </span>
      ) : (
        (hasReadyTickets || Boolean(attention)) && (
          <span
            aria-hidden
            className="absolute -right-[7px] -top-[7px] grid size-5 place-items-center rounded-full border-2 border-white bg-amber-500 text-[11px] font-bold leading-none text-stone-900"
          >
            {hasReadyTickets ? '✓' : '!'}
          </span>
        )
      )}
      <div className="flex w-full items-start justify-between">
        <span className="flex min-w-0 max-w-[70%] items-center gap-1">
          <span className="truncate text-base font-bold leading-none xl:text-lg">
            {table.tableNumber}
          </span>
          {group && <MergeMarker primary={isPrimary} />}
        </span>
        <span className="flex items-center gap-0.5 text-xs text-muted-foreground">
          <Users className="size-3" aria-hidden />
          {table.capacity}
        </span>
      </div>
      <span
        className={cn(
          'mt-1 truncate text-[10px] font-semibold uppercase tracking-wide xl:text-[11px]',
          colorClasses.label,
        )}
      >
        {table.currentStatus.name}
      </span>
      <div className="mt-auto w-full">
        {tileTime && (
          <span className="block text-[13px] font-semibold tabular-nums xl:text-[15px]">
            {tileTime}
          </span>
        )}
        {assign ? (
          captainLine
        ) : qrLine ? (
          <QrTileLine marker={props.qr} />
        ) : (
          <span className="block truncate text-[11px] text-muted-foreground xl:text-xs dark:text-muted-foreground">
            {subLine}
          </span>
        )}
        <span
          className={cn('mt-1 block h-[3px] rounded-full xl:mt-[5px]', colorClasses.strip)}
          aria-hidden
        />
      </div>
    </>
  );

  const tileClassName = cn(
    'relative flex h-[100px] w-[88px] cursor-pointer flex-col rounded-[10px] border px-[9px] py-2 text-left transition-transform',
    'hover:-translate-y-0.5 hover:shadow-md focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-offset-2',
    // No z-index on the open state: the tile must stay under the sticky floor header and section
    // headings (z-20 / z-10) while scrolling. The tooltip and popover are portaled (see below).
    'data-[popup-open]:shadow-lg data-[popup-open]:ring-2 data-[popup-open]:ring-primary data-[popup-open]:ring-offset-2',
    'xl:h-[120px] xl:w-[112px] xl:rounded-xl xl:px-[11px] xl:py-2.5',
    colorClasses.bg,
    colorClasses.border,
    hasReadyTickets && styles.ready,
    assign
      ? cn(
          'select-none ring-offset-2',
          assign.conflict ? 'ring-2 ring-red-500' : assign.selected && 'ring-2 ring-primary',
          assign.dimmed && 'opacity-40',
          // Touch: keep scrolling, no double-tap zoom delay, no iOS long-press callout.
          assign.drag && 'touch-manipulation [-webkit-touch-callout:none]',
          // Selected tiles can be dragged onto a captain: open hand on hover, fist while pressed.
          assign.selected && assign.drag && 'cursor-grab active:cursor-grabbing',
          assign.drag?.isDragging && 'opacity-50',
        )
      : cn(
          attention && !hasReadyTickets && 'ring-2 ring-amber-500',
          props.qr?.waitingSince && 'qr-pulse',
        ),
    props.className,
  );
  const tileStyle = qrTileStyle(props.qr);

  if (assign) {
    return (
      <button
        type="button"
        role="checkbox"
        aria-checked={assign.selected}
        aria-label={`Table ${table.tableNumber}, ${table.capacity} seats, ${table.currentStatus.name}, ${
          table.captain ? `captain ${table.captain.name}` : 'no captain'
        }${assign.conflict ? ', not assigned because it was just changed' : ''}`}
        className={tileClassName}
        data-table-id={table.id}
        ref={assign.drag?.setNodeRef}
        {...assign.drag?.listeners}
        onClick={assign.onToggle}
      >
        {tileInner}
      </button>
    );
  }

  // A linked tile opens the whole group's popover, driven by the primary's row.
  const popoverTable = linkedTo && props.merge?.primary ? props.merge.primary : table;
  // An unassigned linked tile can change status through an assigned primary.
  const statusTable = table.canUpdateStatus ? table : popoverTable;
  const popoverBody = (
    <TablePopoverBody
      {...props}
      table={popoverTable}
      attention={
        popoverTable === table ? attention : getTableAttention(popoverTable, nowMs, thresholds)
      }
      thresholds={thresholds}
      elapsed={
        popoverTable === table ? elapsed : elapsedMinutes(popoverTable.statusChangedAt, nowMs)
      }
      onClose={() => setOpen(false)}
      onVoidOrder={() => {
        setOpen(false);
        setVoiding(true);
      }}
      canChangeStatus={props.canTransitionStatus && statusTable.canUpdateStatus}
      statusChangePending={statusTransition.isPending}
      onRequestStatusChange={(change) => {
        if (statusTransition.isPending) return;
        setOpen(false);
        void statusTransition.request(statusTable, change, setStatusChange).catch(() => {
          // The mutation hook reports API failures.
        });
      }}
    />
  );
  const voidDialog =
    voiding && popoverTable.openOrderId ? (
      <VoidOrderDialog
        orderId={popoverTable.openOrderId}
        tableNumber={popoverTable.tableNumber}
        onClose={() => setVoiding(false)}
      />
    ) : null;

  const statusDialog = statusChange && (
    <TableStatusDialog
      table={statusTable}
      change={statusChange}
      onClose={() => setStatusChange(null)}
    />
  );

  // Phone: the actions render in a bottom Sheet instead of an anchored popover.
  if (isPhone) {
    return (
      <>
        <Sheet open={open} onOpenChange={setOpen}>
          <SheetTrigger
            aria-label={ariaLabel}
            className={tileClassName}
            style={tileStyle}
            data-table-id={table.id}
          >
            {tileInner}
          </SheetTrigger>
          <SheetContent
            side="bottom"
            showCloseButton={false}
            className="max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-t-2xl p-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          >
            {popoverBody}
          </SheetContent>
        </Sheet>
        {statusDialog}
        {voidDialog}
      </>
    );
  }

  return (
    <>
      <Popover.Root open={open} onOpenChange={setOpen}>
        <Tooltip.Root>
          <Popover.Trigger
            render={<Tooltip.Trigger delay={300} closeOnClick />}
            aria-label={ariaLabel}
            className={tileClassName}
            style={tileStyle}
            data-table-id={table.id}
          >
            {tileInner}
          </Popover.Trigger>
          <Tooltip.Portal>
            <Tooltip.Positioner
              // Below the sticky floor header (z-20), above section headings and the rail (z-10).
              className="z-[15] hidden xl:block"
              sideOffset={8}
              collisionPadding={collisionPadding}
              collisionAvoidance={{ side: 'flip', align: 'shift' }}
            >
              <Tooltip.Popup className="w-56 rounded-lg border bg-popover p-3 text-left text-sm text-popover-foreground shadow-lg">
                <TileTooltip table={table} colorClasses={colorClasses} nowMs={nowMs} />
              </Tooltip.Popup>
            </Tooltip.Positioner>
          </Tooltip.Portal>
        </Tooltip.Root>
        {/* Touch-only scrim; desktop (xl) relies on outside-press without dimming. */}
        <Popover.Backdrop className="z-40 bg-black/20 xl:hidden" />
        <Popover.Portal>
          <Popover.Positioner
            className="z-50"
            sideOffset={12}
            collisionPadding={collisionPadding}
            collisionAvoidance={{ side: 'flip', align: 'shift' }}
            sticky
          >
            <Popover.Popup className="relative w-[360px] rounded-xl border bg-popover text-sm text-popover-foreground shadow-xl focus:outline-none">
              <Popover.Arrow className="size-3.5 data-[side=bottom]:-top-[7px] data-[side=top]:-bottom-[7px] data-[side=top]:rotate-180 data-[side=left]:-right-[7px] data-[side=left]:rotate-90 data-[side=right]:-left-[7px] data-[side=right]:-rotate-90">
                <svg width="14" height="14" viewBox="0 0 14 14" className="fill-popover">
                  <path d="M0 7 L7 0 L14 7" className="stroke-border" strokeWidth="1" />
                </svg>
              </Popover.Arrow>
              <div className="max-h-[var(--available-height)] overflow-y-auto rounded-[inherit] p-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                {popoverBody}
              </div>
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      </Popover.Root>
      {statusDialog}
      {voidDialog}
    </>
  );
}

function TileTooltip({
  table,
  colorClasses,
  nowMs,
}: {
  table: RestaurantTable;
  colorClasses: StatusColorClasses;
  nowMs: number;
}): ReactElement {
  const reservation = table.activeReservation;
  const qrSession = table.activeQrSession;
  const unconfirmedQr = unconfirmedQrSession(table);
  const code = table.currentStatus.code;
  const timeInStatus =
    code === 'OCCUPIED' || code === 'NEEDS_CLEANING'
      ? formatElapsed(elapsedMinutes(table.statusChangedAt, nowMs))
      : code === 'RESERVED' && reservation
        ? formatClockTime(reservation.reservationAt)
        : null;

  return (
    <div className="space-y-1.5">
      <div className="flex items-center gap-2">
        <span className={cn('size-2 rounded-full', colorClasses.dot)} aria-hidden />
        <span className="font-semibold">{table.currentStatus.name}</span>
        {timeInStatus && <span className="tabular-nums text-muted-foreground">{timeInStatus}</span>}
      </div>
      {table.captain && (
        <p className="text-muted-foreground">
          Captain {table.captain.name} · {table.captain.role}
        </p>
      )}
      {reservation ? (
        <p className="text-muted-foreground">
          {reservation.guest.guestName} · {reservation.partySize}{' '}
          {reservation.partySize === 1 ? 'guest' : 'guests'} ·{' '}
          {formatClockTime(reservation.reservationAt)}
        </p>
      ) : (
        qrSession &&
        qrSession.guests.length > 0 && (
          <p className="text-muted-foreground">
            {formatQrGuestNames(qrSession.guests)} · {qrSession.guestCount}{' '}
            {qrSession.guestCount === 1 ? 'guest' : 'guests'} · QR ·{' '}
            {formatClockTime(qrSession.startedAt)}
          </p>
        )
      )}
      {unconfirmedQr && (
        <p className="text-amber-700 dark:text-amber-300">
          Also ordering by QR: {formatQrGuestNames(unconfirmedQr.guests)}
        </p>
      )}
    </div>
  );
}

type TablePopoverBodyProps = FloorTileProps & {
  attention: ReturnType<typeof getTableAttention>;
  /** The same thresholds that raised `attention`, so the callout names the saved targets. */
  thresholds: FloorBoardThresholds;
  elapsed: number;
  onClose: () => void;
  onVoidOrder: () => void;
  onRequestStatusChange: (change: StatusChange) => void;
  canChangeStatus: boolean;
  statusChangePending: boolean;
};

function TablePopoverBody(props: TablePopoverBodyProps): ReactElement {
  const { table, colorClasses, nowMs, attention, thresholds, elapsed, statuses } = props;
  const showSidePane = useShowSidePane();
  const [mergingAnother, setMergingAnother] = useState(false);
  const group = table.mergeGroup;
  const canMerge = props.canTransitionStatus && table.canUpdateStatus && Boolean(props.merge);
  const showChangeTable = useShowChangeTableModal();
  const showNoShow = useShowReservationNoShowModal();
  const { can } = usePermissions();

  const statusCode = table.currentStatus.code;
  const reservation = table.activeReservation;
  const waitingRoundId = can(Permission.QR_ORDER_READ) ? props.qr?.waitingRoundId : null;
  const statusConflict = table.openOrderId
    ? TABLE_STATUS_OPEN_ORDER
    : reservation?.status === 'SEATED'
      ? TABLE_STATUS_SEATED_RESERVATION
      : null;
  // REST-118: a seated visit moves by table (it may have no reservation, e.g. QR-only); a held
  // booking moves by reservation.
  const moveSource =
    reservation?.status === 'BOOKED' && statusCode === 'RESERVED'
      ? { reservationId: reservation.id }
      : reservation?.status === 'SEATED' || table.openOrderId
        ? { fromTableId: table.id }
        : null;
  const canChangeTable =
    can(Permission.RESERVATION_MOVE_TABLE) &&
    moveSource !== null &&
    (statusCode === 'OCCUPIED' || statusCode === 'RESERVED');

  async function editReservation(): Promise<void> {
    if (!reservation) return;
    try {
      // The board may be a few seconds old: make sure the booking is still on this table and
      // still editable. Whether it holds the table is the server's call (REST-144).
      const current = await getReservation(reservation.id);
      if (current.tableId !== table.id || !EDITABLE_RESERVATION_STATUSES.includes(current.status)) {
        toast.error('This reservation is no longer active for this table.');
        return;
      }
      showSidePane(SidePaneType.ReservationEdit, {
        reservation: current,
      });
    } catch {
      toast.error('Unable to load the reservation.');
    }
  }

  function changeStatus(code: string): void {
    if (code === statusCode) return;
    const target = statuses.find((status) => status.code === code);
    if (!target) return;
    props.onRequestStatusChange({
      fromName: table.currentStatus.name,
      toName: target.name,
      toCode: target.code,
    });
  }

  // Status row (§1.4): a pill plus a state-specific timer / time and a muted since/until line.
  const since = formatClockTime(table.statusChangedAt);
  let timer: ReactNode = null;
  let subtle: ReactNode = null;
  if (statusCode === 'AVAILABLE') {
    subtle = `Free for ${Math.round(elapsed)} min`;
  } else if (statusCode === 'RESERVED' && reservation) {
    const until = Math.round(minutesUntil(reservation.reservationAt, nowMs));
    timer = formatClockTime(reservation.reservationAt);
    subtle =
      until >= 0
        ? `in ${until} min`
        : reservation.holdUntil
          ? `${Math.abs(until)} min late · held until ${formatClockTime(reservation.holdUntil)}`
          : `${Math.abs(until)} min late`;
  } else {
    timer = formatElapsed(elapsed);
    subtle = `since ${since}`;
  }

  const orderAction =
    props.canViewOrder && statusCode !== 'AVAILABLE' && (table.openOrderId || reservation) ? (
      <Link
        href={
          table.openOrderId || !reservation
            ? tableOrderHref(table.id)
            : tableOrderHref(table.id, {
                reservationId: reservation.id,
                start: props.canStartOrder,
              })
        }
        className={cn(buttonVariants({ size: 'default' }), 'h-11 w-full xl:h-9')}
      >
        {table.openOrderId ? 'View order' : props.canStartOrder ? 'Start order' : 'View order'}
      </Link>
    ) : null;
  const guestPhone = guestPhoneValue(table);
  const unconfirmedQr = unconfirmedQrSession(table);
  const showVisitDetails =
    (statusCode !== 'AVAILABLE' && statusCode !== 'NEEDS_CLEANING') ||
    Boolean(
      table.activeQrSession &&
      table.activeQrSession.guests.length > 0 &&
      statusCode !== 'NEEDS_CLEANING',
    );

  const primary =
    statusCode === 'AVAILABLE' && props.canReserve ? (
      <Button className="h-11 w-full xl:h-9" onClick={() => props.onWalkInClick(table)}>
        Create walk-in
      </Button>
    ) : statusCode === 'NEEDS_CLEANING' && !statusConflict && props.canChangeStatus ? (
      <Button
        className="h-11 w-full xl:h-9"
        disabled={props.statusChangePending}
        onClick={() => changeStatus('AVAILABLE')}
      >
        Mark available
      </Button>
    ) : (
      orderAction
    );

  const canEditReservation = Boolean(reservation) && props.canEditReservation;
  const secondary: ReactNode[] = [];
  if (props.canReadBill && table.billSummary) {
    secondary.push(
      <Link
        key="bill"
        href={`/billing/${table.billSummary.id}`}
        className={buttonVariants({ variant: 'outline' })}
      >
        View bill
      </Link>,
    );
    if (table.billSummary.status !== 'CANCELLED') {
      secondary.push(
        <Link
          key="invoice"
          href={`/billing/${table.billSummary.id}/invoice`}
          className={buttonVariants({ variant: 'outline' })}
        >
          Invoice
        </Link>,
      );
    }
  }
  if (canChangeTable && moveSource) {
    secondary.push(
      <Button
        key="change-table"
        variant="outline"
        className="h-11 w-full xl:h-9"
        onClick={() => {
          props.onClose();
          showChangeTable(moveSource);
        }}
      >
        <ArrowRightLeft className="size-4" aria-hidden />
        Change table
      </Button>,
    );
  }
  // REST-143: the booked guest is late and the table is still held for them.
  if (attention === 'arriving-late' && reservation && props.canEditReservation) {
    secondary.push(
      <Button
        key="no-show"
        variant="outline"
        className="h-11 w-full xl:h-9"
        onClick={() => {
          props.onClose();
          showNoShow({
            id: reservation.id,
            guestName: reservation.guest.guestName,
            partySize: reservation.partySize,
            reservationAt: reservation.reservationAt,
            tableNumber: table.tableNumber,
          });
        }}
      >
        Mark no-show
      </Button>,
    );
  }
  if (canEditReservation) {
    secondary.push(
      <Button
        key="edit"
        variant="outline"
        className="h-11 w-full xl:h-9"
        onClick={() => void editReservation()}
      >
        Edit reservation
      </Button>,
    );
  }
  // REST-117: grow a seated single table with an Available one from its section.
  if (canMerge && !group && statusCode === 'OCCUPIED') {
    secondary.push(
      <Button
        key="merge"
        variant={mergingAnother ? 'secondary' : 'outline'}
        className="h-auto min-h-11 w-full gap-1.5 whitespace-normal xl:min-h-9"
        aria-expanded={mergingAnother}
        onClick={() => setMergingAnother((open) => !open)}
      >
        <Link2 className="size-4 shrink-0" aria-hidden />
        Merge another table
      </Button>,
    );
  }

  return (
    <div className="divide-y divide-border">
      {/* Header */}
      <div className="flex items-center gap-3 pb-3">
        {group ? (
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[22px] font-bold leading-none">{groupLabel(group)}</span>
              <span
                className={cn(
                  'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium',
                  group.kind === 'RESERVED'
                    ? 'bg-blue-100 text-blue-700 dark:bg-blue-400/20 dark:text-blue-300'
                    : 'bg-muted text-foreground',
                )}
              >
                <Link2 className="size-3" aria-hidden />
                {group.kind === 'RESERVED' ? 'Booked together' : 'Merged group'}
              </span>
            </div>
            <span className="mt-1 flex items-center gap-1 text-sm text-muted-foreground">
              {table.section.name} ·
              <Users className="size-3.5" aria-hidden />
              {groupSeats(group)} seats
            </span>
          </div>
        ) : (
          <>
            <span className="text-[22px] font-bold leading-none">{table.tableNumber}</span>
            <span className="text-sm text-muted-foreground">{table.section.name}</span>
            <span className="flex items-center gap-1 text-sm text-muted-foreground">
              <Users className="size-4" aria-hidden />
              {table.capacity} seats
            </span>
          </>
        )}
        <Button
          variant="ghost"
          size="icon"
          aria-label="Close"
          className="ml-auto size-11"
          onClick={props.onClose}
        >
          <X className="size-5" />
        </Button>
      </div>

      {/* Status row */}
      <div className="flex items-center gap-3 py-3">
        <span
          className={cn(
            'inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium',
            colorClasses.pill,
          )}
        >
          <span className={cn('size-2 rounded-full', colorClasses.dot)} aria-hidden />
          {table.currentStatus.name}
        </span>
        {timer && (
          <span className="flex items-center gap-1 text-lg font-bold tabular-nums">
            <Clock className="size-4 text-muted-foreground" aria-hidden />
            {timer}
          </span>
        )}
        <span className="ml-auto text-xs text-muted-foreground">{subtle}</span>
      </div>

      {group && <MergedTablesList group={group} />}

      {/* Attention callout */}
      {attention && (
        <div className="py-3">
          <AttentionCallout
            attention={attention}
            reservation={reservation}
            nowMs={nowMs}
            thresholds={thresholds}
          />
        </div>
      )}

      {/* Details */}
      <div className="py-1.5">
        <DetailRow label="Guest" value={guestValue(table)} />
        {unconfirmedQr && (
          <DetailRow
            label="QR guests"
            value={
              <span className="text-amber-700 dark:text-amber-300">
                {formatQrGuestNames(unconfirmedQr.guests)} · not confirmed
              </span>
            }
          />
        )}
        {showVisitDetails && guestPhone && <DetailRow label="Phone" value={guestPhone} />}
        {showVisitDetails && <DetailRow label="Booking" value={bookingValue(table, nowMs)} />}
        <DetailRow
          label="Captain"
          value={
            table.captain ? (
              <span className="inline-flex items-center justify-end gap-1.5">
                <CaptainAvatar name={table.captain.name} />
                <span>{table.captain.name}</span>
              </span>
            ) : (
              <span className="text-muted-foreground">Unassigned</span>
            )
          }
        />
        {(statusCode === 'OCCUPIED' || statusCode === 'RESERVED') && (
          <DetailRow
            label="Order"
            value={
              table.openOrderId ? (
                <span className="inline-flex items-center gap-1.5">
                  <span className="size-2 rounded-full bg-green-500" aria-hidden />
                  Open
                </span>
              ) : (
                <span className="text-muted-foreground">Not started</span>
              )
            }
          />
        )}
      </div>

      {/* Actions */}
      {(primary || waitingRoundId || secondary.length > 0) && (
        <div className="space-y-2 py-3">
          {primary}
          {waitingRoundId && (
            <Link
              href={`/qr-orders/rounds/${waitingRoundId}`}
              prefetch={false}
              className={cn(buttonVariants({ variant: 'outline' }), 'h-11 w-full xl:h-9')}
            >
              <QrCode className="size-4" aria-hidden />
              Review QR order
            </Link>
          )}
          {secondary.length > 0 && (
            <div className="grid grid-cols-1 gap-2 min-[360px]:grid-cols-2">{secondary}</div>
          )}
        </div>
      )}

      {/* REST-117: inline picker for "Merge another table" on a single seated table. */}
      {mergingAnother && props.merge && (
        <div className="py-3">
          <MergeInlinePicker
            primary={table}
            sectionTables={props.merge.sectionTables}
            onMerged={props.onClose}
          />
        </div>
      )}

      {/* REST-117: Add table / Unmerge for a live merged group. */}
      {canMerge && group?.kind === 'ACTIVE' && props.merge && (
        <MergeGroupActions
          primary={table}
          group={group}
          sectionTables={props.merge.sectionTables}
          onDone={props.onClose}
        />
      )}

      {/* REST-115: only while no line of the open order is being prepared. */}
      {props.canVoidOrder && table.openOrderId && !table.openOrderStarted && (
        <div className="py-2">
          <Button
            variant="ghost"
            className="h-11 w-full justify-start gap-2.5 px-3 text-[15px] text-red-700 hover:bg-red-50 hover:text-red-800 dark:text-red-400 dark:hover:bg-red-950/40 xl:h-9"
            onClick={props.onVoidOrder}
          >
            <Trash2 className="size-4" aria-hidden />
            Void order
          </Button>
        </div>
      )}

      {/* Status radiogroup */}
      {props.canChangeStatus && statuses.length > 0 && (
        <div className="py-3">
          <p className="mb-1.5 text-[13px] text-muted-foreground">Status</p>
          <div
            role="radiogroup"
            aria-label="Change table status"
            className="grid grid-cols-2 gap-1 rounded-[9px] bg-muted p-1 min-[380px]:grid-cols-4"
          >
            {statuses.map((status) => {
              const active = status.code === statusCode;
              return (
                <button
                  key={status.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  disabled={
                    props.statusChangePending ||
                    (!active &&
                      Boolean(statusConflict) &&
                      requiresTableWithoutActiveService(status.code)) ||
                    (!props.canReserve &&
                      ['RESERVATION', 'WALK_IN'].includes(
                        getTableStatusTransition(statusCode, status.code),
                      ))
                  }
                  onClick={() => changeStatus(status.code)}
                  className={cn(
                    'min-w-0 rounded-md px-1 py-1.5 text-xs transition-colors disabled:opacity-50',
                    active
                      ? 'bg-card font-semibold text-foreground shadow-sm'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {status.name}
                </button>
              );
            })}
          </div>
          {statusConflict && <p className="mt-2 text-xs text-muted-foreground">{statusConflict}</p>}
        </div>
      )}

      {/* Captain */}
      {props.canAssignCaptain && (
        <div className="py-3 [&>div]:w-full">
          <TableCaptainAction table={table} />
        </div>
      )}
    </div>
  );
}

function formatQrGuestNames(guests: readonly { displayName: string }[]): string {
  if (guests.length === 0) return '';
  if (guests.length <= 2) return guests.map((guest) => guest.displayName).join(', ');
  return `${guests[0]?.displayName}, ${guests[1]?.displayName} +${guests.length - 2}`;
}

/**
 * The table's QR visit when a party holds the table but the visit isn't confirmed as theirs: other
 * guests may be ordering by QR here, so staff must check before approving or moving anyone.
 */
function unconfirmedQrSession(table: RestaurantTable): RestaurantTable['activeQrSession'] {
  const reservation = table.activeReservation;
  const session = table.activeQrSession;
  if (!reservation || !session || session.guests.length === 0) return null;
  return session.reservationId === reservation.id ? null : session;
}

function guestPhoneValue(table: RestaurantTable): string | null {
  if (table.activeReservation?.guest.phoneNumber) return table.activeReservation.guest.phoneNumber;
  const qrGuests = table.activeQrSession?.guests ?? [];
  if (qrGuests.length > 0) return qrGuests[0]?.phoneNumber ?? null;
  return null;
}

function guestValue(table: RestaurantTable): ReactNode {
  const code = table.currentStatus.code;
  const reservation = table.activeReservation;
  const qrSession = table.activeQrSession;
  if (code === 'NEEDS_CLEANING') {
    return (
      <span className="text-muted-foreground">
        Last guest · Left {formatClockTime(table.statusChangedAt)}
      </span>
    );
  }
  if (reservation) {
    return `${reservation.guest.guestName} · ${reservation.partySize} ${reservation.partySize === 1 ? 'guest' : 'guests'}`;
  }
  if (qrSession && qrSession.guests.length > 0) {
    return `${formatQrGuestNames(qrSession.guests)} · ${qrSession.guestCount} ${qrSession.guestCount === 1 ? 'guest' : 'guests'}`;
  }
  if (code === 'AVAILABLE') return <span className="text-muted-foreground">No one seated</span>;
  return <span className="text-muted-foreground">—</span>;
}

function bookingValue(table: RestaurantTable, nowMs: number): ReactNode {
  const reservation = table.activeReservation;
  if (reservation) {
    const time = formatClockTime(reservation.reservationAt);
    if (reservation.status === 'SEATED') return `Seated · ${time}`;
    return `${formatRelativeDay(reservation.reservationAt, nowMs)}, ${time}`;
  }
  if (table.activeQrSession) {
    return `QR order · ${formatClockTime(table.activeQrSession.startedAt)}`;
  }
  return <span className="text-muted-foreground">—</span>;
}

/** "Today" / "Tomorrow" / "Yesterday", else a short date: a hold can cross midnight. */
function formatRelativeDay(iso: string, nowMs: number): string {
  const day = (ms: number): number => {
    const date = new Date(ms);
    return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  };
  const diffDays = Math.round((day(new Date(iso).getTime()) - day(nowMs)) / 86_400_000);
  if (diffDays === 0) return 'Today';
  if (diffDays === 1) return 'Tomorrow';
  if (diffDays === -1) return 'Yesterday';
  return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

function DetailRow({ label, value }: { label: string; value: ReactNode }): ReactElement {
  return (
    <div className="flex min-h-8 items-center justify-between gap-3">
      <span className="text-[13px] text-muted-foreground">{label}</span>
      <span className="text-right text-sm">{value}</span>
    </div>
  );
}

function AttentionCallout({
  attention,
  reservation,
  nowMs,
  thresholds,
}: {
  attention: NonNullable<ReturnType<typeof getTableAttention>>;
  reservation: RestaurantTable['activeReservation'];
  nowMs: number;
  thresholds: FloorBoardThresholds;
}): ReactElement {
  const blue = attention === 'arriving-soon';
  let message: string;
  if (attention === 'long-seated') {
    message = `Seated past the ${formatElapsed(thresholds.turnTargetMinutes)} turn target`;
  } else if (attention === 'cleaning-overdue') {
    message = `Cleaning overdue past the ${thresholds.cleaningTargetMinutes} min target`;
  } else if (attention === 'arriving-late') {
    const late = reservation ? minutesLate(reservation.reservationAt, nowMs) : 0;
    const until = reservation?.holdUntil
      ? ` until ${formatClockTime(reservation.holdUntil)}`
      : ' until the late-arrival grace ends';
    message = `Booked guest is ${late} min late. The table stays held${until}, then the booking becomes a no-show.`;
  } else {
    const until = reservation
      ? Math.max(0, Math.round(minutesUntil(reservation.reservationAt, nowMs)))
      : 0;
    message = `Reserved guest arriving in ${until} min`;
  }

  return (
    <div
      className={cn(
        'flex items-start gap-2 rounded-lg border px-3 py-2 text-[13px]',
        blue
          ? 'border-blue-200 bg-blue-50 text-blue-800 dark:border-blue-900 dark:bg-blue-950/40 dark:text-blue-200'
          : 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200',
      )}
    >
      {blue ? (
        <Calendar className="mt-0.5 size-4 shrink-0" aria-hidden />
      ) : (
        <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
      )}
      <span>{message}</span>
    </div>
  );
}
