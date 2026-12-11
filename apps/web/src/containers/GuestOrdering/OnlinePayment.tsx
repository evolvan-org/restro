'use client';

import type {
  QrGuestBill,
  QrPaymentOptionsResponse,
  QrShare,
  RazorpayLink,
} from '@rms/api-contract';
import {
  AlertCircle,
  AlertTriangle,
  Banknote,
  Check,
  Download,
  LoaderCircle,
  Lock,
  QrCode,
  ShieldCheck,
} from 'lucide-react';
import { toDataURL } from 'qrcode';
import { type ReactElement, useEffect, useState } from 'react';

import { formatClockTime, formatRupees } from '@/lib/qr';

import { guestErrorMessage, useRazorpayShareLink, useSimulateShareLink } from './api';

/** Lets the paid screen show a Razorpay QR for shares still open (online payment is on). */
export type ShareQrAccess = { token: string; secret: string | null; fake: boolean };

/** A tip choice on the guest checkout (REST-121): none, a preset (₹) or a custom amount. */
export type TipChoice = 'none' | 'custom' | number;

export type TipState = {
  choice: TipChoice;
  custom: string;
  recipientId: string;
};

export function initialTip(options: QrPaymentOptionsResponse | undefined): TipState {
  return { choice: 'none', custom: '', recipientId: options?.defaultWaiterId ?? '' };
}

export function tipValue(tip: TipState, maxTip: number): number {
  if (tip.choice === 'none') return 0;
  if (tip.choice === 'custom')
    return Math.min(maxTip, Math.max(0, Math.floor(Number(tip.custom) || 0)));
  return tip.choice;
}

/** What happened to the last online attempt; drives the alert and the button labels. */
export type CheckoutNotice = 'failed' | 'cancelled' | null;

/** G1/G2: "Add a tip" card, totals and the pay buttons. */
export function TipCheckout({
  options,
  tip,
  onTipChange,
  base,
  shareLabel,
  notice,
  busy,
  canPay,
  onPayOnline,
  onPayAtTable,
  onSplit,
}: {
  options: QrPaymentOptionsResponse;
  tip: TipState;
  onTipChange: (next: TipState) => void;
  base: number;
  shareLabel: string;
  notice: CheckoutNotice;
  busy: boolean;
  canPay: boolean;
  onPayOnline: () => void;
  onPayAtTable: () => void;
  onSplit?: () => void;
}): ReactElement {
  const tipAmount = tipValue(tip, options.maxTip);
  const total = base + tipAmount;
  const retry = notice !== null;
  const chips: { id: TipChoice; label: string }[] = [
    { id: 'none', label: 'No tip' },
    ...options.tipPresets.map((amount) => ({ id: amount, label: formatRupees(amount) })),
    { id: 'custom', label: 'Custom' },
  ];
  const showWaiter = tipAmount > 0 && options.waiters.length > 0;
  return (
    <>
      <div className="gc" style={{ margin: '0 16px', padding: 16 }}>
        <div className="row" style={{ alignItems: 'baseline', justifyContent: 'space-between' }}>
          <b style={{ fontSize: 16 }}>Add a tip</b>
          <span className="gm" style={{ fontSize: 13 }}>
            Optional
          </span>
        </div>
        <div
          className="row"
          style={{ flexWrap: 'wrap', gap: 8, marginTop: 12 }}
          role="group"
          aria-label="Tip amount"
        >
          {chips.map((chip) => (
            <button
              key={String(chip.id)}
              type="button"
              className={`gtab${tip.choice === chip.id ? ' on' : ''}`}
              aria-pressed={tip.choice === chip.id}
              onClick={() => onTipChange({ ...tip, choice: chip.id })}
            >
              {chip.label}
            </button>
          ))}
        </div>
        {tip.choice === 'custom' && (
          <label
            className="gin"
            style={{ marginTop: 12, boxShadow: 'inset 0 0 0 1.5px var(--brand)' }}
          >
            <span className="b7">₹</span>
            <input
              inputMode="numeric"
              placeholder="Enter tip amount"
              aria-label="Custom tip amount in rupees"
              value={tip.custom}
              onChange={(event) =>
                onTipChange({ ...tip, custom: event.target.value.replace(/\D/g, '').slice(0, 5) })
              }
              style={{ fontSize: 16 }}
            />
            <span style={{ fontSize: 12 }}>max {formatRupees(options.maxTip)}</span>
          </label>
        )}
        {showWaiter && (
          <label className="col" style={{ marginTop: 12, gap: 6 }}>
            <span className="gm" style={{ fontSize: 13, fontWeight: 700 }}>
              Tip goes to
            </span>
            <select
              className="gfield"
              style={{ minHeight: 48, padding: '0 12px' }}
              value={tip.recipientId}
              onChange={(event) => onTipChange({ ...tip, recipientId: event.target.value })}
            >
              <option value="">Whole team (no one in particular)</option>
              {options.waiters.map((waiter) => (
                <option key={waiter.id} value={waiter.id}>
                  {waiter.name}
                  {waiter.isTableCaptain ? ' · your server' : ''}
                </option>
              ))}
            </select>
          </label>
        )}
        <div
          className="col"
          style={{ gap: 6, marginTop: 14, paddingTop: 12, borderTop: '1px dashed #CBB9A6' }}
        >
          <Line label={shareLabel} value={formatRupees(base)} />
          <Line label="Tip" value={formatRupees(tipAmount)} />
          <div
            className="row"
            style={{ justifyContent: 'space-between', alignItems: 'baseline', marginTop: 4 }}
          >
            <b style={{ fontSize: 16 }}>Total to pay</b>
            <b className="fr" aria-live="polite" style={{ fontSize: 28, color: 'var(--brand)' }}>
              {formatRupees(total)}
            </b>
          </div>
        </div>
      </div>
      <div className="col" style={{ gap: 10, padding: 16 }}>
        <button
          type="button"
          className="gb"
          style={{ minHeight: 64, gap: 12, padding: '8px 16px' }}
          disabled={busy || !canPay}
          onClick={onPayOnline}
        >
          {busy ? (
            <LoaderCircle size={24} className="animate-spin" aria-hidden />
          ) : (
            <ShieldCheck size={24} aria-hidden style={{ flex: 'none' }} />
          )}
          <span className="col" style={{ alignItems: 'flex-start', textAlign: 'left' }}>
            <b style={{ fontSize: 17 }}>
              {retry
                ? `Try again · Pay ${formatRupees(total)}`
                : `Pay ${formatRupees(total)} online`}
            </b>
            <span style={{ fontSize: 12, fontWeight: 500 }}>
              UPI · Cards · Netbanking · Wallets via Razorpay
            </span>
          </span>
        </button>
        <button type="button" className="gb o" disabled={busy || !canPay} onClick={onPayAtTable}>
          <Banknote size={20} aria-hidden />
          {retry ? 'Switch to cash at table' : 'Pay cash / card at table'}
        </button>
        {onSplit && (
          <button
            type="button"
            onClick={onSplit}
            style={{
              minHeight: 44,
              color: 'var(--brand)',
              fontWeight: 700,
              textDecoration: 'underline',
              textUnderlineOffset: 3,
            }}
          >
            Split the bill instead
          </button>
        )}
        <p
          className="gm row"
          style={{ justifyContent: 'center', gap: 6, fontSize: 12, marginTop: 2 }}
        >
          <Lock size={13} aria-hidden /> Payments secured by Razorpay
        </p>
      </div>
    </>
  );
}

/** G4/G5 banners above the checkout. */
export function CheckoutAlert({ notice }: { notice: CheckoutNotice }): ReactElement | null {
  if (notice === 'failed')
    return (
      <div
        role="alert"
        className="row"
        style={{
          margin: '0 16px 14px',
          gap: 12,
          padding: 14,
          borderRadius: 14,
          background: 'var(--qs-rj-b)',
          color: 'var(--qs-rj-f)',
          alignItems: 'flex-start',
        }}
      >
        <AlertCircle size={22} aria-hidden style={{ flex: 'none', marginTop: 1 }} />
        <div style={{ fontSize: 14 }}>
          <b>Payment failed.</b> Your bank or UPI app didn’t complete the payment. If any amount was
          debited, your bank usually refunds it within 5–7 working days. Try again or pay at the
          table.
        </div>
      </div>
    );
  if (notice === 'cancelled')
    return (
      <div
        role="alert"
        className="row"
        style={{
          margin: '0 16px 14px',
          gap: 12,
          padding: 14,
          borderRadius: 14,
          background: 'var(--qs-aw-b)',
          color: 'var(--qs-aw-f)',
          alignItems: 'flex-start',
        }}
      >
        <AlertTriangle size={22} aria-hidden style={{ flex: 'none', marginTop: 1 }} />
        <div style={{ fontSize: 14 }}>
          <b>Payment cancelled.</b> You closed checkout before paying, so nothing was charged. Pick
          up where you left off, or pay at the table.
        </div>
      </div>
    );
  return null;
}

export type Attempt = { base: number; tip: number; shareLabel: string; mode: 'bill' | 'split' };

/** G3: waiting for Razorpay confirmation. */
export function VerifyingView({ attempt }: { attempt: Attempt }): ReactElement {
  return (
    <div>
      <div className="row" style={{ height: 56, justifyContent: 'center' }}>
        <h1 className="fr" style={{ fontSize: 19 }}>
          Payment
        </h1>
      </div>
      <div
        className="col"
        style={{ alignItems: 'center', textAlign: 'center', gap: 14, padding: '90px 28px 0' }}
        role="status"
        aria-live="polite"
      >
        <div
          style={{
            width: 112,
            height: 112,
            borderRadius: '50%',
            background: 'var(--bs)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: 'var(--brand)',
          }}
          aria-hidden
        >
          <LoaderCircle size={56} className="animate-spin" />
        </div>
        <h2 className="fr" style={{ fontSize: 26 }}>
          Verifying payment…
        </h2>
        <p className="gm" style={{ fontSize: 16 }}>
          Confirming {formatRupees(attempt.base + attempt.tip)} with Razorpay. Please keep this page
          open. It usually takes a few seconds.
        </p>
      </div>
      <div className="gc" style={{ margin: '28px 16px 0', padding: '12px 16px', fontSize: 14 }}>
        <Line label={attempt.shareLabel} value={formatRupees(attempt.base)} pad />
        <Line label="Tip" value={formatRupees(attempt.tip)} pad />
        <div
          className="row"
          style={{
            justifyContent: 'space-between',
            borderTop: '1px dashed #CBB9A6',
            marginTop: 4,
            paddingTop: 8,
          }}
        >
          <b>Total</b>
          <b>{formatRupees(attempt.base + attempt.tip)}</b>
        </div>
      </div>
    </div>
  );
}

function methodLabel(share: QrShare): string {
  switch (share.paymentMethod) {
    case 'RAZORPAY':
      return 'Razorpay';
    case 'UPI':
      return 'UPI';
    case 'CARD':
      return 'Card at table';
    default:
      return 'Cash at table';
  }
}

/**
 * G6 (your share paid, tablemates still owe) and the online details on G7 (all paid): your
 * share, tip, Razorpay reference and the table's share progress.
 */
export function PaidOnlineSummary({
  bill,
  share,
  restaurantName,
  tableNumber,
  allPaid,
  onBack,
  shareQr,
}: {
  bill: QrGuestBill;
  share: QrShare;
  restaurantName: string;
  tableNumber: string;
  allPaid: boolean;
  onBack?: () => void;
  /** Set when online payment is on: unpaid shares get a "Show QR" to pay them by Razorpay. */
  shareQr?: ShareQrAccess;
}): ReactElement {
  const [qrShareId, setQrShareId] = useState<string | null>(null);
  const qrShare = bill.shares.find((s) => s.id === qrShareId) ?? null;
  const base = Number(share.paidAmount ?? share.amount);
  const tip = Number(share.tipAmount);
  const paidShares = bill.shares.filter((s) => s.status === 'PAID');
  const waitingOn = bill.shares.filter((s) => s.status !== 'PAID').map((s) => s.label);
  const showShares = bill.shares.length > 1;
  const percent = Math.min(
    100,
    Math.round((Number(bill.paid) / Math.max(1, Number(bill.payable))) * 100),
  );
  const mode = bill.splitMode === 'FULL' || bill.shares.length === 1 ? 'bill' : 'split';

  function downloadReceipt(): void {
    const lines = [
      restaurantName,
      `Table ${tableNumber} · ${new Date().toLocaleString('en-IN')}`,
      '',
      `${mode === 'bill' ? 'Bill total' : 'Your share'}`.padEnd(28) + formatRupees(base),
      'Tip'.padEnd(28) + formatRupees(tip),
      ...(share.tipRecipientName ? [`  to ${share.tipRecipientName}`] : []),
      'Total paid'.padEnd(28) + formatRupees(base + tip),
      ...(share.razorpayPaymentId ? [`Razorpay ref ${share.razorpayPaymentId}`] : []),
      ...(share.paidAt ? [`Paid at ${formatClockTime(share.paidAt)}`] : []),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `receipt-table-${tableNumber}.txt`;
    link.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div style={{ paddingBottom: 28 }}>
      <div
        className="col"
        style={{ alignItems: 'center', textAlign: 'center', gap: 12, padding: '56px 28px 0' }}
      >
        <div
          className="qr-pop"
          style={{
            width: 88,
            height: 88,
            borderRadius: '50%',
            background: 'var(--qs-rd)',
            color: '#fff',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
          aria-hidden
        >
          <Check size={48} strokeWidth={3} />
        </div>
        <h1 className="fr" style={{ fontSize: 30, lineHeight: 1.1 }}>
          {allPaid ? 'All paid. Thank you!' : 'Your share is paid'}
        </h1>
        {share.paymentMethod === 'RAZORPAY' && (
          <span
            className="row"
            style={{
              gap: 7,
              height: 30,
              padding: '0 13px 0 10px',
              borderRadius: 999,
              background: 'var(--qs-rd-b)',
              color: 'var(--qs-rd-f)',
              fontWeight: 600,
              fontSize: 14,
            }}
          >
            <Check size={16} strokeWidth={2.5} aria-hidden /> Paid via Razorpay
          </span>
        )}
        <p className="gm" style={{ fontSize: 15 }}>
          {allPaid
            ? `Table ${tableNumber} is settled. We hope you enjoyed your meal at ${restaurantName}.`
            : `Thanks, ${share.label}. ${waitingOn.length === 1 ? 'One share' : `${waitingOn.length} shares`} at Table ${tableNumber} ${waitingOn.length === 1 ? 'is' : 'are'} still open.`}
        </p>
      </div>
      <div className="gc" style={{ margin: '22px 16px 0', padding: '6px 16px' }}>
        <DetailRow
          label={mode === 'bill' ? 'Bill total' : 'Your share'}
          value={formatRupees(base)}
        />
        <DetailRow
          label={share.tipRecipientName ? `Tip · ${share.tipRecipientName}` : 'Tip'}
          value={formatRupees(tip)}
        />
        <DetailRow
          label={<b>Total paid</b>}
          value={<b style={{ fontSize: 20 }}>{formatRupees(base + tip)}</b>}
        />
        {share.razorpayPaymentId && (
          <DetailRow
            label="Razorpay ref"
            value={
              <span
                style={{
                  fontFamily: 'ui-monospace, Menlo, monospace',
                  fontSize: 13,
                  wordBreak: 'break-all',
                }}
              >
                {share.razorpayPaymentId}
              </span>
            }
          />
        )}
        {share.paidAt && (
          <DetailRow
            label="Paid at"
            value={`${formatClockTime(share.paidAt)} · ${methodLabel(share)}`}
            last
          />
        )}
      </div>
      {showShares && (
        <div className="gc" style={{ margin: '14px 16px 0', padding: '14px 16px' }}>
          <div className="row" style={{ justifyContent: 'space-between', alignItems: 'baseline' }}>
            <b>
              Table {tableNumber} · {paidShares.length} of {bill.shares.length} shares paid
            </b>
            <span className="gm" style={{ fontSize: 13 }}>
              {formatRupees(bill.paid)} of {formatRupees(bill.payable)}
            </span>
          </div>
          <div
            role="progressbar"
            aria-label="Shares paid"
            aria-valuemin={0}
            aria-valuemax={bill.shares.length}
            aria-valuenow={paidShares.length}
            style={{
              height: 8,
              borderRadius: 4,
              background: 'var(--gl)',
              marginTop: 10,
              overflow: 'hidden',
            }}
          >
            <div
              style={{
                height: '100%',
                width: `${percent}%`,
                borderRadius: 4,
                background: 'var(--qs-rd)',
              }}
            />
          </div>
          <div className="col" style={{ marginTop: 6 }}>
            {bill.shares.map((s) => (
              <div
                key={s.id}
                className="row"
                style={{ gap: 12, padding: '10px 0', borderBottom: '1px solid var(--gl)' }}
              >
                <div
                  aria-hidden
                  style={{
                    width: 40,
                    height: 40,
                    borderRadius: '50%',
                    flex: 'none',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontWeight: 700,
                    background: s.isMine ? 'var(--brand)' : 'var(--bs)',
                    color: s.isMine ? '#fff' : 'var(--brand)',
                  }}
                >
                  {s.isMine ? 'Y' : (s.label[0] ?? '?').toUpperCase()}
                </div>
                <div className="col" style={{ flex: 1, minWidth: 0 }}>
                  <b>{s.isMine ? `${s.label} (you)` : s.label}</b>
                  <span className="gm" style={{ fontSize: 13 }}>
                    {s.status === 'PAID' && s.paidAt
                      ? `${methodLabel(s)} · ${formatClockTime(s.paidAt)}`
                      : 'Not paid yet'}
                  </span>
                </div>
                <div className="col" style={{ alignItems: 'flex-end', gap: 4 }}>
                  <b>{formatRupees(Number(s.paidAmount ?? s.amount) + Number(s.tipAmount))}</b>
                  <span
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      height: 22,
                      padding: '0 9px',
                      borderRadius: 999,
                      fontSize: 11,
                      fontWeight: 600,
                      background: s.status === 'PAID' ? 'var(--qs-rd-b)' : 'var(--qs-aw-b)',
                      color: s.status === 'PAID' ? 'var(--qs-rd-f)' : 'var(--qs-aw-f)',
                    }}
                  >
                    {s.status === 'PAID' ? 'Paid' : 'Unpaid'}
                  </span>
                  {shareQr && !allPaid && s.status !== 'PAID' && (
                    <button
                      type="button"
                      className="row"
                      style={{
                        gap: 5,
                        marginTop: 2,
                        fontSize: 13,
                        fontWeight: 600,
                        color: 'var(--brand)',
                      }}
                      onClick={() => setQrShareId(s.id)}
                    >
                      <QrCode size={15} aria-hidden /> Show QR
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
          {!allPaid && waitingOn.length > 0 && (
            <p className="gm row" style={{ marginTop: 12, gap: 8, fontSize: 13 }}>
              <LoaderCircle size={16} className="animate-spin" aria-hidden />
              Waiting on {joinNames(waitingOn)}. This updates when they pay.
            </p>
          )}
        </div>
      )}
      <div className="col" style={{ gap: 10, padding: '18px 16px 0' }}>
        <button type="button" className="gb o" onClick={downloadReceipt}>
          <Download size={20} aria-hidden /> Download receipt
        </button>
        {onBack && !allPaid && (
          <button type="button" className="gb o s" onClick={onBack}>
            Back to my order
          </button>
        )}
        <p className="gm" style={{ textAlign: 'center', fontSize: 13, marginTop: 6 }}>
          {allPaid
            ? 'You can close this page.'
            : 'Your receipt covers your share and tip. You can close this page.'}
        </p>
      </div>
      {shareQr && qrShare && (
        <ShareQrSheet
          key={qrShare.id}
          access={shareQr}
          share={qrShare}
          tableNumber={tableNumber}
          onClose={() => setQrShareId(null)}
        />
      )}
    </div>
  );
}

/**
 * A Razorpay payment QR for one unpaid share, for the tablemate it belongs to (or anyone) to scan
 * with a UPI app. The share is marked paid when Razorpay confirms; this sheet follows the live bill,
 * so it turns to "Paid" on its own. "Check payment" asks Razorpay directly in case that is slow.
 */
function ShareQrSheet({
  access,
  share,
  tableNumber,
  onClose,
}: {
  access: ShareQrAccess;
  share: QrShare;
  tableNumber: string;
  onClose: () => void;
}): ReactElement {
  const create = useRazorpayShareLink(access.token, access.secret);
  const simulate = useSimulateShareLink(access.token, access.secret);
  const [link, setLink] = useState<RazorpayLink | null>(null);
  const [image, setImage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const paid = share.status === 'PAID' || link?.status === 'CAPTURED';
  const expired = link?.expiresAt ? new Date(link.expiresAt).getTime() <= Date.now() : false;
  const { mutate } = create;

  function load(): void {
    setError(null);
    mutate(
      { shareId: share.id },
      {
        onSuccess: setLink,
        onError: (err) => setError(guestErrorMessage(err, 'We couldn’t make the QR. Try again.')),
      },
    );
  }

  useEffect(() => {
    mutate(
      { shareId: share.id },
      {
        onSuccess: setLink,
        onError: (err) => setError(guestErrorMessage(err, 'We couldn’t make the QR. Try again.')),
      },
    );
  }, [mutate, share.id]);

  useEffect(() => {
    if (!link?.paymentLinkUrl) return;
    let cancelled = false;
    void toDataURL(link.paymentLinkUrl, { margin: 1, width: 480, errorCorrectionLevel: 'M' }).then(
      (url) => !cancelled && setImage(url),
    );
    return () => {
      cancelled = true;
    };
  }, [link?.paymentLinkUrl]);

  const amount = Number(share.amount);

  return (
    <>
      <div className="scrim" onClick={onClose} aria-hidden />
      <div className="sheet" role="dialog" aria-modal="true" aria-labelledby="share-qr-title">
        <div className="col" style={{ padding: '18px 20px 22px', gap: 12, alignItems: 'center' }}>
          <h2 id="share-qr-title" className="fr" style={{ fontSize: 20, textAlign: 'center' }}>
            {paid ? `${share.label} has paid` : `${share.label} · ${formatRupees(amount)}`}
          </h2>
          {paid ? (
            <>
              <div
                aria-hidden
                style={{
                  width: 72,
                  height: 72,
                  borderRadius: '50%',
                  background: 'var(--qs-rd)',
                  color: '#fff',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Check size={40} strokeWidth={3} />
              </div>
              <p className="gm" style={{ fontSize: 14, textAlign: 'center' }}>
                Paid via Razorpay. Table {tableNumber}’s bill updates for everyone.
              </p>
            </>
          ) : error ? (
            <p
              role="alert"
              className="row"
              style={{ gap: 8, color: 'var(--qs-rj-f)', fontSize: 14 }}
            >
              <AlertCircle size={18} aria-hidden /> {error}
            </p>
          ) : !image || create.isPending ? (
            <div
              className="qr-skeleton"
              style={{ width: 240, height: 240, borderRadius: 12 }}
              aria-label="Making the QR"
            />
          ) : (
            <>
              {/* eslint-disable-next-line @next/next/no-img-element -- a data: URL, not an asset */}
              <img
                src={image}
                alt={`Razorpay QR to pay ${formatRupees(amount)} for ${share.label}`}
                width={240}
                height={240}
                style={{ borderRadius: 12, background: '#fff', opacity: expired ? 0.25 : 1 }}
              />
              <p className="gm" style={{ fontSize: 14, textAlign: 'center' }}>
                {expired
                  ? 'This QR has expired. Make a new one.'
                  : `Scan with any UPI app to pay ${share.label}’s share.${
                      link?.expiresAt ? ` Valid until ${formatClockTime(link.expiresAt)}.` : ''
                    }`}
              </p>
            </>
          )}
          {!paid && (
            <button
              type="button"
              className="gb"
              style={{ width: '100%' }}
              disabled={create.isPending}
              onClick={load}
            >
              {create.isPending ? (
                <LoaderCircle size={18} className="animate-spin" aria-hidden />
              ) : expired || error ? (
                'Make a new QR'
              ) : (
                'Check payment'
              )}
            </button>
          )}
          {!paid && access.fake && link && !expired && (
            <button
              type="button"
              className="gb o"
              style={{ width: '100%' }}
              disabled={simulate.isPending}
              onClick={() => simulate.mutate({ shareId: share.id })}
            >
              Test mode: simulate a scan and payment
            </button>
          )}
          <button type="button" className="gb o s" style={{ width: '100%' }} onClick={onClose}>
            {paid ? 'Done' : 'Close'}
          </button>
        </div>
      </div>
    </>
  );
}

/** Fake mode only (local dev, CI): stands in for Razorpay Checkout. */
export function FakeCheckoutSheet({
  amount,
  onOutcome,
}: {
  amount: number;
  onOutcome: (outcome: 'success' | 'failed' | 'cancelled') => void;
}): ReactElement {
  return (
    <>
      <div className="scrim" onClick={() => onOutcome('cancelled')} aria-hidden />
      <div className="sheet" role="dialog" aria-modal="true" aria-labelledby="fake-checkout-title">
        <div className="col" style={{ padding: '18px 20px 22px', gap: 12 }}>
          <h2 id="fake-checkout-title" className="fr" style={{ fontSize: 20 }}>
            Test checkout · {formatRupees(amount)}
          </h2>
          <p className="gm" style={{ fontSize: 14 }}>
            Razorpay is in test (fake) mode. Choose how this payment ends.
          </p>
          <button type="button" className="gb" onClick={() => onOutcome('success')}>
            Pay successfully
          </button>
          <button type="button" className="gb o" onClick={() => onOutcome('failed')}>
            Fail the payment
          </button>
          <button type="button" className="gb o s" onClick={() => onOutcome('cancelled')}>
            Close checkout
          </button>
        </div>
      </div>
    </>
  );
}

function joinNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}

function Line({
  label,
  value,
  pad,
}: {
  label: string;
  value: string;
  pad?: boolean;
}): ReactElement {
  return (
    <div
      className="row"
      style={{ justifyContent: 'space-between', padding: pad ? '4px 0' : undefined }}
    >
      <span className="gm">{label}</span>
      <span>{value}</span>
    </div>
  );
}

function DetailRow({
  label,
  value,
  last,
}: {
  label: ReactElement | string;
  value: ReactElement | string;
  last?: boolean;
}): ReactElement {
  return (
    <div
      className="row"
      style={{
        justifyContent: 'space-between',
        gap: 12,
        padding: '10px 0',
        borderBottom: last ? undefined : '1px solid var(--gl)',
      }}
    >
      <span className="gm" style={{ whiteSpace: 'nowrap' }}>
        {label}
      </span>
      <span style={{ textAlign: 'right' }}>{value}</span>
    </div>
  );
}
