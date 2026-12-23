'use client';

import type {
  BillingIntervalValue,
  QuoteResponse,
  SubscriptionResponse,
  SubscriptionSummary,
} from '@rms/api-contract';
import { cn } from 'cn';
import { type ReactElement, type ReactNode, useState } from 'react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { getApiErrorMessage } from '@/lib/api-error';
import { useQuote, useStartCheckout, useTestPayment } from '@/services/api/requests/subscription';

import { formatPaise, formatPlanDate, intervalLabel, perInterval } from './plan-view';

type Line = { label: string; value: string; strong?: boolean };

function quoteLines(quote: QuoteResponse, planName: string): Line[] {
  const { proration } = quote;
  const price = proration
    ? `Difference × ${proration.remainingDays}/${proration.termDays} days`
    : `${planName} · ${intervalLabel(quote.interval)}`;
  return [
    { label: price, value: formatPaise(quote.amountPaise) },
    { label: 'GST (18%)', value: formatPaise(quote.gstPaise) },
    { label: 'Pay today', value: formatPaise(quote.totalPaise), strong: true },
    {
      label: `Then on ${formatPlanDate(quote.periodEnd)}`,
      value: `${formatPaise(quote.pricePaise)} ${perInterval(quote.interval)}`,
    },
  ];
}

export function PriceLines({ lines }: { lines: readonly Line[] }): ReactElement {
  return (
    <dl className="divide-y rounded-lg border bg-card px-3.5">
      {lines.map(({ label, value, strong }) => (
        <div
          key={label}
          className={cn(
            'flex justify-between gap-3 py-2.5 tabular-nums',
            strong ? 'font-bold' : 'text-muted-foreground',
          )}
        >
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function successMessage(subscription: SubscriptionResponse, planName: string): string {
  return subscription.package.name === planName
    ? `Payment received. You're on ${planName}.`
    : `Payment received. You move to ${planName} on ${formatPlanDate(subscription.pendingChangeAt ?? subscription.currentPeriodEnd ?? '')}.`;
}

/** The price breakdown and pay button, shared by the checkout and paywall dialogs. */
export default function CheckoutPanel({
  target,
  interval,
  payLabel,
  onPaid,
  secondary,
}: {
  target: SubscriptionSummary['package'];
  interval: BillingIntervalValue;
  payLabel: string;
  onPaid: () => void;
  /** The other button of the dialog (Not now, Compare plans). */
  secondary: ReactNode;
}): ReactElement {
  const quote = useQuote({ packageId: target.id, interval });
  const checkout = useStartCheckout();
  const testPayment = useTestPayment();
  const [error, setError] = useState<string | null>(null);
  const order = checkout.data;

  const start = (): void => {
    setError(null);
    checkout.mutate(
      { packageId: target.id, interval },
      {
        onSuccess: ({ provider }) => {
          // REST-172 opens Razorpay Checkout here.
          if (provider !== 'fake') setError("Online payment isn't available in this version yet.");
        },
        onError: (cause) => setError(getApiErrorMessage(cause, 'Unable to start the payment.')),
      },
    );
  };
  const payTest = (paymentId: string): void => {
    setError(null);
    testPayment.mutate(
      { paymentId },
      {
        onSuccess: (subscription) => {
          toast.success(successMessage(subscription, target.name));
          onPaid();
        },
        onError: (cause) => setError(getApiErrorMessage(cause, 'The payment was not confirmed.')),
      },
    );
  };

  return (
    <div className="flex flex-col gap-4">
      {quote.isPending ? (
        <div className="h-40 animate-pulse rounded-lg bg-muted" aria-label="Loading price" />
      ) : quote.isError ? (
        <div role="alert" className="flex flex-col items-start gap-2 text-destructive">
          <p>{getApiErrorMessage(quote.error, "The price didn't load.")}</p>
          <Button type="button" size="sm" variant="outline" onClick={() => void quote.refetch()}>
            Try again
          </Button>
        </div>
      ) : (
        <PriceLines lines={quoteLines(order?.quote ?? quote.data, target.name)} />
      )}
      {order?.provider === 'fake' && (
        <p className="rounded-lg border border-dashed p-3 text-muted-foreground">
          Test mode: no money is taken.
        </p>
      )}
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        {secondary}
        {order?.provider === 'fake' ? (
          <Button
            type="button"
            size="lg"
            className="max-sm:h-11"
            disabled={testPayment.isPending}
            onClick={() => payTest(order.paymentId)}
          >
            {testPayment.isPending ? 'Paying…' : `Pay ${formatPaise(order.amountPaise)} (test)`}
          </Button>
        ) : (
          <Button
            type="button"
            size="lg"
            className="max-sm:h-11"
            disabled={!quote.isSuccess || checkout.isPending}
            onClick={start}
          >
            {checkout.isPending ? 'Starting…' : payLabel}
          </Button>
        )}
      </div>
    </div>
  );
}
