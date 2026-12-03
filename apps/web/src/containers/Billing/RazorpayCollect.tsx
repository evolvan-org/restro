'use client';

import type { Bill, BillRazorpayState, RazorpayLink } from '@rms/api-contract';
import { RAZORPAY_MAX_TIP } from '@rms/api-contract';
import { Check, Copy, QrCode, RefreshCw } from 'lucide-react';
import { toDataURL } from 'qrcode';
import { type ReactElement, useEffect, useState } from 'react';

import { Button } from '@/components/ui/button';
import { FieldError } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { useCreateRazorpayLink, useSimulateRazorpayLink } from '@/services/api/requests/bills';

import styles from './billing.module.css';

const TIP_CHIPS = [0, 20, 50, 100] as const;

export function money(value: string | number): string {
  return `₹${Number(value).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function parseTip(value: string): number | null {
  if (value.trim() === '') return 0;
  if (!/^\d{1,5}(\.\d{1,2})?$/.test(value.trim())) return null;
  const amount = Number(value);
  return amount > RAZORPAY_MAX_TIP ? null : amount;
}

/** S1–S2: tip + waiter, then the dynamic QR, the copyable link and live confirmation. */
export default function RazorpayCollect({
  bill,
  state,
  refreshing,
  onRefresh,
}: {
  bill: Bill;
  state: BillRazorpayState;
  refreshing: boolean;
  onRefresh: () => void;
}): ReactElement {
  const link = state.link?.status === 'CREATED' ? state.link : null;
  const [editing, setEditing] = useState(!link);
  const [tip, setTip] = useState(link ? String(Number(link.tipAmount)) : '');
  const [recipientId, setRecipientId] = useState(
    link?.tipRecipient?.id ?? state.defaultTipRecipientId ?? '',
  );
  const create = useCreateRazorpayLink();
  const simulate = useSimulateRazorpayLink();
  const tipAmount = parseTip(tip);
  const total = Number(bill.totalAmount) + (tipAmount ?? 0);
  const lastLink = state.link;
  const showGenerated = Boolean(link) && !editing;

  async function generate(): Promise<void> {
    if (tipAmount === null) return;
    try {
      await create.mutateAsync({
        id: bill.id,
        input: {
          tipAmount: tipAmount.toFixed(2),
          tipRecipientUserId: tipAmount > 0 && recipientId ? recipientId : null,
        },
      });
      setEditing(false);
    } catch {
      /* The request hook shows the error. */
    }
  }

  if (showGenerated && link) {
    return (
      <GeneratedLink
        bill={bill}
        link={link}
        fake={state.provider === 'fake'}
        refreshing={refreshing}
        onRefresh={onRefresh}
        onEdit={() => setEditing(true)}
        simulating={simulate.isPending}
        onSimulate={() => void simulate.mutateAsync(bill.id).catch(() => undefined)}
      />
    );
  }

  return (
    <div className="flex flex-col gap-3.5">
      {lastLink && lastLink.status !== 'CREATED' && lastLink.status !== 'CAPTURED' && (
        <p className="rounded-md border bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
          The last payment link{' '}
          {lastLink.status === 'FAILED' ? 'failed' : 'expired or was cancelled'}. Generate a new
          one.
        </p>
      )}
      {lastLink?.status === 'CAPTURED' && lastLink.failureReason && (
        <p
          role="alert"
          className="rounded-md border border-destructive/40 px-3 py-2 text-sm text-destructive"
        >
          {lastLink.failureReason}
        </p>
      )}
      <p className="text-[13px] text-muted-foreground">
        The guest pays on their own phone with UPI, cards, netbanking or wallets. The bill closes by
        itself when Razorpay confirms.
      </p>
      <div>
        <label htmlFor="rzp-tip" className="mb-1.5 block font-medium">
          Optional tip
        </label>
        <div className="flex h-11 items-center gap-1.5 rounded-md border px-3">
          <span className="text-muted-foreground">₹</span>
          <input
            id="rzp-tip"
            inputMode="decimal"
            placeholder="0"
            value={tip}
            onChange={(event) => setTip(event.target.value)}
            aria-invalid={tipAmount === null}
            aria-describedby="rzp-tip-error"
            className="min-w-0 flex-1 border-0 bg-transparent text-sm outline-none"
          />
        </div>
        <FieldError id="rzp-tip-error">
          {tipAmount === null &&
            `Enter an amount up to ₹${RAZORPAY_MAX_TIP.toLocaleString('en-IN')}`}
        </FieldError>
        <div className="mt-2 flex flex-wrap gap-1.5" role="group" aria-label="Quick tip amounts">
          {TIP_CHIPS.map((amount) => {
            const on = tipAmount === amount;
            return (
              <Button
                key={amount}
                type="button"
                variant={on ? 'default' : 'outline'}
                className={styles.touchButton}
                aria-pressed={on}
                onClick={() => setTip(amount === 0 ? '' : String(amount))}
              >
                {amount === 0 ? 'None' : `₹${amount}`}
              </Button>
            );
          })}
        </div>
      </div>
      {(tipAmount ?? 0) > 0 && state.waiters.length > 0 && (
        <label className="flex flex-col gap-1.5 font-medium">
          Tip goes to
          <NativeSelect
            value={recipientId}
            onChange={(event) => setRecipientId(event.target.value)}
          >
            <NativeSelectOption value="">No one in particular</NativeSelectOption>
            {state.waiters.map((waiter) => (
              <NativeSelectOption key={waiter.id} value={waiter.id}>
                {waiter.name}
                {waiter.isTableCaptain ? ' (table captain)' : ''}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </label>
      )}
      <div className="flex flex-col gap-1 rounded-md border bg-muted/40 px-3.5 py-3">
        <div className="flex justify-between">
          <span className="text-muted-foreground">Bill</span>
          <span>{money(bill.totalAmount)}</span>
        </div>
        <div className="flex justify-between">
          <span className="text-muted-foreground">Tip</span>
          <span>{money(tipAmount ?? 0)}</span>
        </div>
        <div className="mt-1.5 flex items-baseline justify-between border-t pt-2">
          <b>Total to collect</b>
          <b aria-live="polite" className="text-xl">
            {money(total)}
          </b>
        </div>
      </div>
      <Button
        type="button"
        className="min-h-12"
        disabled={create.isPending || tipAmount === null}
        onClick={() => void generate()}
      >
        <QrCode aria-hidden />
        {create.isPending ? 'Generating…' : 'Generate QR & payment link'}
      </Button>
      {link && (
        <Button
          type="button"
          variant="ghost"
          className={styles.touchButton}
          onClick={() => setEditing(false)}
        >
          Back to the current QR
        </Button>
      )}
    </div>
  );
}

function GeneratedLink({
  bill,
  link,
  fake,
  refreshing,
  onRefresh,
  onEdit,
  simulating,
  onSimulate,
}: {
  bill: Bill;
  link: RazorpayLink;
  fake: boolean;
  refreshing: boolean;
  onRefresh: () => void;
  onEdit: () => void;
  simulating: boolean;
  onSimulate: () => void;
}): ReactElement {
  const [qr, setQr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [checked, setChecked] = useState(false);
  const minutesLeft = link.expiresAt
    ? Math.max(0, Math.round((Date.parse(link.expiresAt) - Date.now()) / 60_000))
    : null;

  useEffect(() => {
    if (!link.paymentLinkUrl) return;
    let cancelled = false;
    void toDataURL(link.paymentLinkUrl, { margin: 1, width: 464, errorCorrectionLevel: 'M' }).then(
      (url) => !cancelled && setQr(url),
    );
    return () => {
      cancelled = true;
    };
  }, [link.paymentLinkUrl]);
  useEffect(() => {
    if (!copied) return;
    const id = window.setTimeout(() => setCopied(false), 1800);
    return () => window.clearTimeout(id);
  }, [copied]);

  return (
    <div className="flex flex-col gap-3.5">
      <div className="flex items-center justify-between gap-2.5 rounded-md border bg-muted/40 px-3 py-2.5">
        <div className="min-w-0">
          <div className="text-xs text-muted-foreground">Collecting</div>
          <b className="text-lg">{money(link.totalAmount)}</b>{' '}
          <span className="text-xs text-muted-foreground">
            incl. {money(link.tipAmount)} tip
            {link.tipRecipient && ` for ${link.tipRecipient.name}`}
          </span>
        </div>
        <Button type="button" variant="link" className={styles.touchButton} onClick={onEdit}>
          Edit amount
        </Button>
      </div>

      <div className="flex flex-col items-center gap-2.5 rounded-md border p-4">
        {qr ? (
          // eslint-disable-next-line @next/next/no-img-element -- a generated data URL, not an asset
          <img
            src={qr}
            alt={`Razorpay payment QR code for ${money(link.totalAmount)}`}
            width={232}
            height={232}
            className="max-w-full bg-white"
          />
        ) : (
          <div className="size-[232px] animate-pulse rounded bg-muted" aria-hidden />
        )}
        <div className="text-center">
          <b>Scan with any UPI app</b>
          <div className="text-xs text-muted-foreground">
            Dynamic Razorpay QR · {money(link.totalAmount)} · Table {bill.table.tableNumber}
          </div>
        </div>
      </div>

      <div>
        <label htmlFor="rzp-link" className="mb-1.5 block font-medium">
          Payment link
        </label>
        <div className="flex gap-2">
          <Input
            id="rzp-link"
            readOnly
            value={link.paymentLinkUrl ?? ''}
            className="h-11 min-w-0 flex-1 bg-muted font-mono text-[13px]"
          />
          <Button
            type="button"
            variant="outline"
            className={styles.touchButton}
            onClick={() => {
              if (!link.paymentLinkUrl) return;
              void navigator.clipboard.writeText(link.paymentLinkUrl).then(() => setCopied(true));
            }}
          >
            {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
            {copied ? 'Copied' : 'Copy'}
          </Button>
        </div>
        <p className="mt-1.5 text-xs text-muted-foreground">
          {minutesLeft !== null
            ? `Expires in ${minutesLeft} minute${minutesLeft === 1 ? '' : 's'}. `
            : ''}
          Send it to a guest who has left the table.
        </p>
      </div>

      <div
        role="status"
        aria-live="polite"
        className="flex items-center gap-2.5 rounded-md border border-amber-200 bg-amber-50 p-3 text-amber-900 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-100"
      >
        <span className="size-2.5 flex-none animate-pulse rounded-full bg-amber-600" aria-hidden />
        <span className="flex-1 font-medium">Waiting for Razorpay confirmation…</span>
        <Button
          type="button"
          variant="link"
          className={`${styles.touchButton} text-inherit`}
          disabled={refreshing}
          onClick={() => {
            setChecked(true);
            onRefresh();
          }}
        >
          <RefreshCw className={refreshing ? 'animate-spin' : undefined} aria-hidden />
          Refresh
        </Button>
      </div>
      <p className="-mt-1.5 text-xs text-muted-foreground">
        {checked
          ? 'Checked just now, still waiting. This page also updates on its own when Razorpay confirms.'
          : 'This page updates on its own when Razorpay confirms. Refresh if it seems stuck.'}
      </p>

      {fake && (
        <div className="flex items-center gap-2.5 rounded-md border border-dashed p-3 text-xs text-muted-foreground">
          <span className="flex-1">
            Test mode (RAZORPAY_PROVIDER=fake): stands in for the guest paying.
          </span>
          <Button
            type="button"
            variant="outline"
            className={styles.touchButton}
            disabled={simulating}
            onClick={onSimulate}
          >
            {simulating ? 'Simulating…' : 'Simulate guest paid'}
          </Button>
        </div>
      )}
    </div>
  );
}

const METHOD_NAMES: Record<string, string> = {
  upi: 'UPI',
  card: 'Card',
  netbanking: 'Netbanking',
  wallet: 'Wallet',
  emi: 'EMI',
  paylater: 'Pay later',
};

function sum(payments: RazorpayLink[], key: 'baseAmount' | 'tipAmount' | 'totalAmount'): number {
  return payments.reduce((total, payment) => total + Number(payment[key]), 0);
}

/** S3: paid through Razorpay (a staff link or the guest's QR checkout, one or more shares). */
export function RazorpayPaidPanel({
  bill,
  payments,
}: {
  bill: Bill;
  payments: RazorpayLink[];
}): ReactElement {
  const latest = payments[payments.length - 1];
  const single = payments.length === 1 ? payments[0] : undefined;
  const recipients = [
    ...new Set(
      payments.flatMap((payment) => (payment.tipRecipient ? [payment.tipRecipient.name] : [])),
    ),
  ];
  const methods = [
    ...new Set(
      payments.flatMap((payment) =>
        payment.method ? [METHOD_NAMES[payment.method] ?? payment.method] : [],
      ),
    ),
  ];
  const time = latest?.capturedAt
    ? new Date(latest.capturedAt).toLocaleTimeString(undefined, {
        timeZone: bill.timezone,
        hour: 'numeric',
        minute: '2-digit',
      })
    : null;
  const reference = single
    ? single.razorpayPaymentId && ` · ${single.razorpayPaymentId}`
    : ` · ${payments.length} payments`;
  return (
    <section
      aria-label="Payment received"
      className="flex flex-col gap-3 rounded-md border border-green-200 bg-green-50 p-5 text-green-950 dark:border-green-900 dark:bg-green-950 dark:text-green-50"
    >
      <h2 className="text-base font-semibold">Payment received</h2>
      <span className="inline-flex min-h-[30px] items-center gap-1.5 self-start break-all rounded-full bg-green-100 px-3 py-1 text-[13px] font-semibold dark:bg-green-900">
        <Check className="size-4 flex-none" strokeWidth={2.5} aria-hidden />
        Paid via Razorpay{reference}
      </span>
      <dl className="m-0 grid grid-cols-[1fr_auto] gap-y-1.5 text-sm">
        <dt className="opacity-80">Bill</dt>
        <dd className="m-0 text-right">{money(sum(payments, 'baseAmount'))}</dd>
        <dt className="opacity-80">Tip{recipients.length > 0 && ` · ${recipients.join(', ')}`}</dt>
        <dd className="m-0 text-right">{money(sum(payments, 'tipAmount'))}</dd>
        <dt className="mt-1 border-t border-green-200 pt-2 font-semibold dark:border-green-800">
          Collected
        </dt>
        <dd className="m-0 mt-1 border-t border-green-200 pt-2 text-right font-semibold dark:border-green-800">
          {money(sum(payments, 'totalAmount'))}
        </dd>
        <dt className="opacity-80">Method</dt>
        <dd className="m-0 text-right">
          {[methods.length > 0 ? methods.join(', ') : 'Razorpay', time].filter(Boolean).join(' · ')}
        </dd>
      </dl>
      <p className="m-0 text-xs opacity-80">
        Confirmed by Razorpay webhook. Method and reference also appear on the invoice.
      </p>
    </section>
  );
}
