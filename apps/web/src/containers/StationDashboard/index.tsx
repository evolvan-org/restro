'use client';

import { formatTableLabel } from '@rms/shared';
import { cn } from 'cn';
import { ExternalLink } from 'lucide-react';
import type { ReactElement } from 'react';

import { AppHeaderSlot } from '@/components/AppHeader';
import {
  type ActiveKotStatus,
  BAR_STATION,
  KITCHEN_STATION,
  LANES,
  type StationConfig,
} from '@/components/StationDisplay/config';
import {
  formatElapsed,
  sortOldestFirst,
  urgencyOf,
  workingSince,
} from '@/components/StationDisplay/mapper';
import type { ActiveTicket } from '@/components/StationDisplay/TicketCard';
import { buttonVariants } from '@/components/ui/button';
import useNow from '@/hooks/useNow';
import { useKotQueue } from '@/services/api/requests/kots';

const OLDEST_SHOWN = 4;

const STATIONS: readonly { station: StationConfig; href: string }[] = [
  { station: KITCHEN_STATION, href: '/kitchen' },
  { station: BAR_STATION, href: '/bar' },
];

const STATUS_TONE: Record<ActiveKotStatus, string> = {
  PENDING: 'bg-violet-100 text-violet-800 dark:bg-violet-950/50 dark:text-violet-300',
  PREPARING: 'bg-secondary text-secondary-foreground',
  READY: 'bg-green-100 text-green-700 dark:bg-green-950/50 dark:text-green-300',
};

function Stat({
  label,
  value,
  late,
}: {
  label: string;
  value: number | string;
  late?: boolean;
}): ReactElement {
  return (
    <div
      className={cn(
        'rounded-xl border bg-card px-3.5 py-3',
        late && 'border-red-300 bg-red-50 dark:border-red-900 dark:bg-red-950/40',
      )}
    >
      <p
        className={cn(
          'text-[28px] leading-tight font-bold tabular-nums',
          late && 'text-red-700 dark:text-red-300',
        )}
      >
        {value}
      </p>
      <p className="text-[13px] font-medium text-muted-foreground">{label}</p>
    </div>
  );
}

/** One station's live summary: a launcher for its display, ticket counts and the oldest tickets. */
function StationSummary({ station, href }: { station: StationConfig; href: string }): ReactElement {
  const queue = useKotQueue(station.destination, true);
  const now = useNow();
  const tickets = sortOldestFirst(
    (queue.data ?? []).filter(
      (ticket) => ticket.destination === station.destination && ticket.status !== 'COMPLETED',
    ),
  ) as ActiveTicket[];
  const loaded = queue.data !== undefined;
  const count = (status: ActiveKotStatus): number | string =>
    loaded ? tickets.filter((ticket) => ticket.status === status).length : '–';
  const lateCount = tickets.filter((ticket) => urgencyOf(ticket, station, now) === 'late').length;
  const Icon = station.icon;

  return (
    <section aria-label={`${station.name} station`} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-4 rounded-2xl border bg-muted/40 px-5 py-4">
        <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground">
          <Icon className="size-5" aria-hidden />
        </span>
        <div className="min-w-0 flex-[1_1_220px]">
          <h2 className="text-base font-semibold">{station.name} display</h2>
          <p className="text-[13px] text-muted-foreground">
            Full-screen ticket board. Opens in a new tab.
          </p>
        </div>
        <a
          href={href}
          target="_blank"
          rel="noopener"
          className={buttonVariants({ className: 'h-10 gap-1.5' })}
        >
          Open display
          <ExternalLink className="size-4" aria-hidden />
        </a>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {(Object.keys(LANES) as ActiveKotStatus[]).map((status) => (
          <Stat key={status} label={LANES[status].label} value={count(status)} />
        ))}
        <Stat label="Late" value={loaded ? lateCount : '–'} late={lateCount > 0} />
      </div>

      <div className="overflow-hidden rounded-xl border">
        <h3 className="border-b bg-muted/40 px-3.5 py-3 text-sm font-semibold">Oldest waiting</h3>
        {queue.isError ? (
          <p className="px-3.5 py-6 text-center text-sm text-muted-foreground">
            Couldn&apos;t load tickets. Retrying…
          </p>
        ) : loaded && tickets.length === 0 ? (
          <p className="px-3.5 py-6 text-center text-sm text-muted-foreground">
            {station.emptyText}
          </p>
        ) : (
          <ul>
            {tickets.slice(0, OLDEST_SHOWN).map((ticket) => {
              const since = workingSince(ticket);
              return (
                <li
                  key={ticket.id}
                  className="flex flex-wrap items-center gap-3 border-b px-3.5 py-2.5 text-sm last:border-b-0"
                >
                  <span className="w-24 font-semibold">{ticket.kotNumber}</span>
                  <b>
                    {formatTableLabel(ticket.table.tableNumber, ticket.table.mergedTableNumbers)}
                  </b>
                  <span className="rounded-md bg-muted px-2 py-0.5 text-xs font-semibold text-muted-foreground">
                    {ticket.table.section.name}
                  </span>
                  <span
                    className={cn(
                      'rounded-full px-2.5 py-0.5 text-xs font-semibold',
                      STATUS_TONE[ticket.status],
                    )}
                  >
                    {LANES[ticket.status].label}
                  </span>
                  <span
                    className={cn(
                      'ml-auto font-bold tabular-nums',
                      urgencyOf(ticket, station, now) === 'late' &&
                        'text-red-700 dark:text-red-300',
                    )}
                  >
                    {since && formatElapsed(since, now)}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}

/**
 * Dashboard for station staff (ticket access, no floor board): a summary of each station with a
 * launcher for its full-screen display, in place of the floor board they can't see.
 */
export default function StationDashboard(): ReactElement {
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-8 px-4 pt-7 pb-10 sm:px-6">
      <AppHeaderSlot>
        <h1 className="truncate text-[15px] font-semibold">Kitchen and bar</h1>
      </AppHeaderSlot>
      {STATIONS.map(({ station, href }) => (
        <StationSummary key={station.destination} station={station} href={href} />
      ))}
    </div>
  );
}
