'use client';

import type { SubscriptionInvoice } from '@rms/api-contract';
import type { ReactElement } from 'react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { usePayInvoice } from '@/services/api/requests/subscription';

import { PriceLines } from './CheckoutPanel';
import { formatLastDay, formatPaise, formatPlanDate, intervalLabel } from './plan-view';
import { useCheckout } from './useCheckout';

export default function InvoicePayDialog({
  invoice,
  onClose,
}: {
  invoice: SubscriptionInvoice;
  onClose: () => void;
}): ReactElement {
  const start = usePayInvoice();
  const { busy, error, test, run, payOrder } = useCheckout((updated) => {
    toast.success(`Payment received. Invoice ${invoice.number} is paid.`);
    if (updated.lock === 'NONE') onClose();
  });
  const plan = `${invoice.packageName} · ${intervalLabel(invoice.interval)}`;
  const pay = (): Promise<void> =>
    test
      ? run('Paying…', 'The payment was not confirmed.', test.pay)
      : run('Opening Razorpay…', "The payment didn't start. Try again.", async () =>
          payOrder(await start.mutateAsync(invoice.id), `${plan} · ${invoice.number}`),
        );

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="pr-8 text-lg">Pay invoice {invoice.number}</DialogTitle>
          <DialogDescription>
            Covers {formatPlanDate(invoice.periodStart)} to {formatLastDay(invoice.periodEnd)}.
          </DialogDescription>
        </DialogHeader>
        <PriceLines
          lines={[
            { label: plan, value: formatPaise(invoice.amountPaise) },
            { label: 'GST (18%)', value: formatPaise(invoice.gstPaise) },
            { label: 'Pay today', value: formatPaise(invoice.totalPaise), strong: true },
          ]}
        />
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
        <DialogFooter>
          <Button size="lg" variant="outline" className="max-sm:h-11" onClick={onClose}>
            Not now
          </Button>
          <Button
            size="lg"
            className="max-sm:h-11"
            disabled={busy !== null}
            onClick={() => void pay()}
          >
            {busy ?? (test ? `Pay ${formatPaise(test.amountPaise)} (test)` : 'Pay with Razorpay')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
