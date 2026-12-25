'use client';

import { qrFeedbackListResponseSchema } from '@rms/api-contract';
import { Permission } from '@rms/permissions';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { MapPin, SlidersHorizontal, Star } from 'lucide-react';
import Link from 'next/link';
import { type ReactElement, useState } from 'react';

import HubTabs from '@/components/HubTabs';
import { Button } from '@/components/ui/button';
import { TomSelect } from '@/components/ui/tom-select';
import usePermissionGuard from '@/hooks/auth/usePermissionGuard';
import { api } from '@/lib/api';

import FeedbackBuilder from './FeedbackBuilder';

const permissions = [Permission.QR_SETTINGS_WRITE, Permission.RESTAURANT_WRITE];
const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const field = 'h-9 rounded-md border bg-background px-3 text-sm';
const stars = [5, 4, 3, 2, 1];
const filtersInitial = {
  rating: '',
  captainUserId: '',
  sectionId: '',
  tableId: '',
  from: '',
  to: '',
};

export default function GuestFeedbackPage(): ReactElement | null {
  const allowed = usePermissionGuard(permissions);
  const [builder, setBuilder] = useState(false);
  const [page, setPage] = useState(1);
  const [filters, setFilters] = useState(filtersInitial);
  const feedback = useQuery({
    queryKey: ['qr-feedback', page, filters],
    queryFn: async ({ signal }) =>
      qrFeedbackListResponseSchema.parse(
        (
          await api.get('/qr-orders/feedback', {
            params: {
              page,
              rating: filters.rating || undefined,
              captainUserId: filters.captainUserId || undefined,
              sectionId: filters.sectionId || undefined,
              tableId: filters.tableId || undefined,
              from: filters.from ? new Date(filters.from + 'T00:00:00').toISOString() : undefined,
              to: filters.to ? new Date(filters.to + 'T23:59:59.999').toISOString() : undefined,
            },
            signal,
            errorDisplay: 'inline',
          })
        ).data,
      ),
    enabled: allowed && !builder && (!filters.from || !filters.to || filters.from <= filters.to),
    placeholderData: keepPreviousData,
  });

  function filter(key: keyof typeof filters, value: string): void {
    setPage(1);
    setFilters((old) => ({
      ...old,
      [key]: value,
      ...(key === 'sectionId' ? { tableId: '' } : {}),
    }));
  }

  if (!allowed) return null;
  if (builder) return <FeedbackBuilder onBack={() => setBuilder(false)} />;
  const response = feedback.data;
  const sections = Array.from(
    new Map(response?.options.tables.map(({ section }) => [section.id, section])).values(),
  );
  const summary = response?.summary;
  const total = response?.meta.total ?? 0;
  return (
    <section className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-8 sm:px-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-sm font-medium text-muted-foreground">Guest experience</p>
          <h1 className="mt-1 text-3xl font-semibold tracking-tight">Guest feedback</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            See how guests rate their visits and the team that serves them.
          </p>
        </div>
        <Button variant="outline" onClick={() => setBuilder(true)} data-tour="feedback-customize">
          <SlidersHorizontal aria-hidden /> Customize form
        </Button>
      </header>
      {/* REST-176: move into the sticky page toolbar once it lands. */}
      <HubTabs hub="guests" />
      {feedback.isError && (
        <p role="alert" className="text-sm text-destructive">
          Unable to load feedback.{' '}
          <button className="underline" onClick={() => void feedback.refetch()}>
            Retry
          </button>
        </p>
      )}
      {summary && (
        <>
          <section className="grid gap-3 md:grid-cols-[1fr_1.45fr_1.05fr]">
            <div className="space-y-1 rounded-xl border bg-card p-4">
              <h2 className="text-sm font-medium">Overall experience</h2>
              <p className="text-2xl font-bold tabular-nums">
                {summary.average?.toFixed(1) ?? '—'}
              </p>
              <Stars value={Math.round(summary.average ?? 0)} />
              <p className="text-xs text-muted-foreground">{total} responses</p>
            </div>
            <div className="space-y-1 rounded-xl border bg-card p-4">
              <h2 className="mb-2 text-sm font-medium">Rating distribution</h2>
              {summary.distribution.map(({ rating, count }) => (
                <div
                  key={rating}
                  className="grid grid-cols-[24px_1fr_3ch] items-center gap-2 text-xs"
                >
                  <span>{rating} ★</span>
                  <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                    <div
                      className="h-full bg-amber-400"
                      style={{ width: `${total ? (count / total) * 100 : 0}%` }}
                    />
                  </div>
                  <span className="text-right tabular-nums">{count}</span>
                </div>
              ))}
            </div>
            <div className="space-y-2 rounded-xl border bg-card p-4">
              <h2 className="text-sm font-medium">Category averages</h2>
              {summary.criteria.length ? (
                summary.criteria.map(({ id, label, average }) => (
                  <div className="flex justify-between gap-2 border-b pb-1 text-sm" key={id}>
                    <span>{label}</span>
                    <span className="tabular-nums">
                      <span className="text-amber-500">★</span> {average.toFixed(1)}
                    </span>
                  </div>
                ))
              ) : (
                <p className="text-xs text-muted-foreground">No category ratings yet.</p>
              )}
            </div>
          </section>
          <section className="space-y-2">
            <h2 className="font-semibold">Captain ratings</h2>
            <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
              {summary.captains.map(({ id, label, average, count }, index) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={filters.captainUserId === id}
                  className="flex items-center gap-2 rounded-xl border bg-card p-3 text-left hover:bg-muted aria-pressed:ring-2 aria-pressed:ring-ring"
                  onClick={() => filter('captainUserId', filters.captainUserId === id ? '' : id)}
                >
                  <span
                    className={`grid size-8 shrink-0 place-items-center rounded-full text-xs font-semibold text-white ${['bg-red-700', 'bg-blue-700', 'bg-teal-700', 'bg-violet-700'][index % 4]}`}
                  >
                    {label
                      .split(' ')
                      .slice(0, 2)
                      .map((word) => word[0])
                      .join('')}
                  </span>
                  <span className="min-w-0 flex-1">
                    <strong className="block truncate text-sm">{label}</strong>
                    <small className="text-muted-foreground">
                      {count} {count === 1 ? 'review' : 'reviews'}
                    </small>
                  </span>
                  <span className="text-sm font-medium">
                    <span className="text-amber-500">★</span> {average.toFixed(1)}
                  </span>
                </button>
              ))}
              {!summary.captains.length && (
                <p className="text-sm text-muted-foreground">
                  No captain ratings match these filters.
                </p>
              )}
            </div>
          </section>
        </>
      )}
      <section className="space-y-3">
        <h2 className="font-semibold">Feedback</h2>
        <div className="flex flex-wrap items-end gap-2">
          <TomSelect
            aria-label="Rating"
            value={filters.rating}
            onChange={(event) => filter('rating', event.target.value)}
          >
            <option value="">All ratings</option>
            {stars.map((score) => (
              <option key={score} value={score}>
                {score} ★
              </option>
            ))}
          </TomSelect>
          <TomSelect
            aria-label="Captain"
            value={filters.captainUserId}
            onChange={(event) => filter('captainUserId', event.target.value)}
          >
            <option value="">All captains</option>
            {response?.options.captains.map(({ id, name }) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </TomSelect>
          <TomSelect
            aria-label="Section"
            value={filters.sectionId}
            onChange={(event) => filter('sectionId', event.target.value)}
          >
            <option value="">All sections</option>
            {sections.map(({ id, name }) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </TomSelect>
          <TomSelect
            aria-label="Table"
            value={filters.tableId}
            onChange={(event) => filter('tableId', event.target.value)}
          >
            <option value="">All tables</option>
            {response?.options.tables
              .filter(({ section }) => !filters.sectionId || section.id === filters.sectionId)
              .map(({ id, number, section }) => (
                <option key={id} value={id}>
                  {section.name} · {number}
                </option>
              ))}
          </TomSelect>
          <label className="grid gap-1 text-xs text-muted-foreground">
            From
            <input
              className={field}
              type="date"
              value={filters.from}
              max={filters.to || undefined}
              onChange={(event) => filter('from', event.target.value)}
            />
          </label>
          <label className="grid gap-1 text-xs text-muted-foreground">
            To
            <input
              className={field}
              type="date"
              value={filters.to}
              min={filters.from || undefined}
              onChange={(event) => filter('to', event.target.value)}
            />
          </label>
          <Button
            variant="ghost"
            onClick={() => {
              setFilters(filtersInitial);
              setPage(1);
            }}
          >
            Clear filters
          </Button>
        </div>
        {filters.from && filters.to && filters.from > filters.to && (
          <p role="alert" className="text-sm text-destructive">
            Choose an end date on or after the start date.
          </p>
        )}
        {!response && feedback.isFetching && <p role="status">Loading feedback…</p>}
        {response && (
          <ul className="divide-y rounded-xl border bg-card">
            {!response.data.length && (
              <li className="p-5 text-sm text-muted-foreground">
                No feedback matches these filters.
              </li>
            )}
            {response.data.map((entry) => (
              <li key={entry.id} className="grid gap-2 p-4 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <Stars value={entry.rating} />
                  <span className="inline-flex items-center gap-1 rounded bg-muted px-2 py-0.5 text-xs">
                    <MapPin size={12} aria-hidden /> {entry.section} · Table {entry.tableNumber}
                  </span>
                  <time
                    className="ml-auto text-xs text-muted-foreground"
                    dateTime={entry.createdAt}
                  >
                    {dateTime.format(new Date(entry.createdAt))}
                  </time>
                </div>
                {entry.comment && (
                  <p className="whitespace-pre-wrap wrap-anywhere">{entry.comment}</p>
                )}
                <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  {entry.criteria.map(({ id, label, rating }) => (
                    <span key={id}>
                      {label} <span className="text-amber-600">★</span> {rating}
                    </span>
                  ))}
                  {entry.captain && (
                    <span className="rounded bg-muted px-2 py-0.5">
                      {entry.captain.name} <span className="text-amber-600">★</span>{' '}
                      {entry.captainRating}
                    </span>
                  )}
                </div>
                {entry.captainNote && (
                  <p className="text-xs text-muted-foreground">{entry.captainNote}</p>
                )}
                <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  {entry.guest && (
                    <span>
                      {entry.guest.guestName} · {entry.guest.phoneNumber}
                    </span>
                  )}
                  {entry.orderId && entry.sessionId && (
                    <Link
                      className="font-medium underline"
                      href={`/qr-orders/sessions/${entry.sessionId}/bill`}
                    >
                      View order
                    </Link>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
        {response && response.meta.totalPages > 1 && (
          <div className="flex items-center justify-end gap-2 text-sm">
            <span>
              Page {page} of {response.meta.totalPages}
            </span>
            <Button variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>
              Previous
            </Button>
            <Button
              variant="outline"
              disabled={page >= response.meta.totalPages}
              onClick={() => setPage(page + 1)}
            >
              Next
            </Button>
          </div>
        )}
      </section>
    </section>
  );
}

function Stars({ value }: { value: number }): ReactElement {
  return (
    <span className="inline-flex gap-0.5" role="img" aria-label={`${value} of 5 stars`}>
      {[...stars].reverse().map((score) => (
        <Star
          key={score}
          aria-hidden
          className={`size-3.5 ${score <= value ? 'fill-amber-400 text-amber-500' : 'text-muted-foreground'}`}
        />
      ))}
    </span>
  );
}
