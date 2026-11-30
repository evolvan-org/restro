'use client';

import {
  BILL_TIMELINE_DAILY_MAX_DAYS,
  BILL_TIMELINE_MONTHLY_MAX_DAYS,
  BILL_TOTALS_PRESETS,
  type BillTimelineQuery,
  type BillTotalsQuery,
  dateOnlySchema,
} from '@rms/api-contract';
import { addDays, type DateRangePreset, isDateRangePreset, type LocalDateRange } from '@rms/shared';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useMemo } from 'react';

export type BillingRange =
  | { preset: Exclude<DateRangePreset, 'custom'> }
  | { preset: 'custom' | 'day' | 'month' | 'year'; from: string; to: string };

export const DEFAULT_BILLING_RANGE: BillingRange = { preset: 'thisMonth' };

export const BILLING_PRESET_LABELS: Record<DateRangePreset, string> = {
  today: 'Today',
  yesterday: 'Yesterday',
  last7: '7 days',
  last30: '30 days',
  thisMonth: 'This month',
  allTime: 'All time',
  custom: 'Custom',
};

function isServerPreset(preset: string): preset is (typeof BILL_TOTALS_PRESETS)[number] {
  return (BILL_TOTALS_PRESETS as readonly string[]).includes(preset);
}

/** Totals query for a range: presets resolve on the server in the restaurant timezone. */
export function billingRangeQuery(range: BillingRange): BillTotalsQuery {
  if ('from' in range) return { from: range.from, to: range.to };
  if (range.preset === 'allTime') return {};
  return isServerPreset(range.preset) ? { preset: range.preset } : {};
}

type ResolvedBillingRange = LocalDateRange & { allTime: boolean };

export function countRangeDays({ from, to }: LocalDateRange): number {
  return (Date.parse(to) - Date.parse(from)) / 86_400_000 + 1;
}

export function timelineQuery(range: ResolvedBillingRange): BillTimelineQuery {
  const { from, to, allTime } = range;
  const days = countRangeDays(range);
  const unit =
    days > BILL_TIMELINE_MONTHLY_MAX_DAYS
      ? 'year'
      : !allTime && days <= BILL_TIMELINE_DAILY_MAX_DAYS
        ? 'day'
        : 'month';
  return { from, to, unit };
}

export function previousBillingPeriod(range?: ResolvedBillingRange): LocalDateRange | undefined {
  if (!range || range.allTime) return undefined;
  const from = addDays(range.from, -countRangeDays(range));
  if (!dateOnlySchema.safeParse(from).success) return undefined;
  return { from, to: addDays(range.from, -1) };
}

function parseRange(params: URLSearchParams): BillingRange {
  const preset = params.get('range');
  if (preset !== 'day' && preset !== 'month' && preset !== 'year' && !isDateRangePreset(preset)) {
    return DEFAULT_BILLING_RANGE;
  }
  if (preset !== 'custom' && preset !== 'day' && preset !== 'month' && preset !== 'year') {
    return { preset };
  }
  const from = dateOnlySchema.safeParse(params.get('from'));
  const to = dateOnlySchema.safeParse(params.get('to'));
  if (!from.success || !to.success || from.data > to.data) return DEFAULT_BILLING_RANGE;
  return { preset, from: from.data, to: to.data };
}

/**
 * Billing range and open table, kept in the URL (`?range=last7`, `?range=custom&from=&to=`,
 * `?table=<id>`) so the range carries over to the table drawer and survives reloads and sharing.
 */
export function useBillingRange(): {
  range: BillingRange;
  tableId: string | null;
  setRange: (range: BillingRange) => void;
  openTable: (tableId: string | null) => void;
} {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const range = useMemo(() => parseRange(new URLSearchParams(params.toString())), [params]);
  const tableId = params.get('table');

  const update = useCallback(
    (change: (next: URLSearchParams) => void) => {
      const next = new URLSearchParams(params.toString());
      change(next);
      const query = next.toString();
      router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
    },
    [params, pathname, router],
  );

  const setRange = useCallback(
    (nextRange: BillingRange) =>
      update((next) => {
        next.set('range', nextRange.preset);
        if ('from' in nextRange) {
          next.set('from', nextRange.from);
          next.set('to', nextRange.to);
        } else {
          next.delete('from');
          next.delete('to');
        }
      }),
    [update],
  );

  const openTable = useCallback(
    (id: string | null) =>
      update((next) => {
        if (id) next.set('table', id);
        else next.delete('table');
      }),
    [update],
  );

  return { range, tableId, setRange, openTable };
}
