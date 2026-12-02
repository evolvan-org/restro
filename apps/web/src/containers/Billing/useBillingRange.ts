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

const BILLING_RANGE_PARAMS = ['range', 'from', 'to'] as const;
const TABLE_RANGE_PARAMS = ['tableRange', 'tableFrom', 'tableTo'] as const;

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

function parseRange(
  params: URLSearchParams,
  [presetKey, fromKey, toKey]: readonly [string, string, string],
): BillingRange | undefined {
  const preset = params.get(presetKey);
  if (preset !== 'day' && preset !== 'month' && preset !== 'year' && !isDateRangePreset(preset)) {
    return undefined;
  }
  if (preset !== 'custom' && preset !== 'day' && preset !== 'month' && preset !== 'year') {
    return { preset };
  }
  const from = dateOnlySchema.safeParse(params.get(fromKey));
  const to = dateOnlySchema.safeParse(params.get(toKey));
  if (!from.success || !to.success || from.data > to.data) return undefined;
  return { preset, from: from.data, to: to.data };
}

function writeRange(
  params: URLSearchParams,
  range: BillingRange,
  [presetKey, fromKey, toKey]: readonly [string, string, string],
): void {
  params.set(presetKey, range.preset);
  if ('from' in range) {
    params.set(fromKey, range.from);
    params.set(toKey, range.to);
  } else {
    params.delete(fromKey);
    params.delete(toKey);
  }
}

/** Keep the overview and open drawer in the URL so a bill can link back to its source. */
export function useBillingRange(): {
  range: BillingRange;
  tableId: string | null;
  tableRange: BillingRange;
  showBills: boolean;
  billingHref: string;
  setRange: (range: BillingRange) => void;
  openTable: (tableId: string | null) => void;
  setTableRange: (range: BillingRange) => void;
  setShowBills: (showBills: boolean) => void;
} {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const range = useMemo(
    () => parseRange(params, BILLING_RANGE_PARAMS) ?? DEFAULT_BILLING_RANGE,
    [params],
  );
  const tableRange = useMemo(
    () => parseRange(params, TABLE_RANGE_PARAMS) ?? range,
    [params, range],
  );
  const tableId = params.get('table');
  const showBills = params.get('view') === 'bills';
  const query = params.toString();
  const billingHref = query ? `${pathname}?${query}` : pathname;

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
      update((next) => writeRange(next, nextRange, BILLING_RANGE_PARAMS)),
    [update],
  );

  const openTable = useCallback(
    (id: string | null) => {
      if (id === tableId) return;
      update((next) => {
        if (id) next.set('table', id);
        else next.delete('table');
        for (const key of TABLE_RANGE_PARAMS) next.delete(key);
        next.delete('view');
      });
    },
    [tableId, update],
  );

  const setTableRange = useCallback(
    (nextRange: BillingRange) => update((next) => writeRange(next, nextRange, TABLE_RANGE_PARAMS)),
    [update],
  );

  const setShowBills = useCallback(
    (nextShowBills: boolean) =>
      update((next) => {
        if (nextShowBills) next.set('view', 'bills');
        else next.delete('view');
      }),
    [update],
  );

  return {
    range,
    tableId,
    tableRange,
    showBills,
    billingHref,
    setRange,
    openTable,
    setTableRange,
    setShowBills,
  };
}
