'use client';

import type { GuestStatisticsResponse, GuestStatisticsView } from '@rms/api-contract';
import type { UseQueryResult } from '@tanstack/react-query';
import { cn } from 'cn';
import { AlertTriangle, ChevronLeft, ChevronRight, Search } from 'lucide-react';
import { type KeyboardEvent, type ReactElement, useId } from 'react';

import { Button } from '@/components/ui/button';
import {
  SegmentedControl,
  segmentedPanelId,
  segmentedTabId,
} from '@/components/ui/segmented-control';

import { GUEST_VIEWS, rowDetail, rowMetric, VIEW_HELP } from './guest-view';

type GuestListProps = {
  view: GuestStatisticsView;
  onView: (view: GuestStatisticsView) => void;
  search: string;
  onSearch: (search: string) => void;
  onPage: (page: number) => void;
  query: UseQueryResult<GuestStatisticsResponse>;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onShowAllTime: () => void;
  canWidenRange: boolean;
};

function Message({
  title,
  body,
  action,
  onAction,
}: {
  title: string;
  body: string;
  action: string;
  onAction: () => void;
}): ReactElement {
  return (
    <div className="flex flex-col items-center gap-2 px-6 py-10 text-center">
      <p className="text-[15px] font-semibold">{title}</p>
      <p className="max-w-64 text-sm text-muted-foreground">{body}</p>
      <Button variant="outline" className="mt-2" onClick={onAction}>
        {action}
      </Button>
    </div>
  );
}

export default function GuestList({
  view,
  onView,
  search,
  onSearch,
  onPage,
  query,
  selectedId,
  onSelect,
  onShowAllTime,
  canWidenRange,
}: GuestListProps): ReactElement {
  const idBase = useId();
  const data = query.isError ? undefined : query.data;
  const rows = data?.data ?? [];
  const meta = data?.meta;
  const first = meta && meta.total > 0 ? (meta.page - 1) * meta.pageSize + 1 : 0;
  const last = first > 0 ? first + rows.length - 1 : 0;
  const searching = search.trim().length > 0;

  function onKeyDown(event: KeyboardEvent<HTMLUListElement>): void {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const index = rows.findIndex((row) => row.id === selectedId);
    const next = rows[index + (event.key === 'ArrowDown' ? 1 : -1)];
    if (!next) return;
    event.preventDefault();
    onSelect(next.id);
    event.currentTarget
      .querySelector<HTMLElement>(`[data-guest-id="${next.id}"]`)
      ?.focus({ preventScroll: false });
  }

  return (
    <section
      aria-label="Guest list"
      className="min-w-0 overflow-hidden rounded-xl border bg-card text-card-foreground"
    >
      <div className="flex flex-col gap-3 border-b p-3">
        <SegmentedControl
          aria-label="Guest ranking"
          idBase={idBase}
          options={GUEST_VIEWS}
          value={view}
          onChange={onView}
          className="grid grid-cols-2"
        />
        <label className="flex h-11 items-center gap-2 rounded-md border border-input bg-card px-3 lg:h-10 focus-within:ring-3 focus-within:ring-ring/50">
          <Search aria-hidden className="size-4 text-muted-foreground" />
          <span className="sr-only">Search guests</span>
          <input
            type="search"
            value={search}
            maxLength={80}
            placeholder="Search name or phone"
            onChange={(event) => onSearch(event.target.value)}
            className="min-w-0 flex-1 bg-transparent text-base outline-none lg:text-sm placeholder:text-muted-foreground"
          />
        </label>
        <p className="text-xs text-muted-foreground">{VIEW_HELP[view]}</p>
      </div>

      <div
        role="tabpanel"
        id={segmentedPanelId(idBase, view)}
        aria-labelledby={segmentedTabId(idBase, view)}
      >
        {query.isPending && (
          <ul aria-label="Loading guests" className="flex flex-col" role="status">
            {Array.from({ length: 6 }, (_, index) => (
              <li
                key={index}
                className="flex items-center justify-between gap-3 border-b px-4 py-3.5"
              >
                <span className="flex flex-col gap-2">
                  <span className="h-3.5 w-32 animate-pulse rounded bg-muted" />
                  <span className="h-3 w-24 animate-pulse rounded bg-muted" />
                </span>
                <span className="h-4 w-16 animate-pulse rounded bg-muted" />
              </li>
            ))}
          </ul>
        )}
        {query.isError && (
          <div role="alert" className="flex flex-col items-center gap-2 px-6 py-10 text-center">
            <AlertTriangle aria-hidden className="size-6 text-primary" />
            <p className="text-[15px] font-semibold">We couldn&apos;t load your guests</p>
            <p className="max-w-64 text-sm text-muted-foreground">
              Something went wrong on our side. Try again in a moment.
            </p>
            <Button
              className="mt-2"
              disabled={query.isFetching}
              onClick={() => void query.refetch()}
            >
              Retry
            </Button>
          </div>
        )}
        {data && rows.length === 0 && searching && (
          <Message
            title={`No guests match “${search.trim()}”`}
            body="Check the spelling, or search by the last digits of their phone number."
            action="Clear search"
            onAction={() => onSearch('')}
          />
        )}
        {data && rows.length === 0 && !searching && view !== 'LAPSED' && canWidenRange && (
          <Message
            title={
              view === 'NO_SHOWS'
                ? 'No no-shows in these dates'
                : 'No guests visited in these dates'
            }
            body="Try a wider date range."
            action="Show all time"
            onAction={onShowAllTime}
          />
        )}
        {data && rows.length === 0 && !searching && (view === 'LAPSED' || !canWidenRange) && (
          <p className="px-6 py-10 text-center text-sm text-muted-foreground">
            {view === 'LAPSED' ? 'No lapsed regulars right now.' : 'No guests to show yet.'}
          </p>
        )}
        {data && rows.length > 0 && (
          <>
            <ul
              aria-label="Guests"
              className={cn('flex flex-col', query.isPlaceholderData && 'opacity-60')}
              onKeyDown={onKeyDown}
            >
              {rows.map((row, index) => {
                const selected = row.id === selectedId;
                const metric = rowMetric(view, row, data.currency);
                const detail = rowDetail(view, row, data.timezone, data.currency);
                return (
                  <li key={row.id} className="border-b last:border-b-0">
                    <button
                      type="button"
                      data-guest-id={row.id}
                      aria-current={selected ? 'true' : undefined}
                      onClick={() => onSelect(row.id)}
                      className={cn(
                        'flex w-full min-w-0 items-center gap-3 px-4 py-3 text-left outline-none transition-colors hover:bg-muted/60 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset',
                        selected && 'bg-primary/10 shadow-[inset_3px_0_0_var(--ember)]',
                      )}
                    >
                      <span className="w-4 shrink-0 text-xs tabular-nums text-muted-foreground">
                        {first + index}
                      </span>
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="truncate text-[15px] font-semibold">{row.guestName}</span>
                        <span
                          className={cn(
                            'truncate text-xs',
                            detail.emphasis
                              ? 'font-semibold text-primary'
                              : 'text-muted-foreground',
                          )}
                        >
                          {detail.text}
                        </span>
                      </span>
                      <span className="flex shrink-0 flex-col items-end">
                        <span className="font-semibold tabular-nums">{metric.value}</span>
                        <span className="text-xs text-muted-foreground">{metric.caption}</span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
            {meta && (
              <div className="flex items-center justify-between gap-3 border-t px-4 py-3 text-xs text-muted-foreground">
                <span aria-live="polite">
                  {first}–{last} of {meta.total} · page {meta.page} of {meta.totalPages}
                </span>
                <span className="flex gap-1.5">
                  <Button
                    variant="outline"
                    size="icon"
                    aria-label="Previous page"
                    disabled={meta.page <= 1}
                    onClick={() => onPage(meta.page - 1)}
                  >
                    <ChevronLeft aria-hidden />
                  </Button>
                  <Button
                    variant="outline"
                    size="icon"
                    aria-label="Next page"
                    disabled={meta.page >= meta.totalPages}
                    onClick={() => onPage(meta.page + 1)}
                  >
                    <ChevronRight aria-hidden />
                  </Button>
                </span>
              </div>
            )}
            <p className="hidden border-t px-4 py-3 text-xs text-muted-foreground lg:block">
              Tip: use the up and down arrow keys to move through guests.
            </p>
          </>
        )}
      </div>
    </section>
  );
}
