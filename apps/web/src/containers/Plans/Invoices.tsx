'use client';

import type { SubscriptionInvoice } from '@rms/api-contract';
import { Permission } from '@rms/permissions';
import { cn } from 'cn';
import { Download } from 'lucide-react';
import { type ReactElement, useState } from 'react';

import { Button } from '@/components/ui/button';
import usePermissions from '@/hooks/auth/usePermissions';
import { useDownloadInvoice, useSubscriptionInvoices } from '@/services/api/requests/subscription';

import InvoicePayDialog from './InvoicePayDialog';
import { formatLastDay, formatPaise, formatPlanDate, intervalLabel } from './plan-view';

const STATUS: Record<SubscriptionInvoice['status'], { label: string; className: string }> = {
  OPEN: { label: 'Open', className: 'bg-amber-100 text-amber-950' },
  OVERDUE: { label: 'Overdue', className: 'bg-red-100 text-red-800' },
  PAID: { label: 'Paid', className: 'bg-emerald-100 text-emerald-900' },
  CANCELLED: { label: 'Cancelled', className: 'bg-muted text-muted-foreground' },
};

function statusNote(invoice: SubscriptionInvoice): string {
  if (invoice.status === 'PAID' && invoice.paidAt) return `Paid ${formatPlanDate(invoice.paidAt)}`;
  if (invoice.status === 'CANCELLED') return invoice.cancelReason ?? 'Cancelled';
  return invoice.dueAt ? `Pay by ${formatLastDay(invoice.dueAt)}` : 'Not paid';
}

/** Every plan invoice, newest first. They are never removed. */
export default function Invoices(): ReactElement {
  const invoices = useSubscriptionInvoices();
  const download = useDownloadInvoice();
  const canPay = usePermissions().can(Permission.SUBSCRIPTION_PAY);
  const [paying, setPaying] = useState<SubscriptionInvoice | null>(null);

  return (
    <section aria-labelledby="plan-invoices" className="flex flex-col gap-3">
      <h3 id="plan-invoices" className="text-base font-semibold">
        Invoices
      </h3>
      {invoices.isPending ? (
        <div className="h-20 animate-pulse rounded-xl bg-muted" aria-label="Loading invoices" />
      ) : invoices.isError ? (
        <div className="flex items-center gap-3 text-sm">
          <p>Invoices didn&apos;t load.</p>
          <Button size="sm" variant="outline" onClick={() => void invoices.refetch()}>
            Try again
          </Button>
        </div>
      ) : invoices.data.data.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No invoices yet. The first one comes when your free trial ends.
        </p>
      ) : (
        <ul className="divide-y rounded-xl border bg-card text-sm">
          {invoices.data.data.map((invoice) => (
            <li
              key={invoice.id}
              className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 px-4 py-3"
            >
              <div className="flex-[1_1_260px]">
                <p className="flex flex-wrap items-center gap-2 font-medium">
                  {invoice.number}
                  <span
                    className={cn(
                      'rounded-full px-2.5 py-0.5 text-xs font-semibold',
                      STATUS[invoice.status].className,
                    )}
                  >
                    {STATUS[invoice.status].label}
                  </span>
                </p>
                <p className="text-muted-foreground">
                  {invoice.packageName} ·{' '}
                  {invoice.kind === 'UPGRADE' ? 'upgrade' : intervalLabel(invoice.interval)} ·{' '}
                  {formatPlanDate(invoice.periodStart)} to {formatLastDay(invoice.periodEnd)}
                </p>
                <p className="text-muted-foreground">{statusNote(invoice)}</p>
                {invoice.failedPayments.map(({ failedAt, reason }) => (
                  <p key={failedAt} className="text-red-800">
                    Payment failed on {formatPlanDate(failedAt)}
                    {reason && `: ${reason}`}
                  </p>
                ))}
              </div>
              <div className="text-right tabular-nums">
                <p className="font-semibold">{formatPaise(invoice.totalPaise)}</p>
                <p className="text-muted-foreground">incl. {formatPaise(invoice.gstPaise)} GST</p>
              </div>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  className="max-md:h-11"
                  aria-label={`Download invoice ${invoice.number}`}
                  disabled={download.isPending && download.variables.id === invoice.id}
                  onClick={() => download.mutate(invoice)}
                >
                  <Download className="size-4" aria-hidden />
                  PDF
                </Button>
                {invoice.payable && canPay && (
                  <Button size="sm" className="max-md:h-11" onClick={() => setPaying(invoice)}>
                    Pay now
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {paying && <InvoicePayDialog invoice={paying} onClose={() => setPaying(null)} />}
    </section>
  );
}
