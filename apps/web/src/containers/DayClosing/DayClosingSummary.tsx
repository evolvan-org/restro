import { attentionItems, type DayClosingRecord } from '@rms/api-contract';
import type { ReactElement, ReactNode } from 'react';

import RestaurantLogo from '@/components/RestaurantLogo';

import styles from './day-closing.module.css';
import { formatBusinessDate } from './mappers';
import NeedsAttentionList from './NeedsAttentionList';

function Row({
  label,
  children,
  strong,
}: {
  label: string;
  children: ReactNode;
  strong?: boolean;
}): ReactElement {
  return (
    <>
      <dt className={strong ? styles.strong : undefined}>{label}</dt>
      <dd className={strong ? styles.strong : undefined}>{children}</dd>
    </>
  );
}

function formatTime(iso: string, timeZone: string): string {
  return new Date(iso).toLocaleString(undefined, {
    timeZone,
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/**
 * The signed-off day, printable at 80 mm. It always renders the stored snapshot, never a fresh
 * calculation, so it matches what was closed even if bills moved afterwards.
 */
export default function DayClosingSummary({ record }: { record: DayClosingRecord }): ReactElement {
  const { totals, attention, currency } = record;
  const money = (amount: string): string => `${currency} ${amount}`;
  const variance = Number(record.cashVariance ?? '0');
  const varianceClass = variance === 0 ? styles.good : styles.bad;
  const flags = attentionItems(attention);
  const hasDiscount = Number(totals.bills.discount) > 0;

  return (
    <article className={styles.summary} aria-label="Day closing summary">
      <header className="space-y-1 text-center">
        <RestaurantLogo className="mx-auto size-10 object-contain" />
        <h2 className="break-words text-base font-semibold">{record.restaurantName}</h2>
        <p className={styles.heading}>Day closing</p>
        <p className="font-medium">{formatBusinessDate(record.businessDate)}</p>
        <p className="text-xs">
          {record.status === 'CLOSED' && record.closedAt
            ? `Closed ${formatTime(record.closedAt, record.timezone)}${record.closedBy ? ` by ${record.closedBy.name}` : ''}`
            : 'Not closed'}
        </p>
        {record.reopenedAt && (
          <p className="text-xs">
            Reopened {formatTime(record.reopenedAt, record.timezone)}
            {record.reopenedBy ? ` by ${record.reopenedBy.name}` : ''}
            {record.reopenReason ? `: ${record.reopenReason}` : ''}
          </p>
        )}
      </header>

      {record.legacy ? (
        <p className={styles.section}>
          This day was closed from history. No reconciliation was recorded.
        </p>
      ) : (
        <>
          <section className={styles.section}>
            <h3 className={styles.heading}>Sales</h3>
            <dl className={styles.rows}>
              <Row label="Paid bills">{totals.bills.paidCount}</Row>
              <Row label="Subtotal">{money(totals.bills.subtotal)}</Row>
              <Row label="Discounts">{money(totals.bills.discount)}</Row>
              <Row label="Taxable value">{money(totals.bills.taxableValue)}</Row>
              <Row label="GST">{money(totals.bills.gst)}</Row>
              <Row label="Total sales" strong>
                {money(totals.bills.total)}
              </Row>
              <Row label="Cancelled bills">
                {totals.bills.cancelledCount} ({money(totals.bills.cancelledTotal)})
              </Row>
            </dl>
          </section>

          <section className={styles.section}>
            <h3 className={styles.heading}>Payments received</h3>
            <dl className={styles.rows}>
              <Row label="Cash">{money(totals.methods.CASH)}</Row>
              <Row label="Card">{money(totals.methods.CARD)}</Row>
              <Row label="UPI">{money(totals.methods.UPI)}</Row>
              <Row label="Tips (included above)">{money(totals.tips)}</Row>
            </dl>
          </section>

          <section className={styles.section}>
            <h3 className={styles.heading}>Cash count</h3>
            <dl className={styles.rows}>
              <Row label="Expected">{money(record.expectedCash)}</Row>
              <Row label="Counted">{record.countedCash ? money(record.countedCash) : '—'}</Row>
              <Row label="Variance" strong>
                <span className={varianceClass}>
                  {record.cashVariance ? money(record.cashVariance) : '—'}
                </span>
              </Row>
            </dl>
            {record.notes && <p className="mt-2 break-words">Note: {record.notes}</p>}
          </section>

          <section className={styles.section} aria-label="Needs attention">
            <h3 className={styles.heading}>Needs attention</h3>
            {attention.cashVarianceAlert && (
              <p className={`${styles.bad} ${styles.strong}`}>
                Cash variance above the alert level
              </p>
            )}
            {flags.length === 0 && !hasDiscount && !attention.cashVarianceAlert ? (
              <p>Nothing needs attention.</p>
            ) : (
              <NeedsAttentionList items={flags} />
            )}
            {hasDiscount && (
              <p className="flex items-baseline justify-between gap-3">
                <span>Discounts given</span>
                <span className="font-semibold tabular-nums">{money(totals.bills.discount)}</span>
              </p>
            )}
            {record.forceClosed && (
              <p className="mt-2 break-words">
                Closed with open items{record.overrideReason ? `: ${record.overrideReason}` : ''}
              </p>
            )}
          </section>
        </>
      )}
    </article>
  );
}
