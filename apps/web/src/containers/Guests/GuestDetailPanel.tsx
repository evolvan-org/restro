'use client';

import type { GuestDetail, GuestStatisticsView } from '@rms/api-contract';
import type { UseQueryResult } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { ReactElement, ReactNode } from 'react';

import { Button } from '@/components/ui/button';
import { getApiErrorMessage } from '@/lib/api-error';
import { formatAmount } from '@/lib/format';

import { agoText, formatCount, formatLongDate, VIEW_LABELS } from './guest-view';

function Tile({
  label,
  value,
  caption,
}: {
  label: string;
  value: string;
  caption: ReactNode;
}): ReactElement {
  return (
    <div className="rounded-lg border bg-primary/5 p-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-0.5 text-lg font-bold tabular-nums">{value}</p>
      <p className="text-xs text-muted-foreground">{caption}</p>
    </div>
  );
}

type GuestDetailPanelProps = {
  view: GuestStatisticsView;
  /** Position of the guest in the current list page, for the header and the prev / next buttons. */
  rank: number;
  position: number;
  count: number;
  onStep: (offset: -1 | 1) => void;
  query: UseQueryResult<GuestDetail>;
};

export default function GuestDetailPanel({
  view,
  rank,
  position,
  count,
  onStep,
  query,
}: GuestDetailPanelProps): ReactElement {
  const guest = query.data;
  const maxDish = Math.max(1, ...(guest?.favouriteDishes.map((dish) => dish.quantity) ?? [0]));

  return (
    <section
      aria-label="Guest details"
      aria-busy={query.isFetching}
      className="min-w-0 overflow-hidden rounded-xl border bg-card text-card-foreground"
    >
      <header className="flex items-start justify-between gap-3 border-b p-5">
        <div className="min-w-0">
          <p className="text-xs font-medium text-muted-foreground">
            #{rank} in {VIEW_LABELS[view]} · {position} of {count}
          </p>
          <h2 className="mt-1 truncate text-2xl font-semibold tracking-tight">
            {guest?.guestName ?? '\u00a0'}
          </h2>
          <p className="text-sm text-muted-foreground">
            {guest ? `${guest.phoneNumber} · lifetime figures` : '\u00a0'}
          </p>
        </div>
        <span className="flex shrink-0 gap-1.5">
          <Button
            variant="outline"
            size="icon"
            aria-label="Previous guest"
            disabled={position <= 1}
            onClick={() => onStep(-1)}
          >
            <ChevronLeft aria-hidden />
          </Button>
          <Button
            variant="outline"
            size="icon"
            aria-label="Next guest"
            disabled={position >= count}
            onClick={() => onStep(1)}
          >
            <ChevronRight aria-hidden />
          </Button>
        </span>
      </header>

      {query.isPending && (
        <p role="status" className="p-6 text-sm text-muted-foreground">
          Loading guest…
        </p>
      )}
      {query.isError && (
        <div role="alert" className="flex flex-wrap items-center gap-3 p-6 text-sm">
          <span>{getApiErrorMessage(query.error, 'Unable to load this guest.')}</span>
          <Button
            variant="outline"
            disabled={query.isFetching}
            onClick={() => void query.refetch()}
          >
            Retry
          </Button>
        </div>
      )}

      {guest && (
        <div className="flex flex-col gap-6 p-5">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Tile
              label="Lifetime spend"
              value={formatAmount(guest.spend, guest.currency)}
              caption="Incl. GST, excl. tips"
            />
            <Tile label="Visits" value={String(guest.visits)} caption="Including joined tables" />
            <Tile
              label="Average bill"
              value={guest.averageBill ? formatAmount(guest.averageBill, guest.currency) : '—'}
              caption="Per visit with a bill"
            />
            <Tile
              label="Average rating"
              value={guest.feedback.average === null ? '—' : `${guest.feedback.average} / 5`}
              caption={
                guest.feedback.count > 0
                  ? `From ${formatCount(guest.feedback.count, 'review')}`
                  : 'No reviews yet'
              }
            />
            <Tile
              label="First visit"
              value={guest.firstVisitAt ? formatLongDate(guest.firstVisitAt, guest.timezone) : '—'}
              caption={guest.firstVisitAt ? '\u00a0' : 'No paid visits yet'}
            />
            <Tile
              label="Last visit"
              value={guest.lastVisitAt ? formatLongDate(guest.lastVisitAt, guest.timezone) : '—'}
              caption={guest.lastVisitAt ? agoText(guest.lastVisitAt, guest.timezone) : '\u00a0'}
            />
            <Tile
              label="No-shows"
              value={String(guest.noShows)}
              caption="Booked and didn't arrive"
            />
            <Tile
              label="Cancellations"
              value={String(guest.cancellations)}
              caption="By the guest or staff"
            />
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            <section aria-labelledby="guest-dishes">
              <h3 id="guest-dishes" className="font-semibold">
                Top dishes
              </h3>
              <p className="text-xs text-muted-foreground">
                What their whole table ordered, across all visits.
              </p>
              {guest.favouriteDishes.length === 0 ? (
                <p className="mt-3 text-sm text-muted-foreground">No dishes yet.</p>
              ) : (
                <ul className="mt-3 flex flex-col gap-3">
                  {guest.favouriteDishes.map((dish) => (
                    <li key={dish.menuItemId}>
                      <p className="flex items-baseline justify-between gap-3 text-sm">
                        <span className="min-w-0 truncate">{dish.name}</span>
                        <span className="shrink-0 tabular-nums text-muted-foreground">
                          {formatCount(dish.quantity, 'order')}
                        </span>
                      </p>
                      <span
                        aria-hidden
                        className="mt-1 block h-1.5 overflow-hidden rounded-full bg-muted"
                      >
                        <span
                          className="block h-full rounded-full bg-primary"
                          style={{ width: `${Math.round((dish.quantity / maxDish) * 100)}%` }}
                        />
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section aria-labelledby="guest-visits">
              <h3 id="guest-visits" className="font-semibold">
                Last 10 visits
              </h3>
              {guest.recentVisits.length === 0 ? (
                <p className="mt-3 text-sm text-muted-foreground">No paid visits yet.</p>
              ) : (
                <table className="mt-3 w-full text-sm">
                  <thead>
                    <tr className="border-b text-left text-xs text-muted-foreground">
                      <th scope="col" className="py-2 font-medium">
                        Date
                      </th>
                      <th scope="col" className="py-2 font-medium">
                        Table
                      </th>
                      <th scope="col" className="py-2 text-right font-medium">
                        Amount
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {guest.recentVisits.map((visit) => (
                      <tr key={visit.visitId} className="border-b last:border-b-0">
                        <td className="py-2.5">
                          {formatLongDate(visit.paidAt, guest.timezone)}
                          {!visit.isMainGuest && (
                            <span className="mt-0.5 block w-fit rounded bg-sky-100 px-1.5 text-[11px] font-semibold text-sky-800">
                              Joined table
                            </span>
                          )}
                        </td>
                        <td className="py-2.5">{visit.tableNumber ?? '—'}</td>
                        <td className="py-2.5 text-right font-semibold tabular-nums">
                          {formatAmount(visit.amount, guest.currency)}
                          {!visit.isMainGuest && (
                            <span className="block text-xs font-normal text-muted-foreground">
                              Table bill
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              <p className="mt-3 text-xs text-muted-foreground">
                At a shared table the whole bill is credited to one main guest.
              </p>
            </section>
          </div>
        </div>
      )}
    </section>
  );
}
