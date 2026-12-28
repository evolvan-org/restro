'use client';

import { cn } from 'cn';
import { BellRing, Calendar, CircleCheck, Clock, Sparkles } from 'lucide-react';
import Link from 'next/link';
import { type ReactElement, useState } from 'react';

import { Button, buttonVariants } from '@/components/ui/button';
import { tableOrderHref } from '@/lib/table-order';
import { useTransitionTableStatus } from '@/services/api/requests/tables';

import { StateShell } from '../FloorBoard/FloorBoardStates';
import { FilterChip } from '../FloorBoard/StatusFilterChips';
import { CAPTAIN_EVENT_FILTERS, type CaptainEvent, type CaptainEventKind } from './mappers';

const KIND_STYLE: Record<CaptainEventKind, { icon: typeof Clock; tile: string }> = {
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
  'ready-to-serve': {
    icon: BellRing,
    tile: 'bg-green-100 text-green-700 dark:bg-green-950/50 dark:text-green-300',
  },
};

export type AttentionPermissions = {
  canViewOrder: boolean;
  /** order:write: the order link opens the order for the booking at once (REST-160). */
  canStartOrder: boolean;
  canTransitionStatus: boolean;
  canReadReservations: boolean;
};

const ACTION_CLASS = cn(buttonVariants({ size: 'default' }), 'h-11 w-full');

function EventAction({
  event,
  permissions,
}: {
  event: CaptainEvent;
  permissions: AttentionPermissions;
}): ReactElement | null {
  const { mutate: transitionTableStatus, isPending } = useTransitionTableStatus();
  const { table } = event;
  const reservationId = table.activeReservation?.id;
  const starts = !table.openOrderId && Boolean(reservationId) && permissions.canStartOrder;
  const orderHref = table.openOrderId
    ? tableOrderHref(table.id)
    : tableOrderHref(table.id, { reservationId, start: starts });

  switch (event.kind) {
    case 'cleaning-overdue':
      if (!permissions.canTransitionStatus || !table.canUpdateStatus) return null;
      return (
        <Button
          className="h-11 w-full"
          disabled={isPending}
          onClick={() =>
            transitionTableStatus({ id: table.id, input: { statusCode: 'AVAILABLE' } })
          }
        >
          Mark available
        </Button>
      );
    case 'arriving-late':
    case 'arriving-soon':
      if (!permissions.canReadReservations) return null;
      return (
        <Link href="/reservations" className={ACTION_CLASS}>
          View reservation
        </Link>
      );
    case 'long-seated':
    case 'ready-to-serve':
      if (!permissions.canViewOrder || (!table.openOrderId && !reservationId)) return null;
      return (
        <Link href={orderHref} className={ACTION_CLASS}>
          {starts ? 'Start order' : 'View order'}
        </Link>
      );
  }
}

/**
 * Attention events for the captain's own tables, most urgent first, each with the action it calls
 * for. Chips filter by reason; only reasons with events get a chip.
 */
export default function CaptainAttention({
  events,
  permissions,
}: {
  events: readonly CaptainEvent[];
  permissions: AttentionPermissions;
}): ReactElement {
  const [chosenKind, setKind] = useState<CaptainEventKind | ''>('');
  const filters = CAPTAIN_EVENT_FILTERS.map((filter) => ({
    ...filter,
    count: events.filter((event) => event.kind === filter.value).length,
  })).filter((filter) => filter.count > 0);
  // Falls back to all once the chosen reason has no events left.
  const kind = filters.some((filter) => filter.value === chosenKind) ? chosenKind : '';
  const visible = kind ? events.filter((event) => event.kind === kind) : events;

  if (events.length === 0) {
    return (
      <StateShell
        icon={<CircleCheck className="size-6" aria-hidden />}
        title="All tables are on track"
        description="Long-seated tables, overdue cleaning, arriving guests and food ready to serve show up here."
      />
    );
  }

  return (
    <div className="space-y-4">
      <div
        role="group"
        aria-label="Filter events"
        className="flex flex-nowrap items-center gap-2 overflow-x-auto"
      >
        <FilterChip
          active={kind === ''}
          label="All"
          count={events.length}
          onClick={() => setKind('')}
        />
        {filters.map((filter) => (
          <FilterChip
            key={filter.value}
            active={kind === filter.value}
            label={filter.label}
            count={filter.count}
            onClick={() => setKind(filter.value)}
          />
        ))}
      </div>
      <ul className="grid gap-3 md:grid-cols-2 md:gap-3.5 xl:grid-cols-3">
        {visible.map((event) => {
          const style = KIND_STYLE[event.kind];
          const Icon = style.icon;
          return (
            <li
              key={event.key}
              className="flex flex-col gap-3 rounded-xl border bg-card p-3.5 md:gap-3.5 md:p-4"
            >
              <div className="flex items-start gap-3">
                <span
                  className={cn(
                    'grid size-10 shrink-0 place-items-center rounded-[10px]',
                    style.tile,
                  )}
                >
                  <Icon className="size-5" aria-hidden />
                </span>
                <div className="min-w-0">
                  <p className="text-[15px] font-bold">{event.title}</p>
                  <p className="mt-0.5 text-[13px] text-muted-foreground">{event.detail}</p>
                </div>
              </div>
              <EventAction event={event} permissions={permissions} />
            </li>
          );
        })}
      </ul>
    </div>
  );
}
