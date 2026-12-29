'use client';

import type { ReactElement } from 'react';

import { useSubscriptionPayments } from '@/services/api/requests/subscription';

import { formatPaise, formatPlanDate, intervalLabel } from './plan-view';

/** Payments that arrived after the plan had changed. All others are on their invoice. */
export default function Refunds(): ReactElement | null {
  const refunds = useSubscriptionPayments(true).data?.data.filter(
    (payment) => payment.refunded || payment.refundDue,
  );
  if (!refunds?.length) return null;

  return (
    <section aria-labelledby="plan-refunds" className="flex flex-col gap-3">
      <h3 id="plan-refunds" className="text-base font-semibold">
        Refunds
      </h3>
      <ul className="divide-y rounded-xl border bg-card text-sm">
        {refunds.map((payment) => (
          <li
            key={payment.id}
            className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-3"
          >
            <div>
              <p className="font-medium">
                {payment.packageName} · {intervalLabel(payment.interval)}
              </p>
              <p className="text-muted-foreground">
                Paid {formatPlanDate(payment.paidAt)} ·{' '}
                {payment.refunded ? 'not used, refunded' : 'not used, refund due'}
              </p>
            </div>
            <p className="font-semibold tabular-nums">{formatPaise(payment.totalPaise)}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}
