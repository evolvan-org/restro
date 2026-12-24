'use client';

import type { BillPrint } from '@rms/api-contract';
import { Permission } from '@rms/permissions';
import { formatTableLabel } from '@rms/shared';
import { ArrowLeft, Mail, Printer } from 'lucide-react';
import Link from 'next/link';
import { type ReactElement, useEffect, useState } from 'react';

import RestaurantLogo from '@/components/RestaurantLogo';
import ThermalPrint from '@/components/ThermalPrint';
import { Button } from '@/components/ui/button';
import usePermissionGuard from '@/hooks/auth/usePermissionGuard';
import usePermissions from '@/hooks/auth/usePermissions';
import { useManagerApprovalRetry } from '@/hooks/billing/useManagerApprovalRetry';
import { useBillInvoice, useRecordBillPrint } from '@/services/api/requests/bills';

import layout from './billing.module.css';
import styles from './invoice.module.css';
import LineItems from './LineItems';
import { withBillingReturnTo } from './navigation';
import QueryState from './QueryState';
import SendReceiptDialog from './SendReceiptDialog';

const METHOD_NAME: Record<string, string> = {
  CASH: 'Cash',
  CARD: 'Card',
  UPI: 'UPI',
  RAZORPAY: 'Razorpay (online)',
};

const REPRINT_NOTICE = 'This bill was printed before. The next print is marked DUPLICATE.';

export default function Invoice({
  id,
  returnTo,
}: {
  id: string;
  returnTo?: string;
}): ReactElement | null {
  const allowed = usePermissionGuard([Permission.BILL_READ]);
  const query = useBillInvoice(id, allowed);
  const { mutateAsync: recordPrint, isPending: recording } = useRecordBillPrint();
  const { run, dialog } = useManagerApprovalRetry();
  // The server's verdict for the print in progress (REST-134); cleared once the dialog closes.
  const [print, setPrint] = useState<BillPrint | null>(null);
  const [sendReceiptOpen, setSendReceiptOpen] = useState(false);
  const { can } = usePermissions();

  useEffect(() => {
    if (!print) return;
    const clear = (): void => setPrint(null);
    window.addEventListener('afterprint', clear, { once: true });
    window.print();
    return () => window.removeEventListener('afterprint', clear);
  }, [print]);

  if (!allowed) return null;
  const invoice = query.data;
  const bill = invoice?.bill;
  const reprintNotice = bill?.status === 'PAID' && bill.printCount >= 1 ? REPRINT_NOTICE : null;
  // Ctrl+P would skip the server's reprint gate, so a paid invoice prints only once it's recorded.
  const printBlocked = bill?.status === 'PAID' && !print;

  function printInvoice(): void {
    void run({
      title: 'Manager approval',
      summary: `Reprint ${bill?.billNumber ?? 'this bill'}. It will be marked DUPLICATE.`,
      send: (approval) =>
        recordPrint({ id, input: { channel: 'A4', ...(approval && { approval }) } }),
      onDone: setPrint,
    });
  }
  return (
    <div className={`${layout.screen} ${styles.screen}`}>
      <div className={styles.content}>
        <div className={styles.controls}>
          <Link href={withBillingReturnTo(`/billing/${id}`, returnTo)} className={layout.backLink}>
            <ArrowLeft className="size-4" aria-hidden /> Back to bill
          </Link>
          <Button
            className={layout.touchButton}
            disabled={!invoice || query.isError || query.isFetching || recording}
            onClick={printInvoice}
          >
            <Printer aria-hidden /> Print invoice
          </Button>
          {invoice && !query.isError && (
            <ThermalPrint id={id} kind="receipt" reprintNotice={reprintNotice} />
          )}
          {bill?.status === 'PAID' && can(Permission.PAYMENT_WRITE) && (
            <Button
              variant="outline"
              className={layout.touchButton}
              onClick={() => setSendReceiptOpen(true)}
            >
              <Mail aria-hidden /> Send receipt
            </Button>
          )}
          {reprintNotice && <p className="w-full text-sm text-muted-foreground">{reprintNotice}</p>}
        </div>
        {dialog}
        {sendReceiptOpen && bill && (
          <SendReceiptDialog
            billId={bill.id}
            billNumber={bill.billNumber}
            printCount={bill.printCount}
            onClose={() => setSendReceiptOpen(false)}
          />
        )}
        <QueryState
          pending={query.isPending}
          error={query.error}
          retry={() => void query.refetch()}
        />
        {printBlocked && (
          <p className={styles.printBlockedNotice}>
            Use the Print invoice button to print this paid bill.
          </p>
        )}
        {invoice && bill && !query.isError && (
          <article
            className={styles.invoice}
            aria-label="Invoice"
            data-print-blocked={printBlocked || undefined}
          >
            {print?.copy === 'DUPLICATE' && (
              <div className={styles.watermark} aria-hidden>
                DUPLICATE
              </div>
            )}
            <header className="space-y-2 border-b pb-6">
              {print?.copy === 'DUPLICATE' && (
                <p className={styles.duplicateBanner}>
                  DUPLICATE / REPRINT · Reprint no. {print.printCount - 1}
                </p>
              )}
              <RestaurantLogo className="size-14 object-contain" />
              <h1 className="break-words text-2xl font-semibold">{invoice.restaurant.name}</h1>
              {invoice.restaurant.address && (
                <p className="break-words whitespace-pre-line text-sm">
                  {invoice.restaurant.address}
                </p>
              )}
              {invoice.restaurant.gstNumber && (
                <p className="text-sm">GSTIN: {invoice.restaurant.gstNumber}</p>
              )}
              <h2 className="pt-3 text-lg font-semibold">
                {bill.status === 'PAID' ? 'Tax invoice — paid' : 'Proforma — unpaid'}
              </h2>
              <p className="text-sm">
                {bill.billNumber} ·{' '}
                {new Date(bill.generatedAt).toLocaleString(undefined, { timeZone: bill.timezone })}
              </p>
              <p className="break-words text-sm">
                Table {formatTableLabel(bill.table.tableNumber, bill.table.mergedTableNumbers)} ·
                Order {bill.orderId}
              </p>
            </header>
            <div className="my-6">
              <LineItems lines={bill.lines} />
            </div>
            <dl className={`${layout.totals} ${styles.totals}`}>
              <dt>Subtotal</dt>
              <dd className="text-right">{bill.subtotal}</dd>
              {bill.compAmount !== '0.00' && (
                <>
                  <dt>Complimentary</dt>
                  <dd className="text-right">{bill.compAmount}</dd>
                </>
              )}
              <dt>Discount</dt>
              <dd className="text-right">{bill.discountAmount}</dd>
              {bill.gstAmount !== '0.00' && (
                <>
                  <dt>CGST ({invoice.cgst.rate}%)</dt>
                  <dd className="text-right">{invoice.cgst.amount}</dd>
                  <dt>SGST ({invoice.sgst.rate}%)</dt>
                  <dd className="text-right">{invoice.sgst.amount}</dd>
                </>
              )}
              {invoice.vat && (
                <>
                  <dt>VAT ({invoice.vat.rate}%)</dt>
                  <dd className="text-right">{invoice.vat.amount}</dd>
                </>
              )}
              {invoice.serviceCharge && (
                <>
                  <dt>Service charge (optional) ({invoice.serviceCharge.rate}%)</dt>
                  <dd className="text-right">{invoice.serviceCharge.amount}</dd>
                </>
              )}
              <dt className={layout.totalLabel}>Total</dt>
              <dd className={layout.totalValue}>
                {bill.currency} {bill.totalAmount}
              </dd>
            </dl>
            {bill.status === 'PAID' && (
              <footer className="mt-8 border-t pt-4 text-sm">
                {invoice.payment && invoice.payment.tipAmount !== '0.00' && (
                  <>
                    <p>
                      Tip: {bill.currency} {invoice.payment.tipAmount}
                    </p>
                    {invoice.payment.tipBreakdown?.length ? (
                      <ul aria-label="Tips by waiter" className="mb-1 space-y-0.5 pl-4">
                        {invoice.payment.tipBreakdown.map((tip, index) => (
                          <li key={tip.qrShareId ?? `${tip.userId ?? 'team'}-${index}`}>
                            {bill.currency} {tip.amount} to {tip.name ?? 'the team'}
                          </li>
                        ))}
                      </ul>
                    ) : null}
                    <p>
                      Total received: {bill.currency} {invoice.payment.amount}
                    </p>
                  </>
                )}
                {invoice.payment?.tenders?.length ? (
                  <ul aria-label="Payments received" className="space-y-1">
                    {invoice.payment.tenders.map((tender, index) => (
                      <li
                        className="break-words"
                        key={tender.qrShareId ?? `${tender.method}-${index}`}
                      >
                        {METHOD_NAME[tender.method] ?? tender.method} {bill.currency}{' '}
                        {tender.amount}
                        {tender.tipAmount && ` (incl. ${tender.tipAmount} tip)`}
                        {tender.referenceNumber && ` · ${tender.referenceNumber}`}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <>
                    <p>
                      Paid
                      {invoice.payment &&
                        ` by ${METHOD_NAME[invoice.payment.method] ?? invoice.payment.method}`}
                    </p>
                    {invoice.payment?.referenceNumber && (
                      <p className="break-all">
                        {invoice.payment.method === 'RAZORPAY' ? 'Razorpay ref' : 'Reference'}:{' '}
                        {invoice.payment.referenceNumber}
                      </p>
                    )}
                  </>
                )}
                {(invoice.payment?.paidAt ?? bill.paidAt) && (
                  <p>
                    Paid at:{' '}
                    {new Date((invoice.payment?.paidAt ?? bill.paidAt)!).toLocaleString(undefined, {
                      timeZone: bill.timezone,
                    })}
                  </p>
                )}
              </footer>
            )}
          </article>
        )}
      </div>
    </div>
  );
}
