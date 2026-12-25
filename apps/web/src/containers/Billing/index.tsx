'use client';

import { Permission } from '@rms/permissions';
import { type ReactElement, Suspense } from 'react';

import HubTabs from '@/components/HubTabs';
import usePermissionGuard from '@/hooks/auth/usePermissionGuard';
import { formatAmount } from '@/lib/format';
import { useBillTableTotals, useBillTimeline } from '@/services/api/requests/bills';

import BillingHeatMap, { BillingHeatLegend } from './BillingHeatMap';
import BillingRangeBar from './BillingRangeBar';
import BillingTimeline from './BillingTimeline';
import styles from './list.module.css';
import QueryState from './QueryState';
import TableBillingDrawer from './TableBillingDrawer';
import {
  billingRangeQuery,
  countRangeDays,
  previousBillingPeriod,
  timelineQuery,
  useBillingRange,
} from './useBillingRange';

const percent = new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 1 });

function BillingScreen(): ReactElement | null {
  const allowed = usePermissionGuard([Permission.BILL_READ]);
  const { range, tableId, setRange, openTable } = useBillingRange();
  const totals = useBillTableTotals(billingRangeQuery(range), allowed);

  const data = !totals.isPlaceholderData && !totals.isError ? totals.data : undefined;
  const days = data ? countRangeDays(data.range) : 0;
  const timeline = useBillTimeline(allowed && data ? timelineQuery(data.range) : undefined);
  const previousRange = previousBillingPeriod(data?.range);
  const previous = useBillTableTotals(previousRange ?? {}, allowed && previousRange !== undefined);
  const previousPaid =
    previousRange && !previous.isPlaceholderData && !previous.isError
      ? Number(previous.data?.totals.paidTotal ?? 0)
      : 0;
  const change = data && previousPaid > 0 ? Number(data.totals.paidTotal) / previousPaid - 1 : null;
  const rangeKey = 'from' in range ? `${range.preset}-${range.from}-${range.to}` : range.preset;

  if (!allowed) return null;

  return (
    <section className={styles.screen} aria-label="Billing">
      <header className={styles.overviewHeader}>
        <div className={styles.heading}>
          <h1 className={styles.title} data-tour="billing-title">
            Billing
          </h1>
          <p className={styles.subtitle}>
            Tables shaded by paid revenue in the selected period. Select a table for its breakdown.
          </p>
        </div>
        <BillingRangeBar
          key={rangeKey}
          range={range}
          onChange={setRange}
          resolved={data?.range}
          hideRangeLabel={Boolean(timeline.data)}
        />
      </header>
      {/* REST-176: move into the sticky page toolbar once it lands. */}
      <HubTabs hub="billing" className="mb-4" />
      <div className={styles.overviewBody} aria-busy={totals.isFetching || timeline.isFetching}>
        {data &&
          (timeline.data ? (
            <BillingTimeline timeline={timeline.data} resolved={data.range} onChange={setRange} />
          ) : (
            <QueryState
              pending={timeline.isPending}
              error={timeline.error}
              retry={() => void timeline.refetch()}
            />
          ))}
        <QueryState
          pending={totals.isPending || totals.isPlaceholderData}
          error={totals.error}
          retry={() => void totals.refetch()}
        />
        {data && (
          <>
            <div className={styles.overviewSummary}>
              <div>
                <h2>Accumulated total · All tables</h2>
                <p className={styles.overviewAmount}>
                  {formatAmount(data.totals.paidTotal, data.currency)}
                </p>
                <p className={styles.overviewMeta}>
                  {change !== null && (
                    <>
                      <span
                        className={styles.overviewChange}
                        data-negative={change < 0 || undefined}
                      >
                        {change >= 0 ? '▲' : '▼'} {percent.format(Math.abs(change))}
                      </span>
                      {' vs previous '}
                      {days} {days === 1 ? 'day' : 'days'}
                      {' · '}
                    </>
                  )}
                  {data.totals.paidCount.toLocaleString()} paid{' '}
                  {data.totals.paidCount === 1 ? 'bill' : 'bills'}
                  {' · '}
                  {data.totals.pendingCount.toLocaleString()} open
                  {' · '}
                  {data.totals.cancelledCount.toLocaleString()} cancelled (excluded)
                </p>
              </div>
              <BillingHeatLegend />
            </div>
            <BillingHeatMap data={data} selectedTableId={tableId} onOpenTable={openTable} />
          </>
        )}
      </div>
      <TableBillingDrawer tableId={tableId} onClose={() => openTable(null)} enabled={allowed} />
    </section>
  );
}

export default function Billing(): ReactElement {
  return (
    <Suspense>
      <BillingScreen />
    </Suspense>
  );
}
