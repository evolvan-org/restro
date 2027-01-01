'use client';

import type {
  BillingIntervalValue,
  QuoteResponse,
  SubscriptionResponse,
  SubscriptionSummary,
} from '@rms/api-contract';
import { AUTO_DEBIT_ENABLED } from '@rms/entitlements';
import { cn } from 'cn';
import { type ReactElement, type ReactNode, useState } from 'react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { getApiErrorMessage } from '@/lib/api-error';
import { openRazorpayCheckout } from '@/lib/razorpay-checkout';
import {
  useConfirmMandate,
  useQuote,
  useStartCheckout,
  useStartMandate,
  useTestMandate,
} from '@/services/api/requests/subscription';

import { formatPaise, formatPlanDate, intervalLabel, perInterval } from './plan-view';
import { useCheckout } from './useCheckout';

type Line = { label: string; value: string; strong?: boolean };

/** When it is on, monthly plans are auto-debited; annual plans and upgrades are paid once. */
function isAutoDebit(quote: QuoteResponse): boolean {
  return AUTO_DEBIT_ENABLED && quote.interval === 'MONTHLY' && quote.kind !== 'UPGRADE';
}

function startsLater(quote: QuoteResponse): boolean {
  return new Date(quote.periodStart).getTime() > Date.now();
}

function quoteLines(quote: QuoteResponse, planName: string): Line[] {
  const { proration } = quote;
  const price = proration
    ? `Difference × ${proration.remainingDays}/${proration.termDays} days`
    : `${planName} · ${intervalLabel(quote.interval)}`;
  const autoDebit = isAutoDebit(quote);
  const due =
    autoDebit && startsLater(quote)
      ? `Charged on ${formatPlanDate(quote.periodStart)}`
      : 'Pay today';
  return [
    { label: price, value: formatPaise(quote.amountPaise) },
    { label: 'GST (18%)', value: formatPaise(quote.gstPaise) },
    { label: due, value: formatPaise(quote.totalPaise), strong: true },
    autoDebit
      ? { label: 'Then every month', value: formatPaise(quote.totalPaise) }
      : {
          label: `Next invoice on ${formatPlanDate(quote.periodEnd)}`,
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

function successMessage(sub: SubscriptionResponse, quote: QuoteResponse, planName: string): string {
  const received = isAutoDebit(quote) && startsLater(quote) ? 'Approved.' : 'Payment received.';
  if (sub.package.name !== planName) {
    const date = formatPlanDate(sub.pendingChangeAt ?? sub.currentPeriodEnd ?? '');
    return `${received} You move to ${planName} on ${date}.`;
  }
  if (sub.state === 'TRIAL') {
    return `${received} Your first ${planName} payment is on ${formatPlanDate(quote.periodStart)}.`;
  }
  return isAutoDebit(quote) && sub.currentPeriodEnd
    ? `${received} ${planName} renews by itself on ${formatPlanDate(sub.currentPeriodEnd)}.`
    : `${received} You're on ${planName}.`;
}

type PanelProps = {
  target: SubscriptionSummary['package'];
  interval: BillingIntervalValue;
  payLabel: string;
  onPaid: () => void;
  /** The other button of the dialog (Not now, Compare plans). */
  secondary: ReactNode;
};

/** The price breakdown and pay button, shared by the checkout and paywall dialogs. */
export default function CheckoutPanel(props: PanelProps): ReactElement {
  const { target, onPaid } = props;
  const [upgraded, setUpgraded] = useState(false);

  // An upgrade stops the old auto-debit, so the owner approves the new amount as a second step.
  return upgraded ? (
    <div className="flex flex-col gap-4">
      <p role="status" className="rounded-lg bg-secondary p-3 text-secondary-foreground">
        <b>You&apos;re on {target.name}.</b> One more step: approve auto-debit for the new amount.
        Without it, {target.name} ends when this term does.
      </p>
      <PayStep key="approve" {...props} interval="MONTHLY" payLabel="Approve auto-debit" />
    </div>
  ) : (
    <PayStep
      key="pay"
      {...props}
      onPaid={(quote) =>
        AUTO_DEBIT_ENABLED && quote.kind === 'UPGRADE' && quote.interval === 'MONTHLY'
          ? setUpgraded(true)
          : onPaid()
      }
    />
  );
}

function PayStep({
  target,
  interval,
  payLabel,
  onPaid,
  secondary,
}: Omit<PanelProps, 'onPaid'> & { onPaid: (quote: QuoteResponse) => void }): ReactElement {
  const quoteQuery = useQuote({ packageId: target.id, interval });
  const startCheckout = useStartCheckout();
  const startMandate = useStartMandate();
  const confirmMandate = useConfirmMandate();
  const testMandate = useTestMandate();
  const quote = startCheckout.data?.quote ?? quoteQuery.data;

  const { busy, error, test, setBusy, setTest, prefill, run, stopped, payOrder } = useCheckout(
    (subscription) => {
      if (!quote) return;
      toast.success(successMessage(subscription, quote, target.name));
      onPaid(quote);
    },
  );

  const payOnce = async (): Promise<SubscriptionResponse | null> => {
    const order = await startCheckout.mutateAsync({ packageId: target.id, interval });
    return payOrder(order, `${target.name} · ${intervalLabel(order.quote.interval)}`);
  };

  const approve = async (): Promise<SubscriptionResponse | null> => {
    const mandate = await startMandate.mutateAsync({ packageId: target.id });
    const { mandateId, amountPaise } = mandate;
    if (mandate.provider === 'fake') {
      setTest({ amountPaise, pay: () => testMandate.mutateAsync({ mandateId }) });
      return null;
    }
    const outcome = await openRazorpayCheckout({
      key: mandate.keyId,
      subscription_id: mandate.gatewaySubscriptionId,
      name: 'Restro',
      description: `${target.name} · monthly auto-debit`,
      prefill,
    });
    if (outcome.kind !== 'success') return stopped(outcome);
    setBusy('Confirming…');
    return confirmMandate.mutateAsync({ mandateId });
  };

  const autoDebit = quote !== undefined && isAutoDebit(quote);
  // Nothing is charged today, so the button shouldn't say Pay.
  const approvesOnly = autoDebit && startsLater(quote);
  const start = (): Promise<void> =>
    run('Opening Razorpay…', "The payment didn't start. Try again.", autoDebit ? approve : payOnce);

  return (
    <div className="flex flex-col gap-4">
      {quote ? (
        <PriceLines lines={quoteLines(quote, target.name)} />
      ) : quoteQuery.isError ? (
        <div role="alert" className="flex flex-col items-start gap-2 text-destructive">
          <p>{getApiErrorMessage(quoteQuery.error, "The price didn't load.")}</p>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => void quoteQuery.refetch()}
          >
            Try again
          </Button>
        </div>
      ) : (
        <div className="h-40 animate-pulse rounded-lg bg-muted" aria-label="Loading price" />
      )}
      {approvesOnly && (
        <p className="text-sm text-muted-foreground">
          To approve, Razorpay may take a few rupees now and refund them.
        </p>
      )}
      {test && (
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
        <Button
          type="button"
          size="lg"
          className="max-sm:h-11"
          disabled={!quote || busy !== null}
          onClick={() =>
            void (test ? run('Paying…', 'The payment was not confirmed.', test.pay) : start())
          }
        >
          {busy ??
            (test
              ? `${autoDebit ? 'Approve' : 'Pay'} ${formatPaise(test.amountPaise)} (test)`
              : approvesOnly
                ? 'Approve auto-debit'
                : payLabel)}
        </Button>
      </div>
    </div>
  );
}
