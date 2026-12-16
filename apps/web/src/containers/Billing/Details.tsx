'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import {
  type Bill,
  billPartyUnconfirmedErrorSchema,
  type RecordPaymentRequest,
  type SeatedParty,
} from '@rms/api-contract';
import { Permission } from '@rms/permissions';
import { formatTableLabel } from '@rms/shared';
import {
  ArrowLeft,
  Banknote,
  FileText,
  ListOrdered,
  RefreshCw,
  RotateCcw,
  Tag,
  Users,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { type ReactElement, useEffect, useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';

import { useStaffLanguage } from '@/components/StaffPreferences';
import { Button, buttonVariants } from '@/components/ui/button';
import { ContextualHelp } from '@/components/ui/contextual-help';
import { FieldError } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { TomSelect, TomSelectOption } from '@/components/ui/tom-select';
import usePermissionGuard from '@/hooks/auth/usePermissionGuard';
import usePermissions from '@/hooks/auth/usePermissions';
import { getApiErrorBody } from '@/lib/api-error';
import {
  useBill,
  useBillCancellationReasons,
  useCancelBill,
  useGenerateBill,
  useRecordPayment,
  useUpdateBill,
} from '@/services/api/requests/bills';

import BillWhatsAppCard from '../WhatsApp/BillWhatsAppCard';
import styles from './billing.module.css';
import LineItems from './LineItems';
import {
  billStatusLabel,
  cancellationDefaults,
  cancellationFormSchema,
  type CancellationFormValues,
  CUSTOM_CANCELLATION_REASON,
  discountDefaults,
  discountFormSchema,
  type DiscountFormValues,
  paymentDefaults,
  paymentFormSchema,
  type PaymentFormValues,
  paymentNeedsReference,
  paymentTotalWithTip,
  splitPaymentFields,
  summarizeSplitPayment,
  toCancellationRequest,
  toDiscountRequest,
  toPaymentRequest,
} from './mappers';
import { withBillingReturnTo } from './navigation';
import QueryState from './QueryState';
import ReceiptRecipientField from './ReceiptRecipientField';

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
        {backHref && (
          <Link href={backHref} className={styles.backLink}>
            <ArrowLeft className="size-4" aria-hidden />
            {returnTo ? 'Back to table billing' : 'Back to order menu'}
          </Link>
        )}
        <QueryState pending={bill.isPending} error={bill.error} retry={() => void bill.refetch()} />
        {data && (
          <BillContent
            bill={data}
            invoiceHref={withBillingReturnTo(`/billing/${data.id}/invoice`, returnTo)}
          />
        )}
      </div>
    </section>
  );
}

function BillContent({ bill, invoiceHref }: { bill: Bill; invoiceHref: string }): ReactElement {
  const { can } = usePermissions();
  const t = useStaffLanguage();
  const { mutateAsync: updateBill, isPending: updating } = useUpdateBill();
  const { mutateAsync: cancelBill, isPending: cancelling } = useCancelBill();
  const { mutateAsync: reopenBill, isPending: reopening } = useGenerateBill();
  const {
    mutateAsync: recordPayment,
    isPending: paying,
    isSuccess: paymentRecorded,
  } = useRecordPayment();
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
  const reasons = useBillCancellationReasons(open && can(Permission.BILL_CANCEL));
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
    defaultValues: paymentDefaults(),
  });
  const paymentValues = useWatch({ control: payment.control });
  const paymentMethod = paymentValues.paymentMethod ?? 'CASH';
  const checkoutTotal = paymentTotalWithTip(bill.totalAmount, paymentValues.tip ?? '');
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
    if (paymentRecorded) resetPayment(paymentDefaults());
  }, [paymentRecorded, resetPayment]);
  const busy = updating || cancelling || reopening || paying;
  async function resync(): Promise<void> {
    try {
      await updateBill({ id: bill.id, input: { resyncItems: true } });
    } catch {
      /* Request hook reports the failure; keep the existing bill. */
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
      <header className={`${styles.toolbar} mt-3`}>
        <div className="min-w-0">
          <p className="mb-2 text-sm text-muted-foreground">
            Table {formatTableLabel(bill.table.tableNumber, bill.table.mergedTableNumbers)}
          </p>
          <h1 className={styles.title}>{bill.billNumber}</h1>
          <p className={styles.subtitle}>
            <time dateTime={bill.generatedAt}>
              {new Date(bill.generatedAt).toLocaleString(undefined, { timeZone: bill.timezone })}
            </time>
          </p>
        </div>
        <span className={styles.status} data-status={bill.status}>
          {billStatusLabel(bill.status)}
        </span>
      </header>
      <div className={styles.workspace}>
        <section className={`${styles.panel} ${styles.itemsPanel}`} aria-label="Bill items">
          <div className={styles.panelHeading}>
            <h2 className={styles.sectionTitle}>
              <ListOrdered className="size-4 text-muted-foreground" aria-hidden /> Order items{' '}
              <span className="text-sm font-normal text-muted-foreground">
                ({bill.lines.length})
              </span>
            </h2>
            {open && can(Permission.BILL_UPDATE) && (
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
          <LineItems lines={bill.lines} />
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
              <dt>Discount</dt>
              <dd>{bill.discountAmount}</dd>
              <dt>GST ({bill.gstRate}%)</dt>
              <dd>{bill.gstAmount}</dd>
              <dt className={styles.totalLabel}>Total</dt>
              <dd className={styles.totalValue}>
                {bill.currency} {bill.totalAmount}
              </dd>
            </dl>
            {bill.status !== 'CANCELLED' && (
              <Link href={invoiceHref} className={`${buttonVariants()} ${styles.summaryAction}`}>
                <FileText aria-hidden /> View / print invoice
              </Link>
            )}
          </section>
          {bill.status === 'PAID' && (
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
                const total = paymentTotalWithTip(bill.totalAmount, values.tip);
                if (total === null) {
                  payment.setError('tip', { message: 'Total with tip exceeds the payment limit' });
                  return;
                }
                if (
                  values.paymentMethod === 'MIXED' &&
                  !summarizeSplitPayment(total, values)?.ready
                ) {
                  payment.setError('root', {
                    message: 'Enter amounts for at least two methods that add up to the total.',
                  });
                  return;
                }
                if (!confirmingPayment) {
                  setPaymentConfirmation(paymentVersion);
                  return;
                }
                setPaymentConfirmation(null);
                await pay(toPaymentRequest(values, total));
              })}
            >
              <h2 className={styles.sectionTitle}>
                <Banknote className="size-4 text-muted-foreground" aria-hidden />{' '}
                {t('Record payment')}
              </h2>
              <ContextualHelp topic="Split payment">
                {
                  'Choose Split payment to record more than one method. The amounts must add up to the bill total.'
                }
              </ContextualHelp>
              <div className={styles.formFields}>
                <label>
                  Method
                  <TomSelect
                    {...payment.register('paymentMethod', {
                      onChange: () => setPaymentConfirmation(null),
                    })}
                    disabled={busy}
                  >
                    <TomSelectOption value="CASH">Cash</TomSelectOption>
                    <TomSelectOption value="CARD">Card</TomSelectOption>
                    <TomSelectOption value="UPI">UPI</TomSelectOption>
                    <TomSelectOption value="MIXED">Split payment</TomSelectOption>
                  </TomSelect>
                </label>
                <label>
                  {t('Amount to collect')}
                  <Input value={checkoutTotal ?? ''} readOnly />
                </label>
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
                    className={split?.overpaid ? 'text-sm text-destructive' : 'text-sm font-medium'}
                  >
                    {split &&
                      `${split.overpaid ? 'Over by' : 'Balance due'} ${bill.currency} ${split.balance}`}
                  </p>
                  <FieldError>{payment.formState.errors.root?.message}</FieldError>
                </>
              )}
              {needsReference && (
                <label>
                  {paymentMethod === 'CARD' ? 'Card slip reference' : 'UPI transaction id'}{' '}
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
                  ? `Confirm receiving ${bill.currency} ${checkoutTotal}${mixedPayment ? ' across the selected methods' : ` by ${paymentMethod}`}. This closes the bill and order.`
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
                    onClick={() => void pay({ ...billParty.input, billPartyReservationId: null })}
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
                  <Button type="submit" className={`${styles.touchButton} flex-1`} disabled={busy}>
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
            </form>
          )}
          {open && can(Permission.BILL_UPDATE) && can(Permission.BILL_DISCOUNT) && (
            <form
              className={`${styles.panel} ${styles.form}`}
              noValidate
              onSubmit={discount.handleSubmit(async (values) => {
                try {
                  await updateBill({ id: bill.id, input: toDiscountRequest(values) });
                } catch {
                  /* Hook owns the error; retain form values. */
                }
              })}
            >
              <h2 className={styles.sectionTitle}>
                <Tag className="size-4 text-muted-foreground" aria-hidden /> Discount
              </h2>
              <ContextualHelp topic="Bill discount">
                {
                  'The restaurant discount limit applies to the subtotal. GST is calculated after the discount.'
                }
              </ContextualHelp>
              <p className="text-xs leading-relaxed text-muted-foreground">
                Up to {bill.maxDiscountPercent}% of subtotal. GST applies after discount. Enter zero
                to remove it.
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
          {open && can(Permission.BILL_CANCEL) && (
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
              <h2 className={styles.sectionTitle}>
                <X className="size-4 text-muted-foreground" aria-hidden /> Cancel bill
              </h2>
              <ContextualHelp topic="Bill cancellation">
                {
                  'Cancelling records a reason. If the bill can be reissued, its original invoice number, date and rate are retained.'
                }
              </ContextualHelp>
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
