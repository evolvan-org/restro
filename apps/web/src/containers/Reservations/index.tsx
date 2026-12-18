'use client';

import type { Reservation } from '@rms/api-contract';
import { Permission } from '@rms/permissions';
import { MAX_PAGE_SIZE } from '@rms/shared';
import { cn } from 'cn';
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  MoreHorizontal,
  Plus,
  Search,
  TriangleAlert,
  Users,
} from 'lucide-react';
import Link from 'next/link';
import { type ReactElement, useState } from 'react';

import GuestIntakeSidePane from '@/components/SidePanes/GuestIntakeSidePane';
import type { GuestIntakeValues } from '@/components/SidePanes/GuestIntakeSidePane/mapper';
import { reservationTablesLabel } from '@/components/SidePanes/ReservationTableSidePane/mapper';
import { Button, buttonVariants } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import usePermissionGuard from '@/hooks/auth/usePermissionGuard';
import usePermissions from '@/hooks/auth/usePermissions';
import useNow from '@/hooks/useNow';
import { useReservations } from '@/services/api/requests/reservations';
import { useAssignableTables, useCaptainOptions } from '@/services/api/requests/tables';
import {
  useShowChangeTableModal,
  useShowReservationCancelModal,
  useShowReservationNoShowModal,
} from '@/store/hooks/modal';
import { useShowSidePane } from '@/store/hooks/sidepane';
import { SidePaneType } from '@/store/types/sidepane';

import {
  dayLabel,
  dayWindow,
  groupReservations,
  inTab,
  matchesSearch,
  primaryAction,
  RESERVATION_TABS,
  type ReservationAbilities,
  reservationStats,
  type ReservationTab,
  statusBadge,
  tabCounts,
} from './mapper';
import ReservationDetail from './ReservationDetail';

type Panel =
  | { kind: 'detail'; id: string | null }
  | {
      kind: 'new';
      key: number;
      prefill?: Pick<GuestIntakeValues, 'guestName' | 'phoneNumber' | 'partySize'>;
    }
  | { kind: 'walk'; key: number };

const DAY_MS = 86_400_000;
const NO_RESERVATIONS: Reservation[] = [];

function dayOffsetOf(iso: string, nowMs: number): number {
  const day = new Date(iso);
  day.setHours(0, 0, 0, 0);
  const today = new Date(nowMs);
  today.setHours(0, 0, 0, 0);
  return Math.round((day.getTime() - today.getTime()) / DAY_MS);
}

export default function Reservations(): ReactElement | null {
  const isAllowed = usePermissionGuard([Permission.RESERVATION_READ]);
  const { can } = usePermissions();
  const canRead = can(Permission.RESERVATION_READ);
  const abilities: ReservationAbilities = {
    canWrite: can(Permission.RESERVATION_WRITE),
    canAssign: can(Permission.RESERVATION_ASSIGN_TABLE),
    canMove: can(Permission.RESERVATION_MOVE_TABLE),
    canReadBill: can(Permission.BILL_READ),
    canStartOrder: can(Permission.ORDER_WRITE),
  };
  const canReadFloor = can(Permission.FLOOR_READ);
  // Re-render every 30 s so late badges, the attention box and Mark no-show stay current.
  const nowMs = useNow(30_000);
  const [tab, setTab] = useState<ReservationTab>('upcoming');
  const [dayOffset, setDayOffset] = useState(0);
  const [search, setSearch] = useState('');
  const [panel, setPanel] = useState<Panel>({ kind: 'detail', id: null });

  const day = dayWindow(dayOffset, nowMs);
  const reservations = useReservations(
    { page: 1, pageSize: MAX_PAGE_SIZE, sortDirection: 'asc', from: day.from, to: day.to },
    canRead,
  );
  // Parties seated on an earlier day (e.g. before midnight) are still in the room today.
  const seatedAnyDay = useReservations(
    { page: 1, pageSize: MAX_PAGE_SIZE, sortDirection: 'asc', status: 'SEATED' },
    canRead && dayOffset === 0,
  );
  const tables = useAssignableTables(canReadFloor);
  const captains = useCaptainOptions(can(Permission.TABLE_ASSIGN_CAPTAIN));

  const showSidePane = useShowSidePane();
  const showCancel = useShowReservationCancelModal();
  const showNoShow = useShowReservationNoShowModal();
  const showChangeTable = useShowChangeTableModal();

  if (!isAllowed) return null;

  // keepPreviousData shows the last day's rows while a new day loads: treat that as loading.
  const loading =
    reservations.isPending ||
    reservations.isPlaceholderData ||
    (dayOffset === 0 && (seatedAnyDay.isPending || seatedAnyDay.isPlaceholderData));
  const windowRows = loading ? NO_RESERVATIONS : (reservations.data?.data ?? NO_RESERVATIONS);
  const carriedOver =
    loading || dayOffset !== 0
      ? NO_RESERVATIONS
      : (seatedAnyDay.data?.data ?? NO_RESERVATIONS).filter(
          (seated) => !windowRows.some((row) => row.id === seated.id),
        );
  const dayRows = carriedOver.length > 0 ? [...carriedOver, ...windowRows] : windowRows;
  const truncated =
    (reservations.data?.meta.total ?? 0) > (reservations.data?.data.length ?? 0) && !loading;
  const counts = tabCounts(dayRows);
  const matching = dayRows.filter((r) => inTab(r, tab) && matchesSearch(r, search));
  const groups = groupReservations(matching, tab, nowMs);
  const stats = reservationStats(dayRows, canReadFloor ? (tables.data ?? null) : null, nowMs);
  const selected = panel.kind === 'detail' ? dayRows.find((r) => r.id === panel.id) : undefined;
  const dateText = dayLabel(dayOffset, day.date);

  const select = (reservation: Reservation): void =>
    setPanel({ kind: 'detail', id: reservation.id });
  const assign = (reservation: Reservation): void => {
    showSidePane(SidePaneType.ReservationTable, { reservation });
  };
  const move = (reservation: Reservation): void =>
    showChangeTable({ reservationId: reservation.id });
  const openNew = (prefill?: Extract<Panel, { kind: 'new' }>['prefill']): void =>
    setPanel({ kind: 'new', key: Date.now(), prefill });
  const created = (reservation: Reservation): void => {
    setDayOffset(dayOffsetOf(reservation.reservationAt, Date.now()));
    setTab(reservation.status === 'SEATED' ? 'seated' : 'upcoming');
    setSearch('');
    setPanel({ kind: 'detail', id: reservation.id });
  };

  const emptyState =
    dayRows.length === 0
      ? {
          title: `No reservations on ${day.date.toLocaleDateString('en-GB', {
            weekday: 'short',
            day: 'numeric',
            month: 'short',
          })}`,
          body:
            dayOffset === 0
              ? 'Bookings for today will show up here.'
              : 'Bookings for this day will show up here. Add one now, or go back to today.',
        }
      : search.trim()
        ? {
            title: `No guests match “${search.trim()}”`,
            body: 'Check the spelling, or search by the last 4 digits of their phone.',
          }
        : { title: 'Nothing here right now', body: 'Bookings move here as service goes on.' };

  const statTiles = [
    { label: 'Expected covers', value: String(stats.covers), sub: 'guests this day' },
    {
      label: 'Still to arrive',
      value: String(stats.toArrive),
      sub: `${stats.late} running late`,
      warn: stats.late > 0,
    },
    {
      label: 'Seated now',
      value: String(stats.seatedGuests),
      sub: `guests at ${stats.seatedTables} ${stats.seatedTables === 1 ? 'table' : 'tables'}`,
    },
    ...(stats.freeTables !== null
      ? [
          {
            label: 'Free tables',
            value: `${stats.freeTables} / ${stats.totalTables}`,
            sub: 'right now',
          },
        ]
      : []),
  ];

  return (
    <main className="flex min-h-full w-full flex-col">
      <header className="flex flex-col gap-4 border-b px-4 pt-5 sm:px-8">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="flex flex-col gap-1">
            <p className="text-xs text-muted-foreground">
              Service <span aria-hidden>/</span> Reservations
            </p>
            <h1 className="text-2xl font-semibold tracking-tight">Reservations</h1>
          </div>
          {abilities.canWrite && (
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="secondary"
                onClick={() => setPanel({ kind: 'walk', key: Date.now() })}
              >
                <Plus aria-hidden />
                Walk-in
              </Button>
              <Button type="button" onClick={() => openNew()} data-tour="reservations-new">
                <Plus aria-hidden />
                New reservation
              </Button>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div
            role="tablist"
            aria-label="Reservation status"
            className="flex gap-5"
            data-tour="reservations-tabs"
          >
            {RESERVATION_TABS.map((option) => {
              const active = tab === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setTab(option.value)}
                  className={cn(
                    '-mb-px inline-flex h-10 items-center gap-1.5 border-b-2 px-0.5 text-sm',
                    active
                      ? 'border-primary font-semibold text-primary'
                      : 'border-transparent font-medium text-muted-foreground hover:text-foreground',
                  )}
                >
                  {option.label}
                  <span
                    className={cn(
                      'rounded-lg px-1.5 text-xs font-semibold',
                      active ? 'bg-accent text-accent-foreground' : 'bg-secondary',
                    )}
                  >
                    {counts[option.value]}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2 pb-2">
            <div className="inline-flex h-8 items-center overflow-hidden rounded-md border bg-card">
              <button
                type="button"
                aria-label="Previous day"
                onClick={() => setDayOffset((offset) => offset - 1)}
                className="grid size-8 place-items-center hover:bg-muted"
              >
                <ChevronLeft className="size-4" aria-hidden />
              </button>
              <button
                type="button"
                onClick={() => setDayOffset(0)}
                title="Back to today"
                className="inline-flex h-8 items-center gap-1.5 border-x px-2.5 text-sm font-semibold hover:bg-muted"
              >
                <CalendarDays className="size-4 text-muted-foreground" aria-hidden />
                {dateText}
              </button>
              <button
                type="button"
                aria-label="Next day"
                onClick={() => setDayOffset((offset) => offset + 1)}
                className="grid size-8 place-items-center hover:bg-muted"
              >
                <ChevronRight className="size-4" aria-hidden />
              </button>
            </div>
            <label className="relative flex items-center">
              <Search
                className="pointer-events-none absolute left-2 size-4 text-muted-foreground"
                aria-hidden
              />
              <Input
                type="search"
                aria-label="Search guest or phone"
                placeholder="Search guest or phone"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                className="h-8 w-56 bg-card pl-8"
              />
            </label>
          </div>
        </div>
      </header>

      <div className="flex flex-1 flex-col xl:flex-row">
        <section
          aria-label="Reservations"
          className="flex min-w-0 flex-1 flex-col gap-5 px-4 py-5 sm:px-8 sm:pb-8"
        >
          <div
            className={cn(
              'grid grid-cols-2 gap-3',
              statTiles.length === 4 ? 'lg:grid-cols-4' : 'lg:grid-cols-3',
            )}
          >
            {statTiles.map((tile) => (
              <div
                key={tile.label}
                className="flex flex-col gap-0.5 rounded-lg border bg-card px-4 py-3"
              >
                <span className="text-xs font-medium text-muted-foreground">{tile.label}</span>
                <span className="text-2xl font-semibold tabular-nums">
                  {loading ? '–' : tile.value}
                </span>
                <span
                  className={cn(
                    'text-xs',
                    'warn' in tile && tile.warn
                      ? 'font-medium text-amber-700 dark:text-amber-300'
                      : 'text-muted-foreground',
                  )}
                >
                  {tile.sub}
                </span>
              </div>
            ))}
          </div>

          {reservations.isError ? (
            <div className="flex flex-col items-center gap-3 rounded-lg border px-4 py-8 text-center">
              <p role="alert" className="text-sm text-destructive">
                Unable to load reservations.
              </p>
              <Button type="button" variant="outline" onClick={() => void reservations.refetch()}>
                Try again
              </Button>
            </div>
          ) : loading ? (
            <p className="py-10 text-center text-sm text-muted-foreground">Loading reservations…</p>
          ) : groups.length === 0 ? (
            <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed px-6 py-12 text-center">
              <CalendarDays className="size-10 text-muted-foreground/60" aria-hidden />
              <h2 className="text-base font-semibold">{emptyState.title}</h2>
              <p className="max-w-sm text-sm text-muted-foreground">{emptyState.body}</p>
              <div className="mt-2 flex flex-wrap justify-center gap-2">
                {dayOffset !== 0 && (
                  <Button type="button" variant="outline" onClick={() => setDayOffset(0)}>
                    Go to today
                  </Button>
                )}
                {abilities.canWrite && (
                  <Button type="button" onClick={() => openNew()}>
                    New reservation
                  </Button>
                )}
              </div>
            </div>
          ) : (
            groups.map((group) => (
              <section
                key={group.key}
                aria-label={group.label}
                className={cn(
                  'flex flex-col gap-1',
                  group.attention &&
                    'rounded-lg border border-amber-200 bg-amber-50 p-3 dark:border-amber-400/30 dark:bg-amber-400/10',
                )}
              >
                <div className="flex items-center gap-2 px-1 pb-1">
                  {group.attention && (
                    <TriangleAlert className="size-4 text-amber-600" aria-hidden />
                  )}
                  <h2
                    className={cn(
                      'text-xs font-bold uppercase tracking-wider',
                      group.attention
                        ? 'text-amber-800 dark:text-amber-300'
                        : 'text-muted-foreground',
                    )}
                  >
                    {group.label}
                  </h2>
                  <span className="text-xs text-muted-foreground">
                    {group.reservations.length}{' '}
                    {group.reservations.length === 1 ? 'booking' : 'bookings'}
                  </span>
                  <span aria-hidden className="h-px flex-1 bg-border" />
                </div>
                {group.reservations.map((reservation) => (
                  <ReservationRow
                    key={reservation.id}
                    reservation={reservation}
                    abilities={abilities}
                    nowMs={nowMs}
                    selected={selected?.id === reservation.id}
                    onSelect={() => select(reservation)}
                    onAssign={() => {
                      select(reservation);
                      assign(reservation);
                    }}
                  />
                ))}
              </section>
            ))
          )}

          {truncated && (
            <p className="text-center text-xs text-muted-foreground">
              Showing the first {windowRows.length} reservations for this day.
            </p>
          )}
        </section>

        <aside
          aria-label={
            panel.kind === 'new'
              ? 'New reservation'
              : panel.kind === 'walk'
                ? 'Seat a walk-in'
                : 'Reservation details'
          }
          className="flex flex-col border-t bg-muted xl:w-[380px] xl:shrink-0 xl:border-t-0 xl:border-l"
        >
          {panel.kind === 'new' || panel.kind === 'walk' ? (
            <div className="flex flex-1 flex-col">
              <GuestIntakeSidePane
                key={panel.key}
                embedded
                initialMode={panel.kind === 'new' ? 'RESERVATION' : 'WALK_IN'}
                prefill={panel.kind === 'new' ? panel.prefill : undefined}
                onCancel={() => setPanel({ kind: 'detail', id: null })}
                onCreated={created}
              />
            </div>
          ) : selected ? (
            <ReservationDetail
              key={selected.id}
              reservation={selected}
              abilities={abilities}
              nowMs={nowMs}
              captainName={
                captains.data?.find((captain) => captain.id === selected.captainUserId)?.name ??
                null
              }
              onClose={() => setPanel({ kind: 'detail', id: null })}
              onAssign={() => assign(selected)}
              onMove={() => move(selected)}
              onEdit={() => {
                showSidePane(SidePaneType.ReservationEdit, { reservation: selected });
              }}
              onNoShow={() =>
                showNoShow({
                  id: selected.id,
                  guestName: selected.guest.guestName,
                  partySize: selected.partySize,
                  reservationAt: selected.reservationAt,
                  tableNumber: reservationTablesLabel(selected),
                })
              }
              onCancel={() => showCancel(selected)}
              onRebook={() =>
                openNew({
                  guestName: selected.guest.guestName,
                  phoneNumber: selected.guest.phoneNumber,
                  partySize: selected.partySize,
                })
              }
            />
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 px-8 py-12 text-center text-sm text-muted-foreground">
              <ClipboardList className="size-9 text-muted-foreground/60" aria-hidden />
              <span className="font-semibold text-foreground">No reservation selected</span>
              <span>Pick a guest from the list to see details and actions.</span>
            </div>
          )}
        </aside>
      </div>
    </main>
  );
}

type ReservationRowProps = {
  reservation: Reservation;
  abilities: ReservationAbilities;
  nowMs: number;
  selected: boolean;
  onSelect: () => void;
  onAssign: () => void;
};

const timeFormatter = new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit' });

function ReservationRow({
  reservation,
  abilities,
  nowMs,
  selected,
  onSelect,
  onAssign,
}: ReservationRowProps): ReactElement {
  const name = reservation.guest.guestName;
  const badge = statusBadge(reservation, nowMs);
  const tables = reservationTablesLabel(reservation);
  const action = primaryAction(reservation, abilities, nowMs);
  const actionClass = cn(
    buttonVariants({
      variant: action?.kind === 'seat' && action.urgent ? 'default' : 'secondary',
      size: 'sm',
    }),
    'w-full',
  );

  return (
    <div
      className={cn(
        'grid grid-cols-[64px_minmax(0,1fr)_auto_32px] items-center gap-3 rounded-md px-3 py-2 md:grid-cols-[72px_minmax(0,1fr)_52px_96px_96px_112px_32px]',
        selected ? 'bg-accent ring-2 ring-inset ring-primary' : 'bg-card hover:bg-muted',
      )}
    >
      <span className="text-sm font-semibold uppercase tabular-nums">
        {timeFormatter.format(new Date(reservation.reservationAt))}
      </span>
      <button
        type="button"
        onClick={onSelect}
        aria-label={`Open details for ${name}`}
        className="flex min-w-0 flex-col text-left"
      >
        <span className="truncate text-sm font-semibold">{name}</span>
        <span className="truncate text-xs text-muted-foreground">
          {reservation.guest.phoneNumber}
          <span className="md:hidden">
            {' '}
            · {reservation.partySize} · {tables ?? 'Unassigned'} · {badge.label}
          </span>
        </span>
      </button>
      <span className="hidden items-center gap-1.5 text-sm text-muted-foreground md:inline-flex">
        <Users className="size-4" aria-hidden />
        <span className="sr-only">Party of</span>
        {reservation.partySize}
      </span>
      <span
        className={cn(
          'hidden truncate text-sm md:block',
          tables ? 'font-medium' : 'italic text-muted-foreground',
        )}
      >
        {tables ?? 'Unassigned'}
      </span>
      <span className="hidden md:block">
        <span
          className={cn(
            'inline-block whitespace-nowrap rounded-md px-2 py-0.5 text-xs font-medium',
            badge.className,
          )}
        >
          {badge.label}
        </span>
      </span>
      {action?.kind === 'assign' ? (
        <button type="button" className={actionClass} onClick={onAssign}>
          {action.label}
        </button>
      ) : action ? (
        <Link href={action.href} className={actionClass}>
          {action.label}
        </Link>
      ) : (
        <span />
      )}
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        aria-label={`More actions for ${name}`}
        onClick={onSelect}
      >
        <MoreHorizontal aria-hidden />
      </Button>
    </div>
  );
}
