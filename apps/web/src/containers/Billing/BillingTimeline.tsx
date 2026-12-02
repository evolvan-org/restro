'use client';

import type { BillTimeline } from '@rms/api-contract';
import type { LocalDateRange } from '@rms/shared';
import type { CSSProperties, ReactElement } from 'react';

import { formatAmount } from '@/lib/format';

import { formatRangeLabel } from './BillingRangeBar';
import styles from './list.module.css';
import { type BillingRange, countRangeDays } from './useBillingRange';

const dayLabel = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric',
  timeZone: 'UTC',
});
const monthLabel = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  year: '2-digit',
  timeZone: 'UTC',
});

export default function BillingTimeline({
  timeline,
  resolved,
  onChange,
}: {
  timeline: BillTimeline;
  resolved: LocalDateRange;
  onChange: (range: BillingRange) => void;
}): ReactElement {
  const { unit, currency, buckets } = timeline;
  const max = buckets.reduce((highest, bucket) => Math.max(highest, Number(bucket.paidTotal)), 0);
  const days = countRangeDays(resolved);

  return (
    <section className={styles.timeline} aria-labelledby="billing-timeline-title">
      <div className={styles.timelineHeading}>
        <h2 id="billing-timeline-title">
          Timeline <span>· Select a {unit}</span>
        </h2>
        <p aria-live="polite">
          {formatRangeLabel(resolved)} · {days} {days === 1 ? 'day' : 'days'}
        </p>
      </div>
      <div className={styles.timelineScroll}>
        <div
          className={styles.timelineBuckets}
          style={{ '--timeline-buckets': buckets.length } as CSSProperties}
        >
          {buckets.map(({ from, to, paidTotal }) => {
            const selected = from === resolved.from && to === resolved.to;
            const title = `${formatRangeLabel({ from, to })} · ${formatAmount(paidTotal, currency)} paid`;
            const paid = Number(paidTotal);
            const label =
              unit === 'year'
                ? from.slice(0, 4)
                : (unit === 'day' ? dayLabel : monthLabel).format(new Date(from));
            return (
              <button
                type="button"
                key={from}
                className={styles.timelineBucket}
                aria-pressed={selected}
                aria-label={title}
                title={title}
                onClick={() => {
                  if (!selected) onChange({ preset: unit, from, to });
                }}
              >
                <span className={styles.timelineTrack} aria-hidden="true">
                  <span
                    className={styles.timelineBar}
                    data-has-sales={paid > 0 || undefined}
                    style={{ height: `${max > 0 ? (paid / max) * 100 : 0}%` }}
                  />
                </span>
                <span>{label}</span>
              </button>
            );
          })}
        </div>
      </div>
    </section>
  );
}
