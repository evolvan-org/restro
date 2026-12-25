'use client';

import type { GuestStatisticsView } from '@rms/api-contract';
import { Permission } from '@rms/permissions';
import { isDateRangePreset } from '@rms/shared';
import { type FormEvent, type ReactElement, type ReactNode, useId, useState } from 'react';

import HubTabs from '@/components/HubTabs';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import usePermissionGuard from '@/hooks/auth/usePermissionGuard';
import useDebouncedValue from '@/hooks/useDebouncedValue';
import { formatAmount } from '@/lib/format';
import {
  useGuestDetail,
  useGuestStatistics,
  useGuestSummary,
} from '@/services/api/requests/guest-statistics';

import { formatRangeLabel } from '../Billing/BillingRangeBar';
import { type BillingRange, billingRangeQuery } from '../Billing/useBillingRange';
import { RANGE_OPTIONS } from './guest-view';
import GuestDetailPanel from './GuestDetailPanel';
import GuestList from './GuestList';

const PAGE_SIZE = 20;
const DEFAULT_RANGE: BillingRange = { preset: 'last30' };

function Card({
  label,
  caption,
  children,
}: {
  label: string;
  caption?: string;
  children: ReactNode;
}): ReactElement {
  return (
    <div className="relative rounded-xl border bg-card p-4">
      <p className="text-xs text-muted-foreground">{label}</p>
      {children}
      {caption && <p className="text-xs text-muted-foreground">{caption}</p>}
    </div>
  );
}

function RangePicker({
  range,
  onChange,
}: {
  range: BillingRange;
  onChange: (range: BillingRange) => void;
}): ReactElement {
  const id = useId();
  const [customOpen, setCustomOpen] = useState(range.preset === 'custom');
  const [from, setFrom] = useState('from' in range ? range.from : '');
  const [to, setTo] = useState('from' in range ? range.to : '');
  const [error, setError] = useState<string | null>(null);

  function apply(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (!from || !to) return setError('Choose a start and an end date');
    if (from > to) return setError('End date must be on or after the start date');
    setError(null);
    onChange({ preset: 'custom', from, to });
  }

  return (
    <div className="flex flex-col items-end gap-2">
      <label className="flex items-center gap-2 text-sm text-muted-foreground">
        <span>Date range</span>
        <select
          value={customOpen ? 'custom' : range.preset}
          onChange={(event) => {
            const value = event.target.value;
            if (value === 'custom') return setCustomOpen(true);
            if (!isDateRangePreset(value) || value === 'custom') return;
            setCustomOpen(false);
            setError(null);
            onChange({ preset: value });
          }}
          className="h-10 rounded-md border border-input bg-card px-3 text-sm font-medium text-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          {RANGE_OPTIONS.map(({ value, label }) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      {customOpen && (
        <form
          aria-label="Custom date range"
          noValidate
          onSubmit={apply}
          className="flex flex-wrap items-end justify-end gap-2"
        >
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            From
            <Input
              type="date"
              value={from}
              max={to || undefined}
              onChange={(event) => setFrom(event.target.value)}
              aria-invalid={Boolean(error)}
              aria-describedby={error ? `${id}-error` : undefined}
            />
          </label>
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            To
            <Input
              type="date"
              value={to}
              min={from || undefined}
              onChange={(event) => setTo(event.target.value)}
              aria-invalid={Boolean(error)}
              aria-describedby={error ? `${id}-error` : undefined}
            />
          </label>
          <Button type="submit">Apply</Button>
          {error && (
            <p id={`${id}-error`} role="alert" className="w-full text-right text-xs text-red-700">
              {error}
            </p>
          )}
        </form>
      )}
    </div>
  );
}

/** Guests: who spends most, comes most often, has lapsed or doesn't turn up. */
export default function Guests(): ReactElement | null {
  const allowed = usePermissionGuard([Permission.GUEST_READ]);
  const [view, setView] = useState<GuestStatisticsView>('TOP_SPENDERS');
  const [range, setRange] = useState<BillingRange>(DEFAULT_RANGE);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const debouncedSearch = useDebouncedValue(search.trim(), 300);

  const rangeQuery = billingRangeQuery(range);
  const summary = useGuestSummary(rangeQuery, allowed);
  const list = useGuestStatistics(
    { ...rangeQuery, view, search: debouncedSearch, page, pageSize: PAGE_SIZE },
    allowed,
  );
  const rows = list.isError ? [] : (list.data?.data ?? []);
  const selectedIndex = Math.max(
    0,
    rows.findIndex((row) => row.id === selectedId),
  );
  const selected = rows[selectedIndex];
  const detail = useGuestDetail(selected?.id ?? null);

  if (!allowed) return null;

  const resetPage = (): void => {
    setPage(1);
    setSelectedId(null);
  };
  const data = summary.isError ? undefined : summary.data;
  const resolved = data?.range ?? list.data?.range;
  const currency = data?.currency ?? 'INR';

  return (
    <main className="mx-auto flex w-full max-w-7xl flex-col gap-5 px-4 py-8 sm:px-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight">Guests</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            See who your best guests are, who has stopped coming and who doesn&apos;t turn up.
          </p>
        </div>
        <div className="flex flex-col items-end gap-1.5">
          {view === 'LAPSED' ? (
            <span className="rounded-full bg-muted px-3 py-1 text-xs font-medium text-muted-foreground">
              Lifetime figures · date range doesn&apos;t apply
            </span>
          ) : (
            <>
              <RangePicker
                range={range}
                onChange={(next) => {
                  setRange(next);
                  resetPage();
                }}
              />
              {resolved && (
                <p className="text-xs text-muted-foreground" aria-live="polite">
                  {formatRangeLabel(resolved)}
                </p>
              )}
            </>
          )}
        </div>
      </header>
      {/* REST-176: move into the sticky page toolbar once it lands. */}
      <HubTabs hub="guests" />

      <div className="grid gap-3 md:grid-cols-3">
        <Card label="Guests who visited" caption="In the selected dates">
          <p className="text-3xl font-bold tabular-nums">{data ? data.activeGuests : '—'}</p>
        </Card>
        <Card label="New vs returning">
          {data ? (
            <>
              <p className="absolute right-4 top-4 text-xs font-semibold">
                {data.repeatRatePercent === null
                  ? 'No repeat rate yet'
                  : `${data.repeatRatePercent}% repeat rate`}
              </p>
              <span aria-hidden className="mt-3 flex h-3 overflow-hidden rounded-full bg-muted">
                <span
                  className="bg-primary"
                  style={{
                    width: `${data.activeGuests ? (data.newGuests / data.activeGuests) * 100 : 0}%`,
                  }}
                />
                <span
                  className="flex-1 bg-primary/35"
                  style={{ display: data.returningGuests ? undefined : 'none' }}
                />
              </span>
              <p className="mt-2 flex gap-4 text-xs">
                <span className="flex items-center gap-1.5">
                  <span aria-hidden className="size-2 rounded-sm bg-primary" />
                  New <b className="tabular-nums">{data.newGuests}</b>
                </span>
                <span className="flex items-center gap-1.5">
                  <span aria-hidden className="size-2 rounded-sm bg-primary/35" />
                  Returning <b className="tabular-nums">{data.returningGuests}</b>
                </span>
              </p>
            </>
          ) : (
            <p className="text-3xl font-bold">—</p>
          )}
        </Card>
        <Card label="Sales not linked to a guest" caption="Bills with no guest attached">
          <p className="text-3xl font-bold tabular-nums">
            {data ? formatAmount(data.unlinkedSales, currency) : '—'}
          </p>
        </Card>
      </div>

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.7fr)]">
        <GuestList
          view={view}
          onView={(next) => {
            setView(next);
            resetPage();
          }}
          search={search}
          onSearch={(next) => {
            setSearch(next);
            resetPage();
          }}
          onPage={(next) => {
            setPage(next);
            setSelectedId(null);
          }}
          query={list}
          selectedId={selected?.id ?? null}
          onSelect={setSelectedId}
          canWidenRange={range.preset !== 'allTime'}
          onShowAllTime={() => {
            setRange({ preset: 'allTime' });
            resetPage();
          }}
        />
        {selected && (
          <GuestDetailPanel
            view={view}
            rank={(page - 1) * PAGE_SIZE + selectedIndex + 1}
            position={selectedIndex + 1}
            count={rows.length}
            onStep={(offset) => {
              const next = rows[selectedIndex + offset];
              if (next) setSelectedId(next.id);
            }}
            query={detail}
          />
        )}
      </div>
    </main>
  );
}
