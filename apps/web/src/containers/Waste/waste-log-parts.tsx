'use client';

import type { WasteEntry } from '@rms/api-contract';
import { cn } from 'cn';
import { AlertTriangle, Check, Minus, Plus } from 'lucide-react';
import type { ReactElement } from 'react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

import { unitsFor, unitSizeHint, validQuantity, type WasteLogForm } from './useWasteLogForm';
import { DeductionList, quantityLabel, rupees } from './waste-ui';

const legend = 'text-xs font-medium tracking-wide text-muted-foreground uppercase';

function Chip({
  selected,
  onClick,
  children,
  compact,
}: {
  selected: boolean;
  onClick: () => void;
  children: React.ReactNode;
  compact?: boolean;
}): ReactElement {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onClick}
      className={cn(
        'rounded-full border px-4 text-sm font-medium transition-colors',
        compact ? 'h-9' : 'h-11',
        selected
          ? 'border-neutral-900 bg-neutral-900 text-white'
          : 'border-neutral-300 bg-white hover:bg-muted',
      )}
    >
      {children}
    </button>
  );
}

export function PortionField({ form, compact }: { form: WasteLogForm; compact?: boolean }) {
  const picked = form.picked;
  if (picked?.kind !== 'DISH' || picked.dish.variants.length === 0) return null;
  return (
    <fieldset className="space-y-2">
      <legend className={legend}>Portion</legend>
      <div className="flex flex-wrap gap-2">
        {picked.dish.variants.map((variant) => (
          <Chip
            key={variant.id}
            compact={compact}
            selected={form.variantId === variant.id}
            onClick={() => form.setVariantId(variant.id)}
          >
            {variant.name}
          </Chip>
        ))}
      </div>
    </fieldset>
  );
}

export function QuantityField({
  form,
  compact,
}: {
  form: WasteLogForm;
  compact?: boolean;
}): ReactElement | null {
  const picked = form.picked;
  if (!picked) return null;
  const size = compact ? 'size-10' : 'size-12';
  const ingredient = picked.kind === 'INGREDIENT' ? picked.ingredient : null;
  const hint = ingredient ? unitSizeHint(ingredient) : null;
  return (
    <fieldset className="space-y-2">
      <legend className={legend}>Quantity</legend>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="outline"
          size="icon-lg"
          className={size}
          aria-label="Less"
          onClick={() => form.bump(-form.increment)}
        >
          <Minus className="size-5" aria-hidden />
        </Button>
        <Input
          inputMode="decimal"
          aria-label="Quantity"
          value={form.quantity}
          onChange={(event) => form.setQuantity(event.target.value.replace(',', '.'))}
          className={cn(
            'text-center font-semibold',
            compact ? 'h-10 w-24 text-lg' : 'h-12 w-24 text-2xl',
          )}
        />
        <Button
          variant="outline"
          size="icon-lg"
          className={size}
          aria-label="More"
          onClick={() => form.bump(form.increment)}
        >
          <Plus className="size-5" aria-hidden />
        </Button>
        {ingredient ? (
          <div className="flex gap-1" role="group" aria-label="Unit">
            {unitsFor(ingredient).map((option) => (
              <button
                key={option.value}
                type="button"
                aria-pressed={form.unit === option.value}
                onClick={() => form.setUnit(option.value)}
                className={cn(
                  'min-w-11 rounded-md border px-3 text-sm font-medium',
                  compact ? 'h-10' : 'h-11',
                  form.unit === option.value
                    ? 'border-neutral-900 bg-neutral-900 text-white'
                    : 'border-neutral-300 hover:bg-muted',
                )}
              >
                {option.label}
              </button>
            ))}
          </div>
        ) : (
          <span className="text-sm font-medium text-muted-foreground">portions</span>
        )}
      </div>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      {form.quantity !== '' && !validQuantity(form.quantity) && (
        <p className="text-sm text-destructive">Enter a quantity above zero (up to 3 decimals).</p>
      )}
    </fieldset>
  );
}

export function ReasonField({ form, compact }: { form: WasteLogForm; compact?: boolean }) {
  return (
    <fieldset className="space-y-2">
      <legend className={legend}>Reason</legend>
      <div className="flex flex-wrap gap-2">
        {(form.options.data?.reasons ?? []).map((reason) => (
          <Chip
            key={reason.id}
            compact={compact}
            selected={form.reasonId === reason.id}
            onClick={() => form.setReasonId(reason.id)}
          >
            {reason.name}
          </Chip>
        ))}
      </div>
    </fieldset>
  );
}

/** Over-limit warning, or the estimated cost line, before submit. */
export function EstimateNotice({ form }: { form: WasteLogForm }): ReactElement {
  const current = form.estimate;
  if (current?.status === 'NEEDS_REVIEW' && form.request) {
    return (
      <div
        className="flex gap-2.5 rounded-lg border border-amber-200 bg-amber-50 p-3 text-amber-900"
        role="status"
      >
        <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
        <div>
          <div className="text-sm font-medium">
            {current.escalation === 'SINGLE_ENTRY'
              ? `Over the ${rupees(current.singleEntryLimit)} limit (${rupees(current.countedCost)})`
              : `This takes today over the ${Number(current.day.thresholdPct).toFixed(1)}% limit`}
          </div>
          <div className="mt-0.5 text-[13px]">
            This entry will go to your manager and the owner for review.
          </div>
        </div>
      </div>
    );
  }
  return (
    <p className="text-center text-[13px] text-muted-foreground" role="status">
      {!form.picked
        ? 'Pick what was wasted'
        : !form.request
          ? form.reasonId
            ? 'Enter a quantity'
            : 'Pick a reason'
          : form.estimateError
            ? form.estimateError
            : current
              ? current.status === 'IN_BUFFER'
                ? `Estimated waste ${rupees(current.cost)} · inside the recipe buffer`
                : `Estimated waste ${rupees(current.cost)} · within limit`
              : 'Working out the cost…'}
    </p>
  );
}

export function SubmitButton({ form, className }: { form: WasteLogForm; className?: string }) {
  const flagged = form.estimate?.status === 'NEEDS_REVIEW' && form.request;
  return (
    <Button
      size="lg"
      className={cn('h-12 w-full', className)}
      disabled={
        !form.request || !form.photo || Boolean(form.estimateError) || form.logWaste.isPending
      }
      onClick={() => void form.submit()}
    >
      {form.logWaste.isPending ? 'Logging…' : flagged ? 'Log and send for review' : 'Log waste'}
    </Button>
  );
}

/** The outcome after logging: Logged, Needs review or In buffer, with the stock deducted. */
export function ResultSummary({ result }: { result: WasteEntry }): ReactElement {
  const flagged = result.status === 'NEEDS_REVIEW';
  const inBuffer = result.status === 'IN_BUFFER';
  return (
    <div className="space-y-4" aria-live="polite">
      <div className="flex flex-col items-center gap-2 py-3 text-center">
        <div
          className={cn(
            'flex size-14 items-center justify-center rounded-full',
            flagged
              ? 'bg-amber-100 text-amber-800'
              : inBuffer
                ? 'bg-blue-100 text-blue-800'
                : 'bg-emerald-100 text-emerald-800',
          )}
        >
          {flagged ? (
            <AlertTriangle className="size-7" aria-hidden />
          ) : (
            <Check className="size-7" aria-hidden />
          )}
        </div>
        <h2 className="text-xl font-semibold">
          {flagged
            ? 'Logged · Needs review'
            : inBuffer
              ? 'Logged · In buffer'
              : 'Logged, stock updated'}
        </h2>
        <p className="text-sm text-muted-foreground">
          {result.itemName} {quantityLabel(result)} · {result.reason.name} · {rupees(result.cost)}
        </p>
        <p className="text-sm">
          {flagged
            ? 'Manager and owner have been notified. Stock was still deducted.'
            : inBuffer
              ? 'Prep waste inside the recipe buffer. Not counted against anyone.'
              : 'Within limit.'}
        </p>
      </div>
      <div className="space-y-2">
        <h3 className={legend}>Stock deducted</h3>
        <DeductionList lines={result.lines} />
      </div>
    </div>
  );
}
