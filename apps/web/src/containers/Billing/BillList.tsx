'use client';

import type { BillListQuery } from '@rms/api-contract';
import { formatTableLabel } from '@rms/shared';
import { ArrowLeft, ArrowRight, ArrowUpRight, Clock, Receipt } from 'lucide-react';
import Link from 'next/link';
import { type ReactElement, useState } from 'react';

import { Button } from '@/components/ui/button';
import { formatAmount } from '@/lib/format';
import { useBills } from '@/services/api/requests/bills';

import styles from './list.module.css';
import { billStatusLabel } from './mappers';
import { withBillingReturnTo } from './navigation';
import QueryState from './QueryState';

type BillStatus = NonNullable<BillListQuery['status']>;

type BillListProps = {
  /** Fixed filters (table, inclusive local dates); status and page are chosen here. */
  filters: Pick<BillListQuery, 'tableId' | 'from' | 'to'>;
  enabled: boolean;
  billingHref: string;
  pageSize?: number;
};

/** Paged bill cards with status chips. Each card opens `/billing/[id]`. */
export default function BillList({
  filters,
  enabled,
  billingHref,
  pageSize = 20,
}: BillListProps): ReactElement {
  const [status, setStatus] = useState<BillStatus | ''>('');
  const [page, setPage] = useState(1);
  const bills = useBills({ page, pageSize, ...filters, ...(status ? { status } : {}) }, enabled);

  return (
    <div className={styles.billList} aria-busy={bills.isFetching}>
      <div className={styles.filterBar}>
        <div className={styles.filters} role="group" aria-label="Filter bills by status">
          {(['', 'OPEN', 'PAID', 'CANCELLED'] as const).map((value) => (
            <button
              type="button"
              key={value}
              className={styles.filter}
              data-status={value}
              aria-pressed={status === value}
              onClick={() => {
                setStatus(value);
                setPage(1);
              }}
            >
              {value && <span className={styles.statusDot} aria-hidden />}
              {value ? billStatusLabel(value) : 'All bills'}
            </button>
          ))}
        </div>
        {bills.data && !bills.isError && !bills.isPlaceholderData && (
          <span className={styles.resultCount}>
            {bills.data.meta.total} {bills.data.meta.total === 1 ? 'bill' : 'bills'}
          </span>
        )}
      </div>
      <QueryState
        pending={bills.isPending}
        error={bills.error}
        retry={() => void bills.refetch()}
      />
      {bills.data && !bills.isError && (
        <>
          {bills.data.data.length > 0 ? (
            <div className={styles.billGrid} aria-label="Bills">
              {bills.data.data.map((bill) => (
                <Link
                  key={bill.id}
                  className={styles.billCard}
                  data-status={bill.status}
                  href={withBillingReturnTo(`/billing/${bill.id}`, billingHref)}
                  aria-label={`View bill ${bill.billNumber}, table ${formatTableLabel(bill.table.tableNumber, bill.table.mergedTableNumbers)}`}
                >
                  <div>
                    <div className={styles.cardTop}>
                      <p className={styles.invoiceNumber}>
                        {bill.billNumber}
                        {bill.splitLabel && <span> · {bill.splitLabel}</span>}
                      </p>
                      <ArrowUpRight className={styles.cardArrow} aria-hidden />
                    </div>
                    <p className={styles.cardStatus}>
                      <span className={styles.statusDot} aria-hidden />
                      {billStatusLabel(bill.status)}
                    </p>
                  </div>
                  <div className={styles.cardBottom}>
                    <p className={styles.amount}>{formatAmount(bill.totalAmount, bill.currency)}</p>
                    <p className={styles.date}>
                      <Clock aria-hidden />
                      <time dateTime={bill.paidAt ?? bill.generatedAt}>
                        {new Date(bill.paidAt ?? bill.generatedAt).toLocaleString(undefined, {
                          timeZone: bill.timezone,
                          year: 'numeric',
                          month: 'short',
                          day: 'numeric',
                          hour: 'numeric',
                          minute: '2-digit',
                        })}
                      </time>
                    </p>
                    <span className={styles.statusStrip} aria-hidden />
                  </div>
                </Link>
              ))}
            </div>
          ) : (
            <div className={styles.empty}>
              <span className={styles.emptyIcon}>
                <Receipt aria-hidden />
              </span>
              <h3>
                {status ? `No ${billStatusLabel(status).toLowerCase()} bills` : 'No bills'} in this
                range
              </h3>
              <p>Choose another range or status.</p>
            </div>
          )}
          {bills.data.meta.totalPages > 1 && (
            <footer className={styles.pagination}>
              <p>
                Page {bills.data.meta.page} of {bills.data.meta.totalPages}
              </p>
              <div className={styles.paginationControls}>
                <Button
                  variant="outline"
                  className={styles.actionButton}
                  disabled={page <= 1 || bills.isFetching}
                  onClick={() => setPage(page - 1)}
                >
                  <ArrowLeft aria-hidden /> Previous
                </Button>
                <Button
                  variant="outline"
                  className={styles.actionButton}
                  disabled={page >= bills.data.meta.totalPages || bills.isFetching}
                  onClick={() => setPage(page + 1)}
                >
                  Next <ArrowRight aria-hidden />
                </Button>
              </div>
            </footer>
          )}
        </>
      )}
    </div>
  );
}
