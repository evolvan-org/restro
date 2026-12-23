'use client';

import type { SubscriptionPayment } from '@rms/api-contract';
import type { ReactElement } from 'react';

import { Button } from '@/components/ui/button';
import { useSubscriptionPayments } from '@/services/api/requests/subscription';

import { formatPaise, formatPlanDate, intervalLabel } from './plan-view';

const KIND_LABELS: Record<SubscriptionPayment['kind'], string> = {
  NEW: 'New plan',
  RENEWAL: 'Renewal',
  UPGRADE: 'Upgrade',
};

export default function PaymentHistory(): ReactElement {
  const payments = useSubscriptionPayments(true);

  return (
    <section aria-labelledby="plan-payments" className="flex flex-col gap-3">
      <h3 id="plan-payments" className="text-base font-semibold">
        Payments
      </h3>
      {payments.isPending ? (
        <div className="h-20 animate-pulse rounded-xl bg-muted" aria-label="Loading payments" />
      ) : payments.isError ? (
        <div className="flex items-center gap-3 text-sm">
          <p>Payments didn&apos;t load.</p>
          <Button size="sm" variant="outline" onClick={() => void payments.refetch()}>
            Try again
          </Button>
        </div>
      ) : payments.data.data.length === 0 ? (
        <p className="text-sm text-muted-foreground">No payments yet.</p>
      ) : (
        <ul className="divide-y rounded-xl border bg-card text-sm">
          {payments.data.data.map((payment) => (
            <li
              key={payment.id}
              className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-3"
            >
              <div>
                <p className="font-medium">
                  {KIND_LABELS[payment.kind]}: {payment.packageName} ·{' '}
                  {intervalLabel(payment.interval)}
                </p>
                <p className="text-muted-foreground">
                  Paid {formatPlanDate(payment.paidAt)} ·{' '}
                  {payment.refunded
                    ? 'not used, refunded'
                    : payment.refundDue
                      ? 'not used, refund due'
                      : `covers ${formatPlanDate(payment.periodStart)} to ${formatPlanDate(payment.periodEnd)}`}
                </p>
              </div>
              <div className="text-right tabular-nums">
                <p className="font-semibold">{formatPaise(payment.totalPaise)}</p>
                <p className="text-muted-foreground">incl. {formatPaise(payment.gstPaise)} GST</p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
