'use client';

import type {
  AdminRestaurantListResponse,
  AdminRestaurantRow,
  AdminRestaurantStateFilter,
} from '@rms/api-contract';
import { DEFAULT_PAGE_SIZE } from '@rms/shared';
import { Button } from '@rms/ui/button';
import { Input } from '@rms/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@rms/ui/table';
import { Building2, Search } from 'lucide-react';
import { type ReactElement, useEffect, useState } from 'react';

import { LoadError } from '@/components/LoadError';
import { PageHeader } from '@/components/PageHeader';
import { formatAgo } from '@/lib/dates';
import { useAdminPackages } from '@/services/packages';
import { useAdminRestaurants } from '@/services/restaurants';

import { planDates, planStatus, planTerm } from './plan';
import { RestaurantDrawer } from './RestaurantDrawer';
import { StatusPill } from './StatusPill';

const SEARCH_DELAY_MS = 300;

const STATUS_FILTERS: {
  label: string;
  state?: AdminRestaurantStateFilter;
  count: keyof AdminRestaurantListResponse['counts'];
}[] = [
  { label: 'All', count: 'all' },
  { label: 'Trial', state: 'TRIAL', count: 'trial' },
  { label: 'Active', state: 'ACTIVE', count: 'active' },
  { label: 'Read-only', state: 'LAPSED', count: 'lapsed' },
  { label: 'Complimentary', state: 'COMPLIMENTARY', count: 'complimentary' },
];

type Filters = { search: string; packageKey: string; state?: AdminRestaurantStateFilter };
const NO_FILTERS: Filters = { search: '', packageKey: '' };

export function Restaurants(): ReactElement {
  const [searchText, setSearchText] = useState('');
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<AdminRestaurantRow | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);

  const applyFilters = (change: Partial<Filters>): void => {
    setFilters((current) => ({ ...current, ...change }));
    setPage(1);
  };

  useEffect(() => {
    const search = searchText.trim();
    if (search === filters.search) return;
    const timer = setTimeout(() => applyFilters({ search }), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [searchText, filters.search]);

  const packages = useAdminPackages();
  const restaurants = useAdminRestaurants({
    page,
    pageSize: DEFAULT_PAGE_SIZE,
    search: filters.search || undefined,
    packageKey: filters.packageKey || undefined,
    state: filters.state,
  });
  const list = restaurants.data;
  const lastPage = list ? Math.max(1, Math.ceil(list.total / list.pageSize)) : 1;
  // The list can shrink while someone is on its last page.
  if (list && !restaurants.isPlaceholderData && page > lastPage) setPage(lastPage);

  const filtered = Boolean(filters.search || filters.packageKey || filters.state);
  const clearFilters = (): void => {
    setSearchText('');
    applyFilters({ ...NO_FILTERS, state: undefined });
  };

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="Restaurants"
        subtitle="Every restaurant on Restro, its package and where its subscription stands."
      />
      <div className="flex flex-wrap items-center gap-2.5">
        <div className="relative min-w-0 flex-[1_1_280px] lg:max-w-90">
          <Search
            aria-hidden="true"
            className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            type="search"
            aria-label="Search restaurants"
            placeholder="Search name, owner, phone or email"
            maxLength={100}
            value={searchText}
            onChange={(event) => setSearchText(event.target.value)}
            className="bg-card pl-9"
          />
        </div>
        <div role="group" aria-label="Filter by status" className="flex flex-wrap gap-1.5">
          {STATUS_FILTERS.map(({ label, state, count }) => (
            <Button
              key={label}
              variant="outline"
              aria-pressed={filters.state === state}
              onClick={() => applyFilters({ state })}
              className="bg-card px-3 text-[13px] aria-pressed:border-foreground aria-pressed:bg-foreground aria-pressed:text-background"
            >
              {label}
              {list && <span className="opacity-70">{list.counts[count]}</span>}
            </Button>
          ))}
        </div>
        <select
          aria-label="Filter by package"
          value={filters.packageKey}
          onChange={(event) => applyFilters({ packageKey: event.target.value })}
          className="h-9 w-42 rounded-md border border-input bg-card px-2.5 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          <option value="">All packages</option>
          {packages.data?.data.map((pkg) => (
            <option key={pkg.id} value={pkg.key}>
              {pkg.name}
            </option>
          ))}
        </select>
      </div>

      {!list && restaurants.isError ? (
        <LoadError
          title="Couldn't load restaurants"
          path="/admin/restaurants"
          error={restaurants.error}
          failedAt={restaurants.errorUpdatedAt}
          onRetry={() => void restaurants.refetch()}
        />
      ) : list?.total === 0 ? (
        <EmptyList onClear={filtered ? clearFilters : null} />
      ) : (
        <>
          <RestaurantsTable
            rows={list?.data ?? null}
            stale={restaurants.isPlaceholderData}
            onOpen={(row) => {
              setSelected(row);
              setDrawerOpen(true);
            }}
          />
          {list && (
            <div className="flex flex-wrap items-center justify-between gap-3 text-[12.5px] text-muted-foreground">
              <span>
                Showing {(list.page - 1) * list.pageSize + 1}–
                {(list.page - 1) * list.pageSize + list.data.length} of {list.total}{' '}
                {list.total === 1 ? 'restaurant' : 'restaurants'} · sorted by last active
              </span>
              {lastPage > 1 && (
                <nav aria-label="Pages" className="flex items-center gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={page <= 1}
                    onClick={() => setPage(page - 1)}
                  >
                    Previous
                  </Button>
                  Page {page} of {lastPage}
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={page >= lastPage}
                    onClick={() => setPage(page + 1)}
                  >
                    Next
                  </Button>
                </nav>
              )}
            </div>
          )}
        </>
      )}

      {selected && (
        <RestaurantDrawer
          key={selected.id}
          restaurant={selected}
          open={drawerOpen}
          onClose={() => setDrawerOpen(false)}
        />
      )}
    </div>
  );
}

const PINNED = 'max-lg:sticky max-lg:left-0 max-lg:z-1 max-lg:border-r max-lg:bg-card';
const HEAD = 'px-3.5 text-xs font-semibold text-muted-foreground';
const CELL = 'px-3.5 py-3';
const SKELETON_ROWS = 6;

/** From tablet width down the name stays pinned and Contact is left to the drawer. */
function RestaurantsTable({
  rows,
  stale,
  onOpen,
}: {
  rows: AdminRestaurantRow[] | null;
  stale: boolean;
  onOpen: (row: AdminRestaurantRow) => void;
}): ReactElement {
  const now = new Date();

  return (
    <div
      aria-busy={!rows || stale}
      className={`overflow-hidden rounded-[10px] border bg-card transition-opacity ${stale ? 'opacity-60' : ''}`}
    >
      <Table className="text-[13.5px]">
        <TableHeader className="bg-muted">
          <TableRow className="hover:bg-transparent">
            <TableHead className={`${HEAD} ${PINNED} max-lg:bg-muted`}>Restaurant</TableHead>
            <TableHead className={HEAD}>Owner</TableHead>
            <TableHead className={`${HEAD} max-lg:hidden`}>Contact</TableHead>
            <TableHead className={HEAD}>Package</TableHead>
            <TableHead className={HEAD}>Status</TableHead>
            <TableHead className={HEAD}>Trial / renewal</TableHead>
            <TableHead className={HEAD}>Staff</TableHead>
            <TableHead className={HEAD}>Last active</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows
            ? rows.map((row) => <RestaurantRow key={row.id} row={row} now={now} onOpen={onOpen} />)
            : Array.from({ length: SKELETON_ROWS }, (_, index) => <SkeletonRow key={index} />)}
        </TableBody>
      </Table>
    </div>
  );
}

function RestaurantRow({
  row,
  now,
  onOpen,
}: {
  row: AdminRestaurantRow;
  now: Date;
  onOpen: (row: AdminRestaurantRow) => void;
}): ReactElement {
  const dates = planDates(row, now);
  const dated = dates.date !== 'No expiry' && dates.date !== '—' && dates.name !== 'Ended';

  return (
    <TableRow className="cursor-pointer" onClick={() => onOpen(row)}>
      <TableCell className={`${CELL} ${PINNED}`}>
        {/* Keyboard access to the row; its click bubbles to the row's handler. */}
        <button
          type="button"
          className="max-w-64 truncate rounded-sm text-left font-semibold outline-none hover:text-primary hover:underline focus-visible:ring-3 focus-visible:ring-ring/50 max-lg:max-w-44"
        >
          {row.name}
        </button>
      </TableCell>
      <TableCell className={CELL}>{row.owner?.name ?? '—'}</TableCell>
      <TableCell className={`${CELL} text-[12.5px] max-lg:hidden`}>
        <div>{row.owner?.phone}</div>
        <div className="text-muted-foreground">{row.owner?.email}</div>
      </TableCell>
      <TableCell className={CELL}>
        <div className="font-semibold">{row.package?.name ?? '—'}</div>
        <div className="text-xs text-muted-foreground">{planTerm(row)}</div>
      </TableCell>
      <TableCell className={CELL}>
        <StatusPill status={planStatus(row)} />
      </TableCell>
      <TableCell className={CELL}>
        <div className="text-[12.5px]">{dated ? `${dates.name} ${dates.date}` : dates.date}</div>
        {dates.note && (
          <div
            className={`text-xs font-medium ${dates.urgent ? 'text-red-700' : 'text-muted-foreground'}`}
          >
            {dates.note}
          </div>
        )}
      </TableCell>
      <TableCell className={`${CELL} tabular-nums`}>{row.staffCount}</TableCell>
      <TableCell className={`${CELL} text-[12.5px] text-muted-foreground`}>
        {row.lastActiveAt ? formatAgo(new Date(row.lastActiveAt), now) : 'Never'}
      </TableCell>
    </TableRow>
  );
}

function SkeletonRow(): ReactElement {
  const bar = <div className="h-3.5 w-full min-w-12 animate-pulse rounded bg-muted" />;
  return (
    <TableRow className="hover:bg-transparent">
      {Array.from({ length: 8 }, (_, index) => (
        <TableCell key={index} className={`${CELL} h-14 ${index === 2 ? 'max-lg:hidden' : ''}`}>
          {bar}
        </TableCell>
      ))}
    </TableRow>
  );
}

function EmptyList({ onClear }: { onClear: (() => void) | null }): ReactElement {
  return (
    <div className="flex flex-col items-center gap-2.5 rounded-[10px] border bg-card px-6 py-14 text-center">
      <div className="flex size-12 items-center justify-center rounded-xl bg-[#efe7dc] text-muted-foreground">
        <Building2 aria-hidden="true" className="size-6" />
      </div>
      <h2 className="text-base font-semibold">
        {onClear ? 'No restaurants match' : 'No restaurants yet'}
      </h2>
      <p className="max-w-[300px] text-sm text-muted-foreground">
        {onClear
          ? 'Try another name or phone number, or clear the filters.'
          : 'Restaurants appear here as soon as an owner signs up and starts their Diamond trial.'}
      </p>
      {onClear && (
        <Button variant="outline" className="mt-1.5" onClick={onClear}>
          Clear filters
        </Button>
      )}
    </div>
  );
}
