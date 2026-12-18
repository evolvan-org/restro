'use client';

import type { BillTimeline } from '@rms/api-contract';
import { ArrowLeft, ArrowRight, X } from 'lucide-react';
import Link from 'next/link';
import type { ReactElement } from 'react';

import { Button } from '@/components/ui/button';
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { formatAmount } from '@/lib/format';
import { useBills, useBillTableTotals, useBillTimeline } from '@/services/api/requests/bills';

import BillingRangeBar, { formatRangeLabel } from './BillingRangeBar';
import BillList from './BillList';
import styles from './list.module.css';
import { billStatusLabel } from './mappers';
import { withBillingReturnTo } from './navigation';
import QueryState from './QueryState';
import {
  billingRangeQuery,
  countRangeDays,
  previousBillingPeriod,
  timelineQuery,
  useBillingRange,
} from './useBillingRange';

const compactLabels = {
  yesterday: 'Yday',
  last7: '7D',
  last30: '30D',
  thisMonth: 'MTD',
  allTime: 'All',
};
const percent = new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 1 });
const axisDate = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric',
  timeZone: 'UTC',
});
const latestPageSize = 6;

function TableRevenueChart({ timeline }: { timeline: BillTimeline }): ReactElement {
  const { buckets, unit, currency } = timeline;
  const max = buckets.reduce((highest, bucket) => Math.max(highest, Number(bucket.paidTotal)), 0);
  const first = buckets[0];
  const last = buckets.at(-1);
  return (
    <section aria-labelledby="table-revenue-heading">
      <div className={styles.drawerRow}>
        <h3 id="table-revenue-heading" className={styles.drawerSubheading}>
          By {unit}
        </h3>
        <span className={styles.drawerMuted}>Peak {formatAmount(String(max), currency)}</span>
      </div>
      <div className={styles.drawerChartScroll}>
        <ul className={styles.drawerChart} aria-labelledby="table-revenue-heading">
          {buckets.map(({ from, to, paidTotal }) => {
            const label = `${formatRangeLabel({ from, to })} · ${formatAmount(paidTotal, currency)} paid`;
            return (
              <li key={from} title={label}>
                <span className="sr-only">{label}</span>
                <span
                  aria-hidden="true"
                  className={styles.drawerChartBar}
                  style={{ height: `${max > 0 ? (Number(paidTotal) / max) * 100 : 0}%` }}
                />
              </li>
            );
          })}
        </ul>
      </div>
      {first && last && (
        <div className={styles.drawerAxis}>
          <time dateTime={first.from}>{axisDate.format(new Date(first.from))}</time>
          {last.to !== first.from && (
            <time dateTime={last.to}>{axisDate.format(new Date(last.to))}</time>
          )}
        </div>
      )}
    </section>
  );
}

type TableBillingDrawerProps = {
  tableId: string | null;
  onClose: () => void;
  enabled: boolean;
};

function TableBillingContent({
  tableId,
  enabled,
}: {
  tableId: string;
  enabled: boolean;
}): ReactElement {
  const {
    tableRange: range,
    setTableRange,
    showBills,
    setShowBills,
    billingHref,
  } = useBillingRange();
  const query = billingRangeQuery(range);
  const totals = useBillTableTotals({ ...query, tableId }, enabled);
  const section = totals.data?.sections[0];
  const table = section?.tables.find((entry) => entry.id === tableId);
  const data = table && !totals.isError && !totals.isPlaceholderData ? totals.data : undefined;
  const selected = data?.range;
  const previousRange = previousBillingPeriod(selected);
  const previous = useBillTableTotals(
    { ...previousRange, tableId },
    enabled && Boolean(previousRange) && !showBills,
  );
  const allTables = useBillTableTotals(query, enabled && Boolean(data) && !showBills);
  const timeline = useBillTimeline(
    enabled && selected && !showBills ? { ...timelineQuery(selected), tableId } : undefined,
  );
  const filters = { tableId, from: selected?.from, to: selected?.to };
  const latest = useBills(
    { ...filters, page: 1, pageSize: latestPageSize, includePaymentMethod: 'true' },
    enabled && Boolean(selected) && !showBills,
  );
  const paid = Number(table?.totals.paidTotal ?? 0);
  const previousPaid =
    previousRange && !previous.isPlaceholderData && !previous.isError
      ? Number(previous.data?.totals.paidTotal ?? 0)
      : 0;
  const change = previousPaid > 0 ? paid / previousPaid - 1 : null;
  const rankedTables =
    !allTables.isPlaceholderData && !allTables.isError
      ? allTables.data?.sections.flatMap((group) => group.tables)
      : undefined;
  const rank =
    paid > 0 && rankedTables
      ? 1 + rankedTables.filter((entry) => Number(entry.totals.paidTotal) > paid).length
      : null;
  const rangeKey = 'from' in range ? `${range.preset}-${range.from}-${range.to}` : range.preset;

  return (
    <>
      <SheetHeader className={styles.drawerHeader}>
        <SheetDescription className={styles.drawerMuted}>
          {table && section
            ? `${section.name} · ${table.capacity} ${table.capacity === 1 ? 'seat' : 'seats'}`
            : 'Billing breakdown'}
        </SheetDescription>
        <SheetTitle className={styles.drawerTitle}>
          {table ? `Table ${table.tableNumber}` : 'Table billing'}
        </SheetTitle>
      </SheetHeader>
      <div className={styles.drawerBody}>
        <div className={styles.drawerRange}>
          <h3 className={styles.drawerSubheading}>Range for this table</h3>
          <BillingRangeBar
            key={rangeKey}
            range={range}
            onChange={setTableRange}
            resolved={selected}
            labels={compactLabels}
            groupLabel="Range for this table"
            hideRangeLabel
            compact
          />
          {selected && (
            <p className={styles.drawerMuted} aria-live="polite">
              {formatRangeLabel(selected)} · {countRangeDays(selected)}{' '}
              {countRangeDays(selected) === 1 ? 'day' : 'days'}
            </p>
          )}
        </div>
        <QueryState
          pending={totals.isPending || totals.isPlaceholderData}
          error={totals.error}
          retry={() => void totals.refetch()}
        />
        {data &&
          table &&
          selected &&
          (showBills ? (
            <>
              <Button
                type="button"
                variant="outline"
                className={styles.drawerBack}
                onClick={() => setShowBills(false)}
              >
                <ArrowLeft aria-hidden="true" /> Back to table summary
              </Button>
              <BillList
                key={rangeKey}
                filters={filters}
                enabled={enabled}
                pageSize={12}
                billingHref={billingHref}
              />
            </>
          ) : (
            <>
              <section className={styles.drawerTotal} aria-labelledby="table-paid-total">
                <h3 className={styles.drawerSubheading} id="table-paid-total">
                  Accumulated total
                </h3>
                <p className={styles.drawerTotalAmount}>
                  {formatAmount(table.totals.paidTotal, data.currency)}
                </p>
                {change !== null && (
                  <p className={styles.drawerTotalMeta}>
                    <strong data-negative={change < 0 || undefined}>
                      {change < 0 ? '▼' : '▲'} {percent.format(Math.abs(change))}
                    </strong>
                    {' vs previous '}
                    {countRangeDays(selected)} {countRangeDays(selected) === 1 ? 'day' : 'days'}
                  </p>
                )}
                {table.totals.pendingCount > 0 && (
                  <p className={styles.drawerTotalMeta}>
                    {table.totals.pendingCount} open ·{' '}
                    {formatAmount(table.totals.pendingTotal, data.currency)} pending
                  </p>
                )}
              </section>
              <dl className={styles.drawerStats}>
                <div>
                  <dt>Paid bills</dt>
                  <dd>{table.totals.paidCount.toLocaleString()}</dd>
                </div>
                <div>
                  <dt>Avg bill</dt>
                  <dd>
                    {table.totals.paidCount
                      ? formatAmount(String(paid / table.totals.paidCount), data.currency)
                      : '—'}
                  </dd>
                </div>
                <div>
                  <dt>Rank</dt>
                  <dd>{rank && rankedTables ? `#${rank} / ${rankedTables.length}` : '—'}</dd>
                </div>
              </dl>
              {timeline.data ? (
                <TableRevenueChart timeline={timeline.data} />
              ) : (
                <QueryState
                  pending={timeline.isPending}
                  error={timeline.error}
                  retry={() => void timeline.refetch()}
                />
              )}
              <section aria-labelledby="table-latest-bills">
                <h3 className={styles.drawerSubheading} id="table-latest-bills">
                  Latest bills in range
                </h3>
                <QueryState
                  pending={latest.isPending || latest.isPlaceholderData}
                  error={latest.error}
                  retry={() => void latest.refetch()}
                />
                {latest.data &&
                  !latest.isError &&
                  !latest.isPlaceholderData &&
                  (latest.data.data.length === 0 ? (
                    <p className={styles.drawerMuted}>No bills in this range.</p>
                  ) : (
                    <>
                      <ul className={styles.drawerLatest}>
                        {latest.data.data.map((bill) => {
                          const date = bill.paidAt ?? bill.generatedAt;
                          const displayDate = new Intl.DateTimeFormat(undefined, {
                            month: 'short',
                            day: 'numeric',
                            hour: 'numeric',
                            minute: '2-digit',
                            timeZone: bill.timezone,
                          }).format(new Date(date));
                          const detail =
                            bill.status === 'PAID' && bill.paymentMethod
                              ? {
                                  CASH: 'Cash',
                                  CARD: 'Card',
                                  UPI: 'UPI',
                                  WALLET: 'Wallet',
                                  RAZORPAY: 'Razorpay',
                                }[bill.paymentMethod]
                              : billStatusLabel(bill.status);
                          return (
                            <li key={bill.id} data-bill-status={bill.status}>
                              <Link
                                href={withBillingReturnTo(`/billing/${bill.id}`, billingHref)}
                                aria-label={`View bill ${bill.billNumber}`}
                              >
                                <span className={styles.drawerBillDot} aria-hidden="true" />
                                <span className={styles.drawerBillInfo}>
                                  <strong>
                                    {bill.billNumber}
                                    {bill.splitLabel && <span> · {bill.splitLabel}</span>}
                                  </strong>
                                  <span className={styles.drawerMuted}>
                                    <time dateTime={date}>{displayDate}</time> · {detail}
                                  </span>
                                </span>
                                <strong className={styles.drawerBillAmount}>
                                  {formatAmount(bill.totalAmount, bill.currency)}
                                </strong>
                              </Link>
                            </li>
                          );
                        })}
                      </ul>
                      <Button
                        type="button"
                        className={styles.drawerAllBills}
                        onClick={() => setShowBills(true)}
                      >
                        Open all {latest.data.meta.total.toLocaleString()}{' '}
                        {latest.data.meta.total === 1 ? 'bill' : 'bills'} for Table{' '}
                        {table.tableNumber}
                        <ArrowRight aria-hidden="true" />
                      </Button>
                    </>
                  ))}
              </section>
            </>
          ))}
      </div>
    </>
  );
}

export default function TableBillingDrawer({
  tableId,
  onClose,
  enabled,
}: TableBillingDrawerProps): ReactElement {
  return (
    <Sheet open={tableId !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent
        side="right"
        className={styles.drawer}
        overlayClassName={styles.drawerOverlay}
        showCloseButton={false}
      >
        <SheetClose
          aria-label="Close"
          render={<Button variant="outline" size="icon-sm" className={styles.drawerClose} />}
        >
          <X aria-hidden="true" />
        </SheetClose>
        {tableId && <TableBillingContent key={tableId} tableId={tableId} enabled={enabled} />}
      </SheetContent>
    </Sheet>
  );
}
