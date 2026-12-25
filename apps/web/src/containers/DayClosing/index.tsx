'use client';

import { Permission } from '@rms/permissions';
import { ArrowLeft, ArrowRight, Lock, Printer, TriangleAlert } from 'lucide-react';
import Link from 'next/link';
import { type ReactElement, useEffect, useState } from 'react';

import HubTabs from '@/components/HubTabs';
import ThermalPrint from '@/components/ThermalPrint';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import usePermissionGuard from '@/hooks/auth/usePermissionGuard';
import { getApiErrorMessage } from '@/lib/api-error';
import {
  useCloseDay,
  useDayClosingHistory,
  useDayClosingPreview,
  useReopenDay,
} from '@/services/api/requests/day-closing';

import DayClosingSummary from './DayClosingSummary';
import { formatBusinessDate, fromPaise, normalizeMoney, toPaise } from './mappers';
import NeedsAttention from './NeedsAttention';

type Step = 1 | 2 | 3;
const STEPS: readonly { step: Step; label: string }[] = [
  { step: 1, label: 'Check open items' },
  { step: 2, label: 'Reconcile' },
  { step: 3, label: 'Confirm' },
];

function ReopenDialog({ date }: { date: string }): ReactElement {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const reopen = useReopenDay(date);
  const valid = reason.trim().length >= 3;

  async function submit(): Promise<void> {
    try {
      await reopen.mutateAsync({ reason: reason.trim() });
      setOpen(false);
      setReason('');
    } catch {
      // The request hook reports the failure; keep the dialog open.
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={
          <Button type="button" variant="outline">
            Reopen day
          </Button>
        }
      />
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Reopen {formatBusinessDate(date)}</DialogTitle>
          <DialogDescription>
            This unlocks the day so bills on it can change again. Only the most recent closed day
            can be reopened, and the reason is recorded.
          </DialogDescription>
        </DialogHeader>
        <Field>
          <FieldLabel htmlFor="reopen-reason">Reason</FieldLabel>
          <Textarea
            id="reopen-reason"
            value={reason}
            maxLength={255}
            onChange={(event) => setReason(event.target.value)}
          />
        </Field>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button type="button" disabled={!valid || reopen.isPending} onClick={() => void submit()}>
            {reopen.isPending ? 'Reopening…' : 'Reopen day'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function History({
  selected,
  onSelect,
}: {
  selected: string | undefined;
  onSelect: (date: string) => void;
}): ReactElement | null {
  const history = useDayClosingHistory();
  const items = history.data?.items ?? [];
  if (items.length === 0) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Recent days</CardTitle>
        <CardDescription>Open a closed day to see what was signed off.</CardDescription>
      </CardHeader>
      <CardContent>
        <ul className="divide-y text-sm">
          {items.map((item) => (
            <li key={item.id}>
              <button
                type="button"
                className="flex min-h-11 w-full items-center justify-between gap-3 py-2 text-left hover:text-primary"
                aria-current={selected === item.businessDate}
                onClick={() => onSelect(item.businessDate)}
              >
                <span>{formatBusinessDate(item.businessDate)}</span>
                <span className="flex items-center gap-2">
                  {item.legacy && <Badge variant="outline">History</Badge>}
                  {item.forceClosed && <Badge variant="outline">Open items carried</Badge>}
                  <Badge variant={item.status === 'CLOSED' ? 'secondary' : 'outline'}>
                    {item.status === 'CLOSED' ? 'Closed' : 'Reopened'}
                  </Badge>
                </span>
              </button>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

/** Day closing (REST-131): check open items, reconcile Cash, Card, UPI and GST, then lock the day. */
export default function DayClosing(): ReactElement | null {
  const allowed = usePermissionGuard([Permission.DAY_CLOSING_MANAGE]);
  const [chosenDate, setChosenDate] = useState<string | undefined>();
  const [currentDate, setCurrentDate] = useState<string | undefined>();
  const [step, setStep] = useState<Step>(1);
  const [counted, setCounted] = useState('');
  const [notes, setNotes] = useState('');
  const [overriding, setOverriding] = useState(false);
  const [overrideReason, setOverrideReason] = useState('');
  const preview = useDayClosingPreview(chosenDate, allowed);
  const close = useCloseDay();
  const data = preview.data;

  // The first load with no chosen date is the current business day; remember it as the latest pickable.
  useEffect(() => {
    if (!chosenDate && data) setCurrentDate(data.businessDate);
  }, [chosenDate, data]);

  if (!allowed) return null;

  function selectDate(date: string | undefined): void {
    setChosenDate(date);
    setStep(1);
    setCounted('');
    setNotes('');
    setOverriding(false);
    setOverrideReason('');
  }

  const hasBlockers = data
    ? data.blockers.openOrders.length + data.blockers.openBills.length > 0
    : false;
  const countedPaise = toPaise(counted);
  const expectedPaise = data ? (toPaise(data.totals.methods.CASH) ?? 0) : 0;
  const thresholdPaise = data ? (toPaise(data.cashVarianceThreshold) ?? 0) : 0;
  const variancePaise = countedPaise === null ? null : countedPaise - expectedPaise;
  const varianceAlert = variancePaise !== null && Math.abs(variancePaise) > thresholdPaise;
  const noteMissing = varianceAlert && notes.trim().length === 0;
  const overrideReady = overriding && overrideReason.trim().length >= 3;
  const step1Ready = data ? data.canClose || (data.canOverride && overrideReady) : false;

  async function submit(): Promise<void> {
    const countedCash = normalizeMoney(counted);
    if (!data || countedCash === null || noteMissing) return;
    try {
      await close.mutateAsync({
        date: data.businessDate,
        countedCash,
        ...(notes.trim() && { notes: notes.trim() }),
        ...(hasBlockers && overriding && { override: { reason: overrideReason.trim() } }),
      });
      selectDate(data.businessDate);
    } catch {
      // The request hook reports the failure; keep the entered figures.
    }
  }

  const closed = data?.status === 'CLOSED' ? data.closing : null;

  return (
    <div className="mx-auto w-full max-w-3xl space-y-5 p-4 md:p-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Day closing</h1>
          {data && (
            <p className="text-sm text-muted-foreground">
              Business day {formatBusinessDate(data.businessDate)}
            </p>
          )}
        </div>
        <label className="space-y-1 text-sm">
          <span className="block">Business date</span>
          <Input
            type="date"
            value={data?.businessDate ?? ''}
            max={currentDate}
            className="w-44"
            onChange={(event) => {
              if (event.target.value) selectDate(event.target.value);
            }}
          />
        </label>
      </header>
      {/* REST-176: move into the sticky page toolbar once it lands. */}
      <HubTabs hub="billing" />

      {preview.isPending && (
        <p role="status" className="p-6 text-sm text-muted-foreground">
          Loading day closing…
        </p>
      )}
      {preview.isError && (
        <div role="alert" className="space-y-3 rounded-lg border p-6">
          <p className="text-sm text-destructive">
            {getApiErrorMessage(preview.error, 'Unable to load day closing.')}
          </p>
          <Button variant="outline" onClick={() => void preview.refetch()}>
            Try again
          </Button>
        </div>
      )}

      {data && data.earlierUnclosed.length > 0 && !closed && (
        <div
          role="status"
          className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900"
        >
          <TriangleAlert className="size-4 shrink-0" aria-hidden />
          <span>Earlier days have sales but were never closed:</span>
          {data.earlierUnclosed.map((date) => (
            <Button key={date} size="sm" variant="outline" onClick={() => selectDate(date)}>
              {formatBusinessDate(date)}
            </Button>
          ))}
        </div>
      )}

      {data && closed && (
        <section className="space-y-4" aria-label="Closed day">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="secondary">
              <Lock aria-hidden /> Closed
            </Badge>
            <div className="ml-auto flex flex-wrap gap-2">
              <Button type="button" variant="outline" onClick={() => window.print()}>
                <Printer aria-hidden /> Print summary
              </Button>
              <ThermalPrint id={closed.id} kind="day-closing" />
              {data.canOverride && <ReopenDialog date={closed.businessDate} />}
            </div>
          </div>
          <DayClosingSummary record={closed} />
        </section>
      )}

      {data && !closed && (
        <>
          {data.closing?.reopenedAt && (
            <p role="status" className="rounded-lg border px-4 py-3 text-sm">
              This day was reopened. Close it again once the changes are done.
            </p>
          )}
          <nav aria-label="Closing steps">
            <ol className="flex flex-wrap gap-2 text-sm">
              {STEPS.map((item) => (
                <li
                  key={item.step}
                  aria-current={step === item.step ? 'step' : undefined}
                  className={
                    step === item.step
                      ? 'rounded-full bg-primary px-3 py-1 font-medium text-primary-foreground'
                      : 'rounded-full border px-3 py-1 text-muted-foreground'
                  }
                >
                  {item.step}. {item.label}
                </li>
              ))}
            </ol>
          </nav>

          {step === 1 && (
            <Card>
              <CardHeader>
                <CardTitle>Check open items</CardTitle>
                <CardDescription>
                  Open orders and unpaid bills must be settled before the day can close.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                {!hasBlockers ? (
                  <p className="text-sm">Nothing is open. You can continue.</p>
                ) : (
                  <>
                    <div className="space-y-3 text-sm">
                      {data.blockers.openOrders.length > 0 && (
                        <section aria-label="Open orders">
                          <h3 className="mb-1 font-medium">
                            Open orders ({data.blockers.openOrders.length})
                          </h3>
                          <ul className="divide-y rounded-md border">
                            {data.blockers.openOrders.map((order) => (
                              <li key={order.id} className="flex justify-between gap-3 px-3 py-2">
                                <span>Table {order.tableNumber}</span>
                                <span className="text-muted-foreground">
                                  {order.status === 'OPEN' ? 'Taking order' : 'Sent to kitchen'}
                                </span>
                              </li>
                            ))}
                          </ul>
                        </section>
                      )}
                      {data.blockers.openBills.length > 0 && (
                        <section aria-label="Unpaid bills">
                          <h3 className="mb-1 font-medium">
                            Unpaid bills ({data.blockers.openBills.length})
                          </h3>
                          <ul className="divide-y rounded-md border">
                            {data.blockers.openBills.map((bill) => (
                              <li key={bill.id}>
                                <Link
                                  href={`/billing/${bill.id}`}
                                  className="flex justify-between gap-3 px-3 py-2 hover:bg-muted"
                                >
                                  <span>
                                    {bill.billNumber} · Table {bill.tableNumber}
                                  </span>
                                  <span>
                                    {data.currency} {bill.totalAmount}
                                  </span>
                                </Link>
                              </li>
                            ))}
                          </ul>
                        </section>
                      )}
                    </div>
                    <p role="alert" className="text-sm text-destructive">
                      Settle these first, then close the day.
                      {data.canOverride ? '' : ' Only the owner can close with items still open.'}
                    </p>
                    {data.canOverride && (
                      <div className="space-y-3 rounded-md border p-3">
                        {!overriding ? (
                          <Button
                            type="button"
                            variant="outline"
                            onClick={() => setOverriding(true)}
                          >
                            Close anyway
                          </Button>
                        ) : (
                          <Field>
                            <FieldLabel htmlFor="override-reason">
                              Why close with open items?
                            </FieldLabel>
                            <Textarea
                              id="override-reason"
                              value={overrideReason}
                              maxLength={255}
                              onChange={(event) => setOverrideReason(event.target.value)}
                            />
                            <FieldDescription>
                              The open items move to the next business day and your reason is
                              recorded.
                            </FieldDescription>
                          </Field>
                        )}
                      </div>
                    )}
                  </>
                )}
                <div className="flex justify-end">
                  <Button type="button" disabled={!step1Ready} onClick={() => setStep(2)}>
                    Continue <ArrowRight aria-hidden />
                  </Button>
                </div>
              </CardContent>
            </Card>
          )}

          {step === 2 && (
            <Card>
              <CardHeader>
                <CardTitle>Reconcile</CardTitle>
                <CardDescription>
                  Expected takings from today&apos;s payments. Count the cash drawer and enter it.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <dl className="grid grid-cols-[1fr_auto] gap-x-6 gap-y-1.5 text-sm">
                  <dt>Cash (expected)</dt>
                  <dd className="text-right font-medium tabular-nums">
                    {data.currency} {data.totals.methods.CASH}
                  </dd>
                  <dt>Card</dt>
                  <dd className="text-right tabular-nums">
                    {data.currency} {data.totals.methods.CARD}
                  </dd>
                  <dt>UPI</dt>
                  <dd className="text-right tabular-nums">
                    {data.currency} {data.totals.methods.UPI}
                  </dd>
                  <dt className="text-muted-foreground">Tips (already in the amounts above)</dt>
                  <dd className="text-right tabular-nums text-muted-foreground">
                    {data.currency} {data.totals.tips}
                  </dd>
                  <dt>Discounts</dt>
                  <dd className="text-right tabular-nums">
                    {data.currency} {data.totals.bills.discount}
                  </dd>
                  <dt>Taxable value</dt>
                  <dd className="text-right tabular-nums">
                    {data.currency} {data.totals.bills.taxableValue}
                  </dd>
                  <dt>GST</dt>
                  <dd className="text-right tabular-nums">
                    {data.currency} {data.totals.bills.gst}
                  </dd>
                  <dt className="font-semibold">
                    Total sales ({data.totals.bills.paidCount} bills)
                  </dt>
                  <dd className="text-right font-semibold tabular-nums">
                    {data.currency} {data.totals.bills.total}
                  </dd>
                </dl>
                <FieldGroup>
                  <Field data-invalid={counted !== '' && countedPaise === null}>
                    <FieldLabel htmlFor="counted-cash">Counted cash ({data.currency})</FieldLabel>
                    <Input
                      id="counted-cash"
                      inputMode="decimal"
                      className="w-40"
                      value={counted}
                      aria-invalid={counted !== '' && countedPaise === null}
                      onChange={(event) => setCounted(event.target.value)}
                    />
                    <FieldError>
                      {counted !== '' && countedPaise === null
                        ? 'Enter an amount like 1250 or 1250.50'
                        : undefined}
                    </FieldError>
                  </Field>
                </FieldGroup>
                {variancePaise !== null && (
                  <p
                    role="status"
                    className={
                      variancePaise === 0
                        ? 'text-sm font-medium text-green-700'
                        : 'text-sm font-medium text-red-700'
                    }
                  >
                    {variancePaise === 0
                      ? 'The count matches the expected cash.'
                      : `Variance: ${data.currency} ${fromPaise(variancePaise)} (${variancePaise < 0 ? 'short' : 'over'})`}
                  </p>
                )}
                <div className="flex justify-between">
                  <Button type="button" variant="outline" onClick={() => setStep(1)}>
                    <ArrowLeft aria-hidden /> Back
                  </Button>
                  <Button type="button" disabled={countedPaise === null} onClick={() => setStep(3)}>
                    Continue <ArrowRight aria-hidden />
                  </Button>
                </div>
              </CardContent>
            </Card>
          )}

          {step === 3 && (
            <div className="space-y-4">
              <NeedsAttention
                attention={{
                  ...data.attention,
                  cashVarianceAlert: varianceAlert,
                  ...(hasBlockers &&
                    overriding && {
                      carriedOrders: data.blockers.openOrders.length,
                      carriedBills: data.blockers.openBills.length,
                    }),
                }}
                discount={data.totals.bills.discount}
                currency={data.currency}
              />
              <Card>
                <CardHeader>
                  <CardTitle>Confirm</CardTitle>
                  <CardDescription>
                    Closing locks {formatBusinessDate(data.businessDate)}. Bills dated on it can no
                    longer be changed unless the owner reopens the day.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  <dl className="grid grid-cols-[1fr_auto] gap-x-6 gap-y-1.5 text-sm">
                    <dt>Total sales</dt>
                    <dd className="text-right tabular-nums">
                      {data.currency} {data.totals.bills.total}
                    </dd>
                    <dt>Cash expected / counted</dt>
                    <dd className="text-right tabular-nums">
                      {data.totals.methods.CASH} / {normalizeMoney(counted) ?? '—'}
                    </dd>
                    <dt>Variance</dt>
                    <dd
                      className={`text-right font-medium tabular-nums ${variancePaise === 0 ? 'text-green-700' : 'text-red-700'}`}
                    >
                      {variancePaise === null
                        ? '—'
                        : `${data.currency} ${fromPaise(variancePaise)}`}
                    </dd>
                  </dl>
                  <Field data-invalid={noteMissing}>
                    <FieldLabel htmlFor="closing-notes">
                      Notes{varianceAlert ? ' (required)' : ' (optional)'}
                    </FieldLabel>
                    <Textarea
                      id="closing-notes"
                      value={notes}
                      maxLength={500}
                      aria-invalid={noteMissing}
                      onChange={(event) => setNotes(event.target.value)}
                    />
                    <FieldError>
                      {noteMissing ? 'Add a note explaining the cash variance' : undefined}
                    </FieldError>
                  </Field>
                  <div className="flex justify-between">
                    <Button type="button" variant="outline" onClick={() => setStep(2)}>
                      <ArrowLeft aria-hidden /> Back
                    </Button>
                    <Button
                      type="button"
                      disabled={noteMissing || close.isPending || countedPaise === null}
                      onClick={() => void submit()}
                    >
                      <Lock aria-hidden />
                      {close.isPending ? 'Closing…' : 'Close business day'}
                    </Button>
                  </div>
                </CardContent>
              </Card>
            </div>
          )}
        </>
      )}

      <History selected={data?.businessDate} onSelect={selectDate} />
    </div>
  );
}
