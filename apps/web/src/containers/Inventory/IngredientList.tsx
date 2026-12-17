'use client';

import type {
  InventoryItemStatusFilter,
  InventoryItemSummary,
  InventoryListItem,
} from '@rms/api-contract';
import type { Paginated } from '@rms/shared';
import type { UseQueryResult } from '@tanstack/react-query';
import { cn } from 'cn';
import { ChevronLeft, ChevronRight, Search } from 'lucide-react';
import type { ReactElement } from 'react';

import { Button } from '@/components/ui/button';
import { getApiErrorMessage } from '@/lib/api-error';

import {
  EXPIRING_CHIP,
  ITEM_FILTERS,
  itemStatus,
  quantityText,
  STATUS_META,
  stockBarPercent,
} from './inventory-view';

export function StatusChip({ item }: { item: InventoryListItem }): ReactElement {
  const meta = STATUS_META[itemStatus(item)];
  return (
    <span className="inline-flex flex-wrap gap-1">
      <span
        className={cn(
          'inline-flex h-[22px] items-center rounded-full px-2 text-xs font-semibold whitespace-nowrap',
          meta.chip,
        )}
      >
        {meta.label}
      </span>
      {item.expiringSoon && item.isActive && (
        <span
          className={cn(
            'inline-flex h-[22px] items-center rounded-full px-2 text-xs font-semibold whitespace-nowrap',
            EXPIRING_CHIP,
          )}
        >
          Expiring
        </span>
      )}
    </span>
  );
}

export function StockBar({
  item,
  height = 'h-1',
}: {
  item: InventoryListItem;
  height?: string;
}): ReactElement {
  return (
    <span
      aria-hidden
      className={cn(
        'block max-w-28 max-lg:max-w-none overflow-hidden rounded-full bg-muted',
        height,
      )}
    >
      <span
        className={cn('block h-full rounded-full', STATUS_META[itemStatus(item)].bar)}
        style={{ width: `${stockBarPercent(item)}%` }}
      />
    </span>
  );
}

export default function IngredientList({
  filter,
  onFilter,
  q,
  onSearch,
  onPage,
  query,
  summary,
  selectedId,
  onSelect,
}: {
  filter: InventoryItemStatusFilter;
  onFilter: (filter: InventoryItemStatusFilter) => void;
  q: string;
  onSearch: (q: string) => void;
  onPage: (page: number) => void;
  query: UseQueryResult<Paginated<InventoryListItem>>;
  summary?: InventoryItemSummary;
  selectedId: string | null;
  onSelect: (item: InventoryListItem) => void;
}): ReactElement {
  const rows = query.data?.data ?? [];
  const meta = query.data?.meta;
  const first = meta && meta.total > 0 ? (meta.page - 1) * meta.pageSize + 1 : 0;
  const last = meta ? first + rows.length - (rows.length ? 1 : 0) : 0;

  return (
    <section
      aria-label="Ingredients"
      className="min-w-0 overflow-hidden rounded-xl border bg-card text-card-foreground"
    >
      <div className="flex flex-col gap-3 border-b p-4">
        <label className="flex h-11 items-center gap-2 rounded-md border border-input bg-card px-3 lg:h-10 focus-within:ring-3 focus-within:ring-ring/50">
          <Search aria-hidden className="size-4 text-muted-foreground" />
          <span className="sr-only">Find ingredient</span>
          <input
            type="search"
            value={q}
            maxLength={150}
            placeholder="Search by name or SKU"
            onChange={(event) => onSearch(event.target.value)}
            className="min-w-0 flex-1 bg-transparent text-base outline-none lg:text-sm placeholder:text-muted-foreground"
          />
        </label>
        <div
          className="-mx-4 flex gap-1.5 overflow-x-auto px-4 [scrollbar-width:none] lg:mx-0 lg:flex-wrap lg:overflow-visible lg:px-0"
          role="group"
          aria-label="Filter by status"
        >
          {ITEM_FILTERS.map(({ value, label }) => {
            const pressed = filter === value;
            const count = summary?.counts[value];
            return (
              <button
                key={value}
                type="button"
                aria-pressed={pressed}
                onClick={() => onFilter(value)}
                className={cn(
                  'inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full lg:h-8 border px-3 text-[13px] font-medium outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/50',
                  pressed
                    ? 'border-foreground bg-foreground text-background'
                    : 'border-input bg-card text-foreground/80 hover:bg-muted',
                )}
              >
                {label}
                {count !== undefined && (
                  <span className="text-xs font-semibold tabular-nums opacity-75">{count}</span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {query.isPending && (
        <p role="status" className="p-6 text-sm text-muted-foreground">
          Loading ingredients…
        </p>
      )}
      {query.isError && (
        <div role="alert" className="flex flex-wrap items-center gap-3 p-5 text-sm">
          <span>{getApiErrorMessage(query.error, 'Unable to load ingredients.')}</span>
          <Button
            variant="outline"
            disabled={query.isFetching}
            onClick={() => void query.refetch()}
          >
            Retry
          </Button>
        </div>
      )}
      {query.data && !query.isError && (
        <>
          <ul className="flex flex-col gap-2 p-3 lg:hidden" aria-label="Ingredients">
            {rows.map((item) => {
              const selected = item.id === selectedId;
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    aria-current={selected ? 'true' : undefined}
                    onClick={() => onSelect(item)}
                    className={cn(
                      'flex w-full min-w-0 flex-col gap-2 rounded-xl border bg-card p-3.5 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50',
                      selected && 'border-primary shadow-[inset_3px_0_0_var(--ember)]',
                    )}
                  >
                    <span className="flex items-start justify-between gap-3">
                      <span className="flex min-w-0 flex-col">
                        <span className="truncate text-[15px] font-semibold">{item.name}</span>
                        <span className="truncate text-xs text-muted-foreground">
                          {item.baseUnit
                            ? [item.storageArea, item.sku].filter(Boolean).join(' · ') || '—'
                            : 'Not set up yet'}
                        </span>
                      </span>
                      <StatusChip item={item} />
                    </span>
                    {item.openedAt && (
                      <span className="flex items-center justify-between gap-3">
                        <span className="font-semibold tabular-nums">
                          {quantityText(item.currentStock, item.baseUnit)}
                        </span>
                        <span className="text-xs text-muted-foreground">
                          Reorder at {quantityText(item.reorderLevel, item.baseUnit)}
                        </span>
                      </span>
                    )}
                    {item.openedAt && <StockBar item={item} height="h-1.5" />}
                  </button>
                </li>
              );
            })}
          </ul>
          <table className="hidden w-full table-fixed text-sm lg:table" aria-label="Ingredients">
            <thead className="bg-muted/60 text-left text-xs font-semibold text-muted-foreground">
              <tr>
                <th scope="col" className="w-1/2 px-4 py-2.5">
                  Ingredient
                </th>
                <th scope="col" className="w-1/4 px-4 py-2.5">
                  On hand
                </th>
                <th scope="col" className="w-1/4 px-4 py-2.5">
                  Status
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((item) => {
                const selected = item.id === selectedId;
                return (
                  <tr
                    key={item.id}
                    onClick={() => onSelect(item)}
                    className={cn(
                      'cursor-pointer border-t align-middle transition-colors',
                      selected ? 'bg-accent' : 'hover:bg-accent/50',
                    )}
                  >
                    <td
                      className={cn('px-4 py-3', selected && 'shadow-[inset_3px_0_0_var(--ember)]')}
                    >
                      <button
                        type="button"
                        aria-current={selected ? 'true' : undefined}
                        onClick={(event) => {
                          event.stopPropagation();
                          onSelect(item);
                        }}
                        className="flex w-full min-w-0 flex-col items-start gap-0.5 rounded text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                      >
                        <span className="w-full truncate font-semibold">{item.name}</span>
                        <span className="w-full truncate text-xs text-muted-foreground">
                          {item.baseUnit
                            ? [item.storageArea, item.sku].filter(Boolean).join(' · ') || '—'
                            : 'Not set up yet'}
                        </span>
                      </button>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-col gap-1.5">
                        <span className="font-medium tabular-nums">
                          {item.openedAt ? quantityText(item.currentStock, item.baseUnit) : '—'}
                        </span>
                        {item.openedAt && <StockBar item={item} />}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <StatusChip item={item} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {rows.length === 0 && (
            <p className="px-4 py-10 text-center text-sm text-muted-foreground">
              No ingredients match. Try another name or filter.
            </p>
          )}
          {meta && (
            <div className="flex items-center justify-between gap-3 border-t bg-muted/60 px-4 py-3 text-[13px] text-muted-foreground">
              <span>
                {meta.total === 0
                  ? 'No ingredients'
                  : `Showing ${first}–${last} of ${meta.total} ingredients`}
              </span>
              {meta.totalPages > 1 && (
                <div className="flex gap-1">
                  <Button
                    variant="outline"
                    size="icon-sm"
                    aria-label="Previous page"
                    disabled={meta.page <= 1 || query.isFetching}
                    onClick={() => onPage(meta.page - 1)}
                  >
                    <ChevronLeft />
                  </Button>
                  <Button
                    variant="outline"
                    size="icon-sm"
                    aria-label="Next page"
                    disabled={meta.page >= meta.totalPages || query.isFetching}
                    onClick={() => onPage(meta.page + 1)}
                  >
                    <ChevronRight />
                  </Button>
                </div>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}
