'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import {
  API_ERROR_CODES,
  type Bill,
  billPartyUnconfirmedErrorSchema,
  type BillPayments,
  errorResponseSchema,
  type RecordPaymentRequest,
  type SeatedParty,
} from '@rms/api-contract';
import { Permission } from '@rms/permissions';
import { formatRupees, formatTableLabel } from '@rms/shared';
import {
  Banknote,
  Check,
  FileText,
  ListOrdered,
  Mail,
  QrCode,
  RefreshCw,
  RotateCcw,
  Split,
  Tag,
  Undo2,
  Users,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { type ReactElement, useEffect, useRef, useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';

import ManagerApprovalDialog from '@/components/ManagerApprovalDialog';
import { PageHeader, type PageHeaderBack } from '@/components/PageHeader';
import { useStaffLanguage } from '@/components/StaffPreferences';
import { Button, buttonVariants } from '@/components/ui/button';
import { ContextualHelp } from '@/components/ui/contextual-help';
import { FieldError } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { TomSelect, TomSelectOption } from '@/components/ui/tom-select';
import usePermissionGuard from '@/hooks/auth/usePermissionGuard';
import usePermissions from '@/hooks/auth/usePermissions';
import { getApiErrorBody, getApiErrorMessage } from '@/lib/api-error';
import {
  useBill,
  useBillCancellationReasons,
  useBillPayments,
  useBillRazorpay,
  useCancelBill,
  useCompBillLine,
  useGenerateBill,
  useRecordFailedPayment,
  useRecordPayment,
  useUnsplitBill,
  useUpdateBill,
  useUpdateServiceCharge,
} from '@/services/api/requests/bills';

import BillWhatsAppCard from '../WhatsApp/BillWhatsAppCard';
import styles from './billing.module.css';
import CompLineDialog from './CompLineDialog';
import LineItems from './LineItems';
import {
  appliedAmount,
  balanceAfter,
  billStatusLabel,
  cancellationDefaults,
  cancellationFormSchema,
  type CancellationFormValues,
  CUSTOM_CANCELLATION_REASON,
  discountAmountOf,
  discountDefaults,
  discountFormSchema,
  type DiscountFormValues,
  discountNeedsApproval,
  exceedsBalance,
  type ManagerApproval,
  paymentDefaults,
  paymentFormSchema,
  type PaymentFormValues,
  paymentNeedsReference,
  paymentTotalWithTip,
  receivedAmount,
  splitPaymentFields,
  summarizeSplitPayment,
  toCancellationRequest,
  toDiscountRequest,
  toPaymentRequest,
} from './mappers';
import { withBillingReturnTo } from './navigation';
import QueryState from './QueryState';
import RazorpayCollect, { RazorpayPaidPanel } from './RazorpayCollect';
import ReceiptRecipientField from './ReceiptRecipientField';
import SendReceiptDialog from './SendReceiptDialog';
import SplitBillDialog from './SplitBillDialog';

const METHOD_NAMES: Record<string, string> = {
  CASH: 'Cash',
  CARD: 'Card',
  UPI: 'UPI',
  WALLET: 'Wallet',
};

export default function BillDetails({
  id,
  returnTo,
}: {
  id: string;
  returnTo?: string;
}): ReactElement | null {
  const allowed = usePermissionGuard([Permission.BILL_READ]);
  const bill = useBill(id, allowed);
  if (!allowed) return null;
  const data = bill.isError ? undefined : bill.data;
  const backHref = returnTo ?? (data ? `/orders/tables/${data.table.id}` : undefined);
  return (
    <section className={`${styles.screen} ${styles.detailScreen}`}>
      <div className={styles.content}>
        {!data && <PageHeader title="Bill" />}
        <QueryState pending={bill.isPending} error={bill.error} retry={() => void bill.refetch()} />
        {data && (
          <BillContent
            bill={data}
            back={
              backHref
                ? {
                    label: returnTo ? 'Back to table billing' : 'Back to order menu',
                    href: backHref,
                  }
                : undefined
            }
            invoiceHref={withBillingReturnTo(`/billing/${data.id}/invoice`, returnTo)}
          />
        )}
      </div>
    </section>
  );
}

/** A request a manager may have to approve with their email and PIN (REST-133). */
type ApprovalRequest = {
  title: string;
  summary: string;
  send: (approval?: ManagerApproval) => Promise<unknown>;
};

/** Paise-exact CGST and SGST halves of a GST amount, like the API (`cgst = round(gst / 2)`). */
function gstHalves(gstAmount: string): { cgst: string; sgst: string } {
  const paise = Math.round(Number(gstAmount) * 100);
  const cgst = Math.round(paise / 2);
  return { cgst: (cgst / 100).toFixed(2), sgst: ((paise - cgst) / 100).toFixed(2) };
}

function BillContent({
  bill,
  back,
  invoiceHref,
}: {
  bill: Bill;
  back?: PageHeaderBack;
  invoiceHref: string;
}): ReactElement {
  const { can } = usePermissions();
  const t = useStaffLanguage();
  const canApprove = can(Permission.BILL_APPROVE_DISCOUNT);
  const [approvalRequest, setApprovalRequest] = useState<ApprovalRequest | null>(null);
  const [approvalError, setApprovalError] = useState<string | null>(null);
  const [approving, setApproving] = useState(false);
  const [compLine, setCompLine] = useState<Bill['lines'][number] | null>(null);
  const [removingServiceCharge, setRemovingServiceCharge] = useState(false);
  const [serviceChargeReason, setServiceChargeReason] = useState('');
  const [serviceChargeTouched, setServiceChargeTouched] = useState(false);
  const { mutateAsync: updateServiceCharge, isPending: savingServiceCharge } =
    useUpdateServiceCharge();
  const { mutateAsync: compBillLine, isPending: comping } = useCompBillLine();
  const { mutateAsync: updateBill, isPending: updating } = useUpdateBill();
  const { mutateAsync: cancelBill, isPending: cancelling } = useCancelBill();
  const { mutateAsync: reopenBill, isPending: reopening } = useGenerateBill();
  const { mutateAsync: recordPayment, isPending: paying } = useRecordPayment();
  const { mutateAsync: unsplitBill, isPending: unsplitting } = useUnsplitBill();
  const { mutateAsync: recordFailure, isPending: loggingFailure } = useRecordFailedPayment();
  const paymentsQuery = useBillPayments(bill.id, can(Permission.PAYMENT_READ));
  const [splitOpen, setSplitOpen] = useState(false);
  const [sendReceiptOpen, setSendReceiptOpen] = useState(false);
  const [failureOpen, setFailureOpen] = useState(false);
  const [failureReason, setFailureReason] = useState('');
  const [failureError, setFailureError] = useState<string | null>(null);
  /** One idempotency key per payment attempt: a retry of the same values reuses it (REST-132). */
  const paymentKey = useRef<{ version: string; key: string } | null>(null);
  const [paymentConfirmation, setPaymentConfirmation] = useState<string | null>(null);
  // Set when a party is seated at the table but this bill isn't linked to them yet.
  const [billParty, setBillParty] = useState<{
    input: RecordPaymentRequest;
    parties: SeatedParty[];
    message: string;
  } | null>(null);
  async function pay(input: RecordPaymentRequest): Promise<void> {
    try {
      await recordPayment({ id: bill.id, input });
      setBillParty(null);
    } catch (error) {
      const conflict = getApiErrorBody(error, billPartyUnconfirmedErrorSchema);
      setBillParty(
        conflict
          ? {
              input,
              parties: conflict.seatedParties,
              message: Array.isArray(conflict.message)
                ? conflict.message.join(' ')
                : conflict.message,
            }
          : null,
      );
      /* The hook reports other failures; retain form values. */
    }
  }
  const paymentVersion = `${bill.id}:${bill.status}:${bill.updatedAt}:${bill.currency}:${bill.totalAmount}`;
  const confirmingPayment = paymentConfirmation === paymentVersion;
  const open = bill.status === 'OPEN';
  const isGuestBill = bill.parentBillId !== null;
  const hasPayments = Number(bill.paidAmount) > 0;
  /** Discount, resync and cancel close once a bill is a guest bill or anyone has paid. */
  const editable = open && !isGuestBill && !hasPayments;
  const canSplit = editable && can(Permission.BILL_UPDATE);
  const reasons = useBillCancellationReasons(open && can(Permission.BILL_CANCEL));
  // REST-121: online collection with a Razorpay payment link / dynamic QR.
  const razorpay = useBillRazorpay(bill.id, bill.status !== 'CANCELLED');
  const onlineState = razorpay.data;
  const onlineLink = onlineState?.link ?? null;
  const canCollectOnline =
    editable && can(Permission.PAYMENT_WRITE) && Boolean(onlineState?.enabled);
  const capturedOnline = onlineState?.captured.filter((payment) => !payment.failureReason) ?? [];
  const paymentsNeedingAttention =
    onlineState?.captured.filter((payment) => payment.failureReason) ?? [];
  const paidOnline = bill.status === 'PAID' && capturedOnline.length > 0;
  const [paymentTab, setPaymentTab] = useState<'manual' | 'razorpay' | null>(null);
  const activeTab =
    paymentTab ?? (canCollectOnline && onlineLink?.status === 'CREATED' ? 'razorpay' : 'manual');
  const discount = useForm<DiscountFormValues>({
    resolver: zodResolver(discountFormSchema),
    defaultValues: discountDefaults(bill),
  });
  const cancellation = useForm<CancellationFormValues>({
    resolver: zodResolver(cancellationFormSchema),
    defaultValues: cancellationDefaults(),
  });
  const selectedReason = useWatch({ control: cancellation.control, name: 'reason' });
  const payment = useForm<PaymentFormValues>({
    resolver: zodResolver(paymentFormSchema),
    defaultValues: paymentDefaults(bill.balanceAmount),
  });
  const paymentValues = useWatch({ control: payment.control });
  const paymentMethod = paymentValues.paymentMethod ?? 'CASH';
  const checkoutTotal = receivedAmount(paymentValues.payNow ?? '', paymentValues.tip ?? '');
  const remainingAfterPayment = balanceAfter(bill.balanceAmount, paymentValues.payNow ?? '');
  const closesBill = remainingAfterPayment === '0.00';
  const mixedPayment = paymentMethod === 'MIXED';
  const split =
    mixedPayment && checkoutTotal ? summarizeSplitPayment(checkoutTotal, paymentValues) : null;
  const needsReference = paymentNeedsReference(paymentMethod);
  const { reset: resetDiscount } = discount;
  const { reset: resetCancellation } = cancellation;
  const { reset: resetPayment } = payment;
  useEffect(() => {
    resetDiscount(discountDefaults(bill));
    resetCancellation(cancellationDefaults());
  }, [bill, resetDiscount, resetCancellation]);
  useEffect(() => {
    setPaymentConfirmation(null);
  }, [paymentVersion]);
  useEffect(() => {
    resetPayment(paymentDefaults(bill.balanceAmount));
  }, [bill.id, bill.balanceAmount, resetPayment]);
  const busy =
    updating ||
    cancelling ||
    reopening ||
    paying ||
    unsplitting ||
    loggingFailure ||
    savingServiceCharge ||
    comping ||
    approving;

  /**
   * Sends `request`, asking a manager first when `upfront` (and the user can't approve), or when
   * the API answers APPROVAL_REQUIRED. 'done' = saved, 'approval' = the dialog took over.
   */
  async function withApproval(
    request: ApprovalRequest,
    upfront: boolean,
  ): Promise<'done' | 'approval' | 'failed'> {
    const askManager = (): 'approval' => {
      setApprovalError(null);
      setApprovalRequest(request);
      return 'approval';
    };
    if (upfront && !canApprove) return askManager();
    try {
      await request.send();
      return 'done';
    } catch (error) {
      if (getApiErrorBody(error, errorResponseSchema)?.code === API_ERROR_CODES.APPROVAL_REQUIRED)
        return askManager();
      return 'failed'; // The request hook reports other errors.
    }
  }
  async function approve(approval: ManagerApproval): Promise<void> {
    if (!approvalRequest) return;
    setApproving(true);
    setApprovalError(null);
    try {
      await approvalRequest.send(approval);
      setApprovalRequest(null);
    } catch (error) {
      // APPROVAL_INVALID keeps the dialog open with "Manager email or PIN is incorrect".
      setApprovalError(getApiErrorMessage(error, 'Unable to approve this. Try again.'));
    } finally {
      setApproving(false);
    }
  }
  async function saveComp(
    line: Bill['lines'][number],
    input: { quantity: number; reason: string },
  ): Promise<void> {
    const outcome = await withApproval(
      {
        title: 'Manager approval',
        summary: `${input.quantity} × ${line.name} free (${formatRupees(Number(line.unitPrice) * input.quantity)}) on ${bill.billNumber}`,
        send: (approval) =>
          compBillLine({
            id: bill.id,
            orderItemId: line.id,
            input: { ...input, ...(approval && { approval }) },
          }),
      },
      input.quantity > line.compedQuantity,
    );
    if (outcome !== 'failed') setCompLine(null);
  }
  async function toggleServiceCharge(applied: boolean): Promise<void> {
    if (!applied) {
      setServiceChargeTouched(true);
      if (!serviceChargeReason.trim()) return;
    }
    try {
      await updateServiceCharge({
        id: bill.id,
        input: applied ? { applied } : { applied, reason: serviceChargeReason.trim() },
      });
      setRemovingServiceCharge(false);
      setServiceChargeReason('');
      setServiceChargeTouched(false);
    } catch {
      /* Request hook reports the failure. */
    }
  }
  const hasServiceCharge = Number(bill.serviceChargeRate) > 0;
  const canEditServiceCharge = editable && hasServiceCharge && can(Permission.BILL_UPDATE);
  async function resync(): Promise<void> {
    try {
      await updateBill({ id: bill.id, input: { resyncItems: true } });
    } catch {
      /* Request hook reports the failure; keep the existing bill. */
    }
  }
  async function unsplit(): Promise<void> {
    try {
      await unsplitBill(bill.id);
    } catch {
      /* Request hook reports the failure. */
    }
  }
  /** Fills the payment form from a failed attempt, so the cashier can retry it as a new payment. */
  function retryAttempt(attempt: BillPayments[number]): void {
    // An online (Razorpay) attempt is retried by hand, so keep the method the cashier has chosen.
    if (attempt.paymentMethod && attempt.paymentMethod !== 'RAZORPAY')
      payment.setValue('paymentMethod', attempt.paymentMethod);
    payment.setValue('payNow', appliedAmount(attempt.amount, attempt.tipAmount));
    payment.setValue('tip', Number(attempt.tipAmount) > 0 ? attempt.tipAmount : '');
    setPaymentConfirmation(null);
  }
  async function logFailure(): Promise<void> {
    const values = payment.getValues();
    if (values.paymentMethod === 'MIXED') {
      setFailureError('Log a failed attempt for one method at a time.');
      return;
    }
    const received = receivedAmount(values.payNow, values.tip);
    if (!received || Number(values.payNow) <= 0) {
      setFailureError('Enter the amount that was attempted.');
      return;
    }
    if (!failureReason.trim()) {
      setFailureError('Say why the payment failed.');
      return;
    }
    setFailureError(null);
    try {
      await recordFailure({
        id: bill.id,
        input: {
          paymentMethod: values.paymentMethod,
          amount: received,
          ...(Number(values.tip) > 0 && {
            tipAmount: paymentTotalWithTip('0.00', values.tip) ?? '0.00',
          }),
          failureReason: failureReason.trim(),
        },
      });
      setFailureReason('');
      setFailureOpen(false);
    } catch {
      /* Request hook reports the failure; keep the reason so it can be sent again. */
    }
  }
  async function reopen(): Promise<void> {
    try {
      await reopenBill(bill.orderId);
    } catch {
      /* Request hook reports the failure. */
    }
  }
  return (
    <>
      {paymentsNeedingAttention.map((payment) => (
        <p
          key={payment.transactionId}
          role="alert"
          className="mt-3 rounded-md border border-destructive/40 px-4 py-3 text-sm text-destructive"
        >
          {payment.failureReason} Payment reference {payment.razorpayPaymentId}.
        </p>
      ))}
      {paidOnline && (
        <div
          role="status"
          className="mt-3 flex items-center gap-2.5 rounded-md border border-green-200 bg-green-50 px-4 py-3 text-green-950 dark:border-green-900 dark:bg-green-950 dark:text-green-50"
        >
          <Check className="size-[18px] text-green-700" strokeWidth={2.5} aria-hidden />
          <span>
            <b>Payment confirmed by Razorpay.</b> The bill and order are now closed.
          </span>
        </div>
      )}
      <ManagerApprovalDialog
        open={approvalRequest !== null}
        title={approvalRequest?.title ?? 'Manager approval'}
        summary={approvalRequest?.summary ?? ''}
        pending={approving}
        error={approvalError}
        onCancel={() => setApprovalRequest(null)}
        onApprove={(approval) => void approve(approval)}
      />
      {compLine && (
        <CompLineDialog
          line={compLine}
          canApprove={canApprove}
          pending={comping}
          onCancel={() => setCompLine(null)}
          onSubmit={(input) => void saveComp(compLine, input)}
        />
      )}
      <PageHeader
        title={bill.billNumber}
        back={back}
        meta={
          <>
            Table {formatTableLabel(bill.table.tableNumber, bill.table.mergedTableNumbers)} ·{' '}
            <time dateTime={bill.generatedAt}>
              {new Date(bill.generatedAt).toLocaleString(undefined, { timeZone: bill.timezone })}
            </time>
          </>
        }
        actions={
          <span className={styles.status} data-status={bill.status}>
            {billStatusLabel(bill.status)}
          </span>
        }
      />
      <div className={styles.workspace}>
        <section className={`${styles.panel} ${styles.itemsPanel}`} aria-label="Bill items">
          <div className={styles.panelHeading}>
            <h2 className={styles.sectionTitle}>
              <ListOrdered className="size-4 text-muted-foreground" aria-hidden /> Order items{' '}
              <span className="text-sm font-normal text-muted-foreground">
                ({bill.lines.length})
              </span>
            </h2>
            {editable && can(Permission.BILL_UPDATE) && (
              <Button
                variant="outline"
                className={styles.touchButton}
                disabled={busy}
                onClick={() => void resync()}
              >
                <RefreshCw className="size-4" aria-hidden />
                {updating ? 'Saving…' : 'Resync items'}
              </Button>
            )}
          </div>
          <LineItems
            lines={bill.lines}
            onComp={
              open && can(Permission.BILL_UPDATE) && can(Permission.BILL_DISCOUNT)
                ? setCompLine
                : undefined
            }
          />
          <p className="mt-5 border-t pt-4 text-xs leading-relaxed text-muted-foreground">
            Current order items are shown here. Use Resync items to update the saved bill totals
            after changing the order.
          </p>
        </section>
        <aside className={styles.tools} aria-label="Bill summary and actions">
          <section className={styles.panel} aria-label="Bill totals">
            <h2 className={`${styles.sectionTitle} mb-5`}>Bill summary</h2>
            <dl className={styles.totals}>
              <dt>Subtotal</dt>
              <dd>{bill.subtotal}</dd>
              {bill.compAmount !== '0.00' && (
                <>
                  <dt>Complimentary (not charged)</dt>
                  <dd>{bill.compAmount}</dd>
                </>
              )}
              <dt>Discount{bill.discountApprovedById ? ' · approved' : ''}</dt>
              <dd>{bill.discountAmount}</dd>
              {bill.gstAmount !== '0.00' && (
                <>
                  <dt>CGST ({Number(bill.gstRate) / 2}%)</dt>
                  <dd>{gstHalves(bill.gstAmount).cgst}</dd>
                  <dt>SGST ({Number(bill.gstRate) / 2}%)</dt>
                  <dd>{gstHalves(bill.gstAmount).sgst}</dd>
                </>
              )}
              {bill.vatAmount !== '0.00' && (
                <>
                  <dt>VAT ({Number(bill.vatRate)}%)</dt>
                  <dd>{bill.vatAmount}</dd>
                </>
              )}
              {hasServiceCharge && (
                <>
                  <dt>
                    Service charge (optional) ({Number(bill.serviceChargeRate)}%)
                    {bill.serviceChargeRemoved ? ' · removed' : ''}
                  </dt>
                  <dd>{bill.serviceChargeAmount}</dd>
                </>
              )}
              <dt className={styles.totalLabel}>Total</dt>
              <dd className={styles.totalValue}>
                {bill.currency} {bill.totalAmount}
              </dd>
              {hasPayments && (
                <>
                  <dt>Paid</dt>
                  <dd>{bill.paidAmount}</dd>
                  <dt>Balance due</dt>
                  <dd>{bill.balanceAmount}</dd>
                </>
              )}
            </dl>
            {canEditServiceCharge &&
              (bill.serviceChargeRemoved ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="mt-2"
                  disabled={busy}
                  onClick={() => void toggleServiceCharge(true)}
                >
                  <RotateCcw className="size-4" aria-hidden /> Restore service charge
                </Button>
              ) : removingServiceCharge ? (
                <div className="mt-3 flex flex-col gap-2">
                  <label className="flex flex-col gap-1 text-sm">
                    Why is it being removed?
                    <Input
                      value={serviceChargeReason}
                      maxLength={255}
                      placeholder="e.g. Guest asked to remove it"
                      disabled={busy}
                      aria-invalid={serviceChargeTouched && !serviceChargeReason.trim()}
                      onChange={(event) => setServiceChargeReason(event.target.value)}
                    />
                  </label>
                  <FieldError>
                    {serviceChargeTouched && !serviceChargeReason.trim()
                      ? 'Give a reason for removing the service charge'
                      : null}
                  </FieldError>
                  <div className="flex gap-2">
                    <Button
                      type="button"
                      size="sm"
                      disabled={busy}
                      onClick={() => void toggleServiceCharge(false)}
                    >
                      {savingServiceCharge ? 'Saving…' : 'Remove'}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() => {
                        setRemovingServiceCharge(false);
                        setServiceChargeTouched(false);
                      }}
                    >
                      Cancel
                    </Button>
                  </div>
                </div>
              ) : (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="mt-2"
                  disabled={busy}
                  onClick={() => setRemovingServiceCharge(true)}
                >
                  <X className="size-4" aria-hidden /> Remove service charge
                </Button>
              ))}
            {bill.status !== 'CANCELLED' && (
              <Link href={invoiceHref} className={`${buttonVariants()} ${styles.summaryAction}`}>
                <FileText aria-hidden /> View / print invoice
              </Link>
            )}
            {bill.status === 'PAID' && can(Permission.PAYMENT_WRITE) && (
              <Button
                type="button"
                variant="outline"
                className={styles.summaryAction}
                onClick={() => setSendReceiptOpen(true)}
              >
                <Mail aria-hidden /> Send receipt
              </Button>
            )}
          </section>
          {canSplit && (
            <section className={styles.panel} aria-label="Split bill">
              <h2 className={styles.sectionTitle}>
                <Split className="size-4 text-muted-foreground" aria-hidden /> Split bill
              </h2>
              <p className={styles.note}>
                Divide this bill between guests, equally, by custom amounts or by item. Each guest
                then pays their own part.
              </p>
              <Button
                type="button"
                variant="outline"
                className={styles.touchButton}
                disabled={busy}
                onClick={() => setSplitOpen(true)}
              >
                Split bill
              </Button>
            </section>
          )}
          {bill.status === 'SPLIT' && (
            <section className={`${styles.panel} space-y-3`} aria-label="Guest bills">
              <h2 className={styles.sectionTitle}>
                <Split className="size-4 text-muted-foreground" aria-hidden /> Guest bills
              </h2>
              <ul className="space-y-2">
                {bill.children.map((child) => (
                  <li key={child.id} className="flex items-center justify-between gap-3 text-sm">
                    <Link href={`/billing/${child.id}`} className="underline underline-offset-4">
                      {child.splitLabel ?? child.billNumber}
                    </Link>
                    <span data-child-status={child.status}>
                      {child.status === 'PAID'
                        ? 'Paid'
                        : `${bill.currency} ${child.balanceAmount} due`}
                    </span>
                  </li>
                ))}
              </ul>
              {can(Permission.BILL_UPDATE) && (
                <>
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    Unsplit cancels the guest bills and reopens this bill. It is refused once any
                    guest has paid.
                  </p>
                  <Button
                    type="button"
                    variant="outline"
                    className={styles.touchButton}
                    disabled={busy}
                    onClick={() => void unsplit()}
                  >
                    <Undo2 className="size-4" aria-hidden />
                    {unsplitting ? 'Unsplitting…' : 'Unsplit bill'}
                  </Button>
                </>
              )}
            </section>
          )}
          {bill.parentBillId && (
            <section className={`${styles.panel} space-y-2`} aria-label="Guest bill">
              <h2 className={styles.sectionTitle}>Guest bill</h2>
              <p className={styles.note}>
                {bill.splitLabel ?? 'Guest'}: part of a split bill. Record this guest&apos;s payment
                here.
              </p>
              <Link
                href={`/billing/${bill.parentBillId}`}
                className={`${buttonVariants()} ${styles.summaryAction}`}
              >
                Open the full bill
              </Link>
            </section>
          )}
          {paidOnline && <RazorpayPaidPanel bill={bill} payments={capturedOnline} />}
          {bill.status === 'PAID' && !paidOnline && (
            <section className={`${styles.panel} space-y-2`}>
              <h2 className={styles.sectionTitle}>Payment received</h2>
              <p className={styles.note}>
                {bill.paidAt
                  ? `Paid ${new Date(bill.paidAt).toLocaleString(undefined, { timeZone: bill.timezone })}.`
                  : 'Paid.'}{' '}
                Method and reference are shown on the invoice.
              </p>
              <BillWhatsAppCard billId={bill.id} />
            </section>
          )}
          {bill.status === 'CANCELLED' && (
            <section className={`${styles.panel} space-y-4`}>
              <h2 className={styles.sectionTitle}>Bill cancelled</h2>
              <p className={styles.note}>{bill.cancellationReason || 'No reason provided.'}</p>
              {can(Permission.BILL_GENERATE) && (
                <>
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    Reopening replaces the cancelled contents and clears the reason and discount.
                    The original invoice number, date and GST rate are retained. The order must
                    still be submitted.
                  </p>
                  <Button
                    className={`${styles.touchButton} w-full`}
                    disabled={busy}
                    onClick={() => void reopen()}
                  >
                    <RotateCcw aria-hidden />
                    {reopening ? 'Reopening…' : 'Reopen bill'}
                  </Button>
                </>
              )}
            </section>
          )}
          {open && can(Permission.PAYMENT_WRITE) && (
            <form
              className={`${styles.panel} ${styles.form}`}
              noValidate
              onSubmit={payment.handleSubmit(async (values) => {
                if (activeTab !== 'manual') return;
                const received = receivedAmount(values.payNow, values.tip);
                if (received === null) {
                  payment.setError('tip', { message: 'Total with tip exceeds the payment limit' });
                  return;
                }
                if (Number(values.payNow) <= 0) {
                  payment.setError('payNow', { message: 'Enter an amount over zero' });
                  return;
                }
                if (exceedsBalance(values.payNow, bill.balanceAmount)) {
                  payment.setError('payNow', {
                    message: `More than the balance due (${bill.currency} ${bill.balanceAmount})`,
                  });
                  return;
                }
                if (
                  values.paymentMethod === 'MIXED' &&
                  !summarizeSplitPayment(received, values)?.ready
                ) {
                  payment.setError('root', {
                    message:
                      'Enter amounts for at least two methods that add up to the amount received.',
                  });
                  return;
                }
                if (!confirmingPayment) {
                  setPaymentConfirmation(paymentVersion);
                  return;
                }
                setPaymentConfirmation(null);
                const version = JSON.stringify(values);
                const attempt =
                  paymentKey.current?.version === version
                    ? paymentKey.current
                    : { version, key: crypto.randomUUID() };
                paymentKey.current = attempt;
                await pay(toPaymentRequest(values, attempt.key));
              })}
            >
              <h2 className={styles.sectionTitle}>
                <Banknote className="size-4 text-muted-foreground" aria-hidden />{' '}
                {t('Record payment')}
              </h2>
              {canCollectOnline && (
                <div
                  role="tablist"
                  aria-label="Payment mode"
                  className="grid grid-cols-2 gap-1 rounded-lg bg-muted p-1"
                >
                  {(
                    [
                      ['manual', 'Record manually'],
                      ['razorpay', 'Collect via Razorpay'],
                    ] as const
                  ).map(([value, label]) => (
                    <button
                      key={value}
                      type="button"
                      role="tab"
                      aria-selected={activeTab === value}
                      onClick={() => setPaymentTab(value)}
                      className={`flex min-h-11 min-w-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-md px-2 text-sm font-medium transition-colors ${
                        activeTab === value
                          ? 'bg-background text-foreground shadow-sm'
                          : 'text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      {value === 'razorpay' && <QrCode className="size-4 flex-none" aria-hidden />}
                      <span className="truncate">{label}</span>
                    </button>
                  ))}
                </div>
              )}
              {activeTab === 'razorpay' && canCollectOnline && onlineState ? (
                <RazorpayCollect
                  key={onlineLink?.transactionId ?? 'new'}
                  bill={bill}
                  state={onlineState}
                  refreshing={razorpay.isFetching}
                  onRefresh={() => void razorpay.refetch()}
                />
              ) : (
                <>
                  <div className={styles.formFields}>
                    <div className="grid min-w-0 gap-2 text-sm">
                      {/* Label height, so the box lines up with "Amount to pay now". */}
                      <div className="flex h-5 items-center gap-1">
                        <label htmlFor="bill-payment-method">Method</label>
                        <ContextualHelp topic="Split payment" besideLabel>
                          {
                            'Choose Split payment to record more than one method. The amounts must add up to the bill total.'
                          }
                        </ContextualHelp>
                      </div>
                      <TomSelect
                        id="bill-payment-method"
                        {...payment.register('paymentMethod', {
                          onChange: () => setPaymentConfirmation(null),
                        })}
                        disabled={busy}
                      >
                        <TomSelectOption value="CASH">Cash</TomSelectOption>
                        <TomSelectOption value="CARD">Card</TomSelectOption>
                        <TomSelectOption value="UPI">UPI</TomSelectOption>
                        <TomSelectOption value="WALLET">Wallet</TomSelectOption>
                        <TomSelectOption value="MIXED">Split payment</TomSelectOption>
                      </TomSelect>
                    </div>
                    <label>
                      Amount to pay now
                      <Input
                        inputMode="decimal"
                        {...payment.register('payNow', {
                          onChange: () => setPaymentConfirmation(null),
                        })}
                        disabled={busy}
                        aria-invalid={Boolean(payment.formState.errors.payNow)}
                        aria-describedby="bill-paynow-error"
                      />
                      <FieldError id="bill-paynow-error">
                        {payment.formState.errors.payNow?.message}
                      </FieldError>
                    </label>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                      <span>
                        Balance due {bill.currency} {bill.balanceAmount}
                      </span>
                      <Button
                        type="button"
                        variant="outline"
                        className={styles.touchButton}
                        disabled={busy}
                        onClick={() => {
                          payment.setValue('payNow', bill.balanceAmount);
                          setPaymentConfirmation(null);
                        }}
                      >
                        Pay remaining
                      </Button>
                    </div>
                    <label>
                      {t('Optional tip')}
                      <Input
                        inputMode="decimal"
                        {...payment.register('tip', {
                          onChange: () => setPaymentConfirmation(null),
                        })}
                        disabled={busy}
                        aria-invalid={Boolean(payment.formState.errors.tip)}
                        aria-describedby="bill-tip-error"
                      />
                      <FieldError id="bill-tip-error">
                        {payment.formState.errors.tip?.message}
                      </FieldError>
                    </label>
                  </div>
                  {mixedPayment && (
                    <>
                      <div className={styles.formFields}>
                        {splitPaymentFields.map(({ label, amount, reference }) => (
                          <div className="space-y-2" key={amount}>
                            <label>
                              {label} amount
                              <Input
                                inputMode="decimal"
                                {...payment.register(amount, {
                                  onChange: () => setPaymentConfirmation(null),
                                })}
                                disabled={busy}
                                aria-invalid={Boolean(payment.formState.errors[amount])}
                              />
                              <FieldError>{payment.formState.errors[amount]?.message}</FieldError>
                            </label>
                            {reference && (
                              <label>
                                {label} reference (optional)
                                <Input
                                  maxLength={255}
                                  {...payment.register(reference, {
                                    onChange: () => setPaymentConfirmation(null),
                                  })}
                                  disabled={busy}
                                />
                              </label>
                            )}
                          </div>
                        ))}
                      </div>
                      <p
                        aria-live="polite"
                        className={
                          split?.overpaid ? 'text-sm text-destructive' : 'text-sm font-medium'
                        }
                      >
                        {split &&
                          `${split.overpaid ? 'Over by' : 'Balance due'} ${bill.currency} ${split.balance}`}
                      </p>
                      <FieldError>{payment.formState.errors.root?.message}</FieldError>
                    </>
                  )}
                  {needsReference && (
                    <label>
                      {paymentMethod === 'CARD'
                        ? 'Card slip reference'
                        : paymentMethod === 'WALLET'
                          ? 'Wallet transaction id'
                          : 'UPI transaction id'}{' '}
                      (optional)
                      <Input
                        maxLength={255}
                        {...payment.register('referenceNumber', {
                          onChange: () => setPaymentConfirmation(null),
                        })}
                        disabled={busy}
                        aria-invalid={Boolean(payment.formState.errors.referenceNumber)}
                        aria-describedby="bill-payment-error"
                      />
                    </label>
                  )}
                  <FieldError id="bill-payment-error">
                    {payment.formState.errors.referenceNumber?.message}
                  </FieldError>
                  <ReceiptRecipientField
                    billId={bill.id}
                    control={payment.control}
                    setValue={payment.setValue}
                    disabled={busy}
                    error={payment.formState.errors.waPhone?.message}
                  />
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    {confirmingPayment
                      ? `Confirm receiving ${bill.currency} ${checkoutTotal}${mixedPayment ? ' across the selected methods' : ` by ${paymentMethod}`}. ${closesBill ? 'This closes the bill and order.' : `This is a part payment: ${bill.currency} ${remainingAfterPayment} stays due.`}`
                      : mixedPayment
                        ? 'Enter the amounts received using at least two methods.'
                        : null}
                  </p>
                  {billParty ? (
                    <div role="group" aria-labelledby="bill-party-title" className="space-y-2">
                      <div className="flex items-start gap-3 rounded-lg bg-muted/60 p-3">
                        <Users className="mt-0.5 size-4 shrink-0 text-amber-700" aria-hidden />
                        <div className="min-w-0 space-y-1 [overflow-wrap:anywhere]">
                          <p id="bill-party-title" className="font-semibold">
                            Whose bill is this?
                          </p>
                          <p className="text-sm text-muted-foreground">{billParty.message}</p>
                        </div>
                      </div>
                      {billParty.parties.map((party) => (
                        <Button
                          key={party.reservationId}
                          type="button"
                          className={`${styles.touchButton} w-full whitespace-normal`}
                          disabled={busy}
                          onClick={() =>
                            void pay({
                              ...billParty.input,
                              billPartyReservationId: party.reservationId,
                            })
                          }
                        >
                          {party.guestName} ({party.phoneNumber}) · {party.partySize}{' '}
                          {party.partySize === 1 ? 'guest' : 'guests'}
                        </Button>
                      ))}
                      <Button
                        type="button"
                        variant="outline"
                        className={`${styles.touchButton} w-full whitespace-normal`}
                        disabled={busy}
                        onClick={() =>
                          void pay({ ...billParty.input, billPartyReservationId: null })
                        }
                      >
                        Another party (they stay seated)
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        className={`${styles.touchButton} w-full`}
                        disabled={busy}
                        onClick={() => setBillParty(null)}
                      >
                        Back
                      </Button>
                    </div>
                  ) : (
                    <div className="flex gap-2">
                      <Button
                        type="submit"
                        className={`${styles.touchButton} flex-1`}
                        disabled={busy}
                      >
                        {paying
                          ? 'Recording…'
                          : confirmingPayment
                            ? 'Confirm payment'
                            : t('Mark as paid')}
                      </Button>
                      {confirmingPayment && !paying && (
                        <Button
                          type="button"
                          variant="outline"
                          className={styles.touchButton}
                          onClick={() => setPaymentConfirmation(null)}
                        >
                          Back
                        </Button>
                      )}
                    </div>
                  )}
                  {!mixedPayment && (
                    <div className="space-y-2">
                      {failureOpen ? (
                        <>
                          <label>
                            Why did the payment fail?
                            <Input
                              maxLength={255}
                              value={failureReason}
                              disabled={busy}
                              onChange={(event) => setFailureReason(event.target.value)}
                              aria-invalid={Boolean(failureError)}
                              aria-describedby="bill-failure-error"
                            />
                          </label>
                          <FieldError id="bill-failure-error">{failureError}</FieldError>
                          <div className="flex gap-2">
                            <Button
                              type="button"
                              variant="outline"
                              className={styles.touchButton}
                              disabled={busy}
                              onClick={() => void logFailure()}
                            >
                              {loggingFailure ? 'Saving…' : 'Save failed attempt'}
                            </Button>
                            <Button
                              type="button"
                              variant="outline"
                              className={styles.touchButton}
                              disabled={busy}
                              onClick={() => setFailureOpen(false)}
                            >
                              Cancel
                            </Button>
                          </div>
                        </>
                      ) : (
                        <Button
                          type="button"
                          variant="outline"
                          className={styles.touchButton}
                          disabled={busy}
                          onClick={() => setFailureOpen(true)}
                        >
                          Log failed attempt
                        </Button>
                      )}
                    </div>
                  )}
                </>
              )}
            </form>
          )}
          {can(Permission.PAYMENT_READ) && (paymentsQuery.data?.length ?? 0) > 0 && (
            <section className={`${styles.panel} space-y-3`} aria-label="Payments on this bill">
              <h2 className={styles.sectionTitle}>Payments</h2>
              <ul className="space-y-3">
                {paymentsQuery.data?.map((attempt) => (
                  <li
                    key={attempt.id}
                    data-payment-status={attempt.status}
                    className="flex items-start justify-between gap-3 text-sm"
                  >
                    <span>
                      {METHOD_NAMES[attempt.paymentMethod] ?? attempt.paymentMethod} ·{' '}
                      {bill.currency} {attempt.amount}
                      {Number(attempt.tipAmount) > 0 && ` (tip ${attempt.tipAmount})`}
                      <span className="block text-xs text-muted-foreground">
                        {attempt.status === 'FAILED'
                          ? `Failed: ${attempt.failureReason ?? 'no reason given'}`
                          : attempt.paidAt
                            ? `Paid ${new Date(attempt.paidAt).toLocaleString(undefined, { timeZone: bill.timezone })}`
                            : 'Paid'}
                      </span>
                    </span>
                    {attempt.status === 'FAILED' && open && can(Permission.PAYMENT_WRITE) && (
                      <Button
                        type="button"
                        variant="outline"
                        className={styles.touchButton}
                        disabled={busy}
                        onClick={() => retryAttempt(attempt)}
                      >
                        <RotateCcw className="size-4" aria-hidden />
                        Retry
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}
          {editable && can(Permission.BILL_UPDATE) && can(Permission.BILL_DISCOUNT) && (
            <form
              className={`${styles.panel} ${styles.form}`}
              noValidate
              onSubmit={discount.handleSubmit(async (values) => {
                const amount = discountAmountOf(values, bill) ?? values.value;
                await withApproval(
                  {
                    title: 'Manager approval',
                    summary: `Discount ${formatRupees(amount)} on ${bill.billNumber}`,
                    send: (approval) =>
                      updateBill({ id: bill.id, input: toDiscountRequest(values, approval) }),
                  },
                  discountNeedsApproval(values, bill),
                );
              })}
            >
              <div className="flex items-center gap-1">
                <h2 className={styles.sectionTitle}>
                  <Tag className="size-4 text-muted-foreground" aria-hidden /> Discount
                </h2>
                <ContextualHelp topic="Bill discount" besideLabel>
                  {
                    "The staff discount limit applies to the subtotal. A bigger discount needs a manager's approval. Tax is calculated after the discount."
                  }
                </ContextualHelp>
              </div>
              <p className="text-xs leading-relaxed text-muted-foreground">
                Up to {Number(bill.maxDiscountPercent)}% without approval. Tax applies after
                discount. Enter zero to remove it.
              </p>
              <div className={styles.formFields}>
                <label>
                  Type
                  <TomSelect {...discount.register('type')} disabled={busy}>
                    <TomSelectOption value="PERCENT">Percentage</TomSelectOption>
                    <TomSelectOption value="AMOUNT">Amount</TomSelectOption>
                  </TomSelect>
                </label>
                <label>
                  Value
                  <Input
                    inputMode="decimal"
                    {...discount.register('value')}
                    disabled={busy}
                    aria-invalid={Boolean(discount.formState.errors.value)}
                    aria-describedby="bill-discount-error"
                  />
                </label>
              </div>
              <label className="flex flex-col gap-1 text-sm">
                Reason (optional)
                <Input
                  {...discount.register('reason')}
                  disabled={busy}
                  maxLength={255}
                  placeholder="e.g. Regular guest"
                  aria-invalid={Boolean(discount.formState.errors.reason)}
                />
              </label>
              <FieldError id="bill-discount-error">
                {discount.formState.errors.value?.message ??
                  discount.formState.errors.reason?.message}
              </FieldError>
              <Button
                type="submit"
                variant="outline"
                className={styles.touchButton}
                disabled={busy}
              >
                {updating ? 'Saving…' : 'Apply discount'}
              </Button>
            </form>
          )}
          {editable && can(Permission.BILL_CANCEL) && (
            <form
              className={`${styles.panel} ${styles.form}`}
              noValidate
              onSubmit={cancellation.handleSubmit(async (values) => {
                const input = toCancellationRequest(values, reasons.data ?? []);
                if (
                  values.reason &&
                  values.reason !== CUSTOM_CANCELLATION_REASON &&
                  input.reason === undefined
                ) {
                  cancellation.setError('reason', {
                    message: 'This reason is no longer available. Select another reason.',
                  });
                  return;
                }
                try {
                  await cancelBill({ id: bill.id, input });
                } catch {
                  /* Hook owns the error; retain form values. */
                }
              })}
            >
              <div className="flex items-center gap-1">
                <h2 className={styles.sectionTitle}>
                  <X className="size-4 text-muted-foreground" aria-hidden /> Cancel bill
                </h2>
                <ContextualHelp topic="Bill cancellation" besideLabel>
                  {
                    'Cancelling records a reason. If the bill can be reissued, its original invoice number, date and rate are retained.'
                  }
                </ContextualHelp>
              </div>
              <label>
                Reason (optional)
                <TomSelect
                  {...cancellation.register('reason')}
                  disabled={busy}
                  aria-invalid={Boolean(cancellation.formState.errors.reason)}
                  aria-describedby="bill-cancellation-error"
                >
                  <TomSelectOption value="">No reason selected</TomSelectOption>
                  {reasons.data?.map((reason) => (
                    <TomSelectOption key={reason.id} value={reason.id}>
                      {reason.name}
                    </TomSelectOption>
                  ))}
                  <TomSelectOption value={CUSTOM_CANCELLATION_REASON}>
                    Custom reason…
                  </TomSelectOption>
                </TomSelect>
              </label>
              {selectedReason === CUSTOM_CANCELLATION_REASON && (
                <label>
                  Custom reason (optional)
                  <Input
                    maxLength={255}
                    {...cancellation.register('customReason')}
                    disabled={busy}
                    aria-invalid={Boolean(cancellation.formState.errors.customReason)}
                    aria-describedby="bill-cancellation-error"
                  />
                </label>
              )}
              {reasons.isPending && <p role="status">Loading predefined reasons…</p>}
              {reasons.isError && (
                <div role="alert" className="space-y-2 text-sm">
                  <p>Unable to load predefined reasons. You can still enter a custom reason.</p>
                  <Button
                    type="button"
                    variant="outline"
                    className={styles.touchButton}
                    disabled={reasons.isFetching}
                    onClick={() => void reasons.refetch()}
                  >
                    Retry reasons
                  </Button>
                </div>
              )}
              <FieldError id="bill-cancellation-error">
                {cancellation.formState.errors.reason?.message ||
                  cancellation.formState.errors.customReason?.message}
              </FieldError>
              <Button
                type="submit"
                variant="destructive"
                className={styles.touchButton}
                disabled={busy}
              >
                {cancelling ? 'Cancelling…' : 'Cancel bill'}
              </Button>
            </form>
          )}
        </aside>
      </div>
      {splitOpen && <SplitBillDialog bill={bill} onClose={() => setSplitOpen(false)} />}
      {sendReceiptOpen && (
        <SendReceiptDialog
          billId={bill.id}
          billNumber={bill.billNumber}
          printCount={bill.printCount}
          onClose={() => setSendReceiptOpen(false)}
        />
      )}
      {bill.status !== 'CANCELLED' && (
        <div className={styles.mobileBar}>
          <div>
            <p className="mb-1 text-xs text-muted-foreground">Bill total</p>
            <p className={styles.amount}>
              {bill.currency} {bill.totalAmount}
            </p>
          </div>
          <Link href={invoiceHref} className={`${buttonVariants()} ${styles.touchButton}`}>
            <FileText aria-hidden /> View invoice
          </Link>
        </div>
      )}
    </>
  );
}
