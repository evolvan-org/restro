'use client';

import {
  bottleVolumeLabel,
  stockCountLabel,
  type StockCountSheet,
  type StockCountSheetItem,
  type Unit,
  upsertStockCountLineRequestSchema,
} from '@rms/api-contract';
import { Permission } from '@rms/permissions';
import { useIsMutating } from '@tanstack/react-query';
import { cn } from 'cn';
import { Check, EyeOff, Search, SearchCheck, X } from 'lucide-react';
import Link from 'next/link';
import { type KeyboardEvent, type ReactElement, type ReactNode, useState } from 'react';

import { PageHeader } from '@/components/PageHeader';
import { Badge } from '@/components/ui/badge';
import { Button, buttonVariants } from '@/components/ui/button';
import { ContextualHelp } from '@/components/ui/contextual-help';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { TomSelect, TomSelectOption } from '@/components/ui/tom-select';
import usePermissionGuard from '@/hooks/auth/usePermissionGuard';
import usePermissions from '@/hooks/auth/usePermissions';
import { getApiErrorMessage } from '@/lib/api-error';
import { useLossAnalyses, useLossAnalysis } from '@/services/api/requests/loss';
import {
  STOCK_COUNT_LINE_MUTATION,
  useApplyStockCount,
  useCancelStockCount,
  useClearStockCountLine,
  useFillStockCountExpected,
  useSaveStockCountLine,
  useStockCountSheet,
  useSubmitStockCount,
} from '@/services/api/requests/stockCounts';

import { signedRupees, VarianceStatusBadge } from '../LossDetective/loss-ui';
import { unitsFor, unitSizeHint } from '../Waste/useWasteLogForm';
import { baseQuantityLabel } from '../Waste/waste-ui';
import { StatusBadge, when } from './count-ui';

const trim = (value: string): string => value.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
const clock = (iso: string): string =>
  new Intl.DateTimeFormat(undefined, { timeStyle: 'short' }).format(new Date(iso));

/**
 * Inventory → Stock count → sheet (tablet first). Each row saves on its own when the field is left
 * or Enter is pressed (which also moves to the next row); last save wins between counters.
 */
export default function CountSheet({ id }: { id: string }): ReactElement | null {
  const allowed = usePermissionGuard([Permission.STOCK_COUNT_WRITE]);
  const sheet = useStockCountSheet(id, allowed);
  const [query, setQuery] = useState('');
  const [uncountedOnly, setUncountedOnly] = useState(false);

  if (!allowed) return null;
  if (sheet.isPending) {
    return (
      <>
        <PageHeader
          title="Stock count"
          back={{ label: 'Back to stock counts', href: '/inventory/stock-count' }}
        />
        <p className="px-4 py-10 text-center text-sm text-muted-foreground">Loading…</p>
      </>
    );
  }
  if (sheet.isError) {
    return (
      <div className="px-4 py-10 text-center text-sm">
        <PageHeader
          title="Stock count"
          back={{ label: 'Back to stock counts', href: '/inventory/stock-count' }}
        />
        <p className="text-destructive">
          {getApiErrorMessage(sheet.error, 'Could not load the count.')}
        </p>
        <Link href="/inventory/stock-count" className="mt-2 inline-block underline">
          Back to stock counts
        </Link>
      </div>
    );
  }

  const count = sheet.data;
  const open = count.status === 'DRAFT';
  const needle = query.trim().toLowerCase();
  const areas = count.areas
    .map((area) => ({
      ...area,
      items: area.items.filter(
        (item) =>
          (!needle || item.name.toLowerCase().includes(needle)) &&
          (!open || !uncountedOnly || !item.line),
      ),
    }))
    .filter((area) => area.items.length);

  return (
    <div className="mx-auto w-full max-w-4xl px-4 pt-4 sm:px-6">
      <PageHeader
        title={<span className="tabular-nums">{stockCountLabel(count.number)}</span>}
        back={{ label: 'Back to stock counts', href: '/inventory/stock-count' }}
        meta={
          <>
            Started by {count.startedBy.name}, {when(count.startedAt)}
            {count.note && ` · ${count.note}`}
          </>
        }
        actions={
          <>
            <StatusBadge count={count} />
            {open && count.blind && (
              <Badge variant="secondary">
                <EyeOff aria-hidden />
                Blind
              </Badge>
            )}
            {count.spot && <Badge variant="outline">Spot count</Badge>}
          </>
        }
      />

      <ClosedBanner count={count} />
      {count.status === 'SUBMITTED' && <VariancePreview countId={count.id} />}

      {open && (
        <div className="sticky top-14 z-10 -mx-4 mt-4 space-y-3 border-b bg-background/95 px-4 py-3 backdrop-blur sm:-mx-6 sm:px-6">
          <Progress counted={count.countedItems} total={count.totalItems} />
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative min-w-48 flex-1">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden
              />
              <Input
                type="search"
                aria-label="Find an ingredient"
                placeholder="Find an ingredient"
                className="h-11 pl-9 text-base"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
            </div>
            <label className="flex min-h-11 items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="size-4"
                checked={uncountedOnly}
                onChange={(event) => setUncountedOnly(event.target.checked)}
              />
              Not counted yet
            </label>
            <FillExpected count={count} />
          </div>
        </div>
      )}

      <div className="mt-4 space-y-6">
        {areas.length === 0 && (
          <p className="rounded-xl border bg-card px-4 py-8 text-center text-sm text-muted-foreground">
            {count.totalItems === 0
              ? 'No ingredients to count. Record opening stock for ingredients first.'
              : open && uncountedOnly && !needle
                ? 'Everything is counted.'
                : 'No ingredient matches.'}
          </p>
        )}
        {areas.map((area) => (
          <section key={area.name ?? '—'} aria-label={area.name ?? 'No storage area'}>
            <h2 className="mb-2 flex items-baseline justify-between text-sm font-semibold uppercase tracking-wide text-muted-foreground">
              {area.name ?? 'No storage area'}
              <span className="text-xs font-normal normal-case tracking-normal">
                {area.items.filter((item) => item.line).length} / {area.items.length}
              </span>
            </h2>
            <ul className="divide-y rounded-xl border bg-card">
              {area.items.map((item) =>
                open ? (
                  <CountRow key={item.stockItemId} countId={count.id} item={item} />
                ) : (
                  <ResultRow key={item.stockItemId} item={item} />
                ),
              )}
            </ul>
          </section>
        ))}
      </div>

      <ActionBar count={count} />
    </div>
  );
}

function Progress({ counted, total }: { counted: number; total: number }): ReactElement {
  const pct = total ? Math.round((counted / total) * 100) : 0;
  return (
    <div>
      <div className="mb-1 flex justify-between text-sm">
        <span className="font-medium">
          {counted} of {total} counted
        </span>
        <span className="tabular-nums text-muted-foreground">{pct}%</span>
      </div>
      <div
        role="progressbar"
        aria-label="Counting progress"
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={counted}
        className="h-2 overflow-hidden rounded-full bg-muted"
      >
        <div
          className="h-full rounded-full bg-primary transition-all"
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}

function ItemName({ item }: { item: StockCountSheetItem }): ReactElement {
  return (
    <div className="min-w-0">
      <p className="truncate text-base font-medium">{item.name}</p>
      <div className="mt-0.5 flex flex-wrap gap-1.5">
        {item.dueToday && <Badge variant="inactive">Due today</Badge>}
        {item.recountNeeded && <Badge variant="destructive">Recount</Badge>}
        {item.line?.source === 'ASSUMED' && <Badge variant="outline">Assumed</Badge>}
      </div>
    </div>
  );
}

/**
 * "Fill with expected": ingredients never counted before take today's system quantity as their
 * first count (marked Assumed). Stock below zero and recount-flagged items still need a hand count.
 */
function FillExpected({ count }: { count: StockCountSheet }): ReactElement | null {
  const [confirming, setConfirming] = useState(false);
  const fill = useFillStockCountExpected();
  const saving = useIsMutating({ mutationKey: STOCK_COUNT_LINE_MUTATION }) > 0;
  const firsts = count.areas.flatMap((area) => area.items).filter((item) => item.firstCount);
  const fillable = firsts.filter((item) => !item.line && !item.recountNeeded).length;
  const handCount = firsts.filter((item) => !item.line && item.recountNeeded).length;
  if (fillable === 0) return null;
  const close = () => setConfirming(false);

  return (
    <>
      <Button variant="outline" size="lg" onClick={() => setConfirming(true)}>
        Fill {fillable} with expected
      </Button>
      <ContextualHelp topic="Fill with expected">
        {
          'Uses system quantities as assumed counts for eligible first-count items. Items flagged for a recount still need a manual count.'
        }
      </ContextualHelp>
      {confirming && (
        <Confirm
          title="Fill with expected quantities?"
          action={`Fill ${fillable}`}
          pending={saving}
          onClose={close}
          onConfirm={() => fill.mutate(count.id, { onSuccess: close })}
        >
          {fillable} ingredient{fillable === 1 ? ' that has' : 's that have'} never been counted get
          today&apos;s system quantity as their first count, marked Assumed. Loss Detective measures
          the next count from these numbers, so any error in them shows up there.
          {handCount > 0 &&
            ` ${handCount} still need${handCount === 1 ? 's' : ''} a hand count (stock below zero or a recount flag).`}
          {count.blind && ' This shows the expected quantities on a blind count.'} You can still
          overwrite any row by counting it.
        </Confirm>
      )}
    </>
  );
}

/** A liquid stocked in ml with a bottle size (REST-158). */
function isBottled(item: Pick<StockCountSheetItem, 'baseUnit' | 'unitVolumeMl'>): boolean {
  return item.baseUnit === 'ML' && Boolean(item.unitVolumeMl && Number(item.unitVolumeMl) > 0);
}

/** Moves focus to the next count field, which saves this one on blur. */
function focusNext(event: KeyboardEvent<HTMLInputElement>) {
  const fields = [...document.querySelectorAll<HTMLInputElement>('[data-count-field]')];
  const next = fields[fields.indexOf(event.currentTarget) + 1];
  if (next) next.focus();
  else event.currentTarget.blur();
}

function CountRow({ countId, item }: { countId: string; item: StockCountSheetItem }): ReactElement {
  const units = unitsFor(item);
  // REST-158: a liquid stocked in ml with a bottle size is counted in bottles first (ml and L
  // still work). Only this sheet: waste logging keeps its own default.
  const bottled = isBottled(item);
  const line = item.line;
  const saved = { value: line ? trim(line.enteredQuantity) : '', unit: line?.enteredUnit };
  // What the counter has typed but not saved yet; null shows the saved line.
  const [draft, setDraft] = useState<{ value: string; unit: Unit } | null>(null);
  const [error, setError] = useState<string>();
  const save = useSaveStockCountLine();
  const clear = useClearStockCountLine();
  const value = draft?.value ?? saved.value;
  const unit: Unit = draft?.unit ?? saved.unit ?? (bottled ? 'UNIT' : units[0]?.value) ?? 'UNIT';
  const hint = unitSizeHint(item);

  const commit = (next: { value: string; unit: Unit }) => {
    const text = next.value.trim();
    if (text === saved.value && (next.unit === saved.unit || !text)) {
      setDraft(null);
      return;
    }
    setError(undefined);
    if (!text) {
      clear.mutate({ countId, stockItemId: item.stockItemId }, { onSuccess: () => setDraft(null) });
      return;
    }
    const parsed = upsertStockCountLineRequestSchema.safeParse({ quantity: text, unit: next.unit });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Enter a quantity');
      return;
    }
    save.mutate(
      { countId, stockItemId: item.stockItemId, ...parsed.data },
      {
        // Keep anything typed while this was saving.
        onSuccess: () =>
          setDraft((current) =>
            current && current.value.trim() === text && current.unit === next.unit ? null : current,
          ),
        onError: (failure) => setError(getApiErrorMessage(failure, 'Could not save this count')),
      },
    );
  };

  const pending = save.isPending || clear.isPending;
  return (
    <li className="grid gap-3 px-4 py-3 sm:grid-cols-[1fr_auto] sm:items-center">
      <div className="min-w-0">
        <ItemName item={item} />
        {item.expectedQuantity !== null && (
          <p className="mt-1 text-sm text-muted-foreground">
            Expected{' '}
            {bottled && item.unitVolumeMl
              ? bottleVolumeLabel(Number(item.expectedQuantity), Number(item.unitVolumeMl))
              : baseQuantityLabel(item.expectedQuantity, item.baseUnit)}
          </p>
        )}
      </div>
      <div className="space-y-1">
        <div className="flex items-center gap-2">
          <Input
            data-count-field
            inputMode="decimal"
            enterKeyHint="next"
            autoComplete="off"
            aria-label={`${item.name} counted`}
            aria-invalid={Boolean(error)}
            placeholder="—"
            className="h-12 w-32 text-right text-lg tabular-nums"
            value={value}
            onChange={(event) => setDraft({ value: event.target.value, unit })}
            onBlur={() => draft && commit(draft)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                focusNext(event);
              }
            }}
          />
          <TomSelect
            aria-label={`${item.name} unit`}
            className="h-12 w-24 text-base"
            value={unit}
            onChange={(event) => {
              const next = { value, unit: event.target.value as Unit };
              setDraft(next);
              if (value.trim()) commit(next);
            }}
          >
            {units.map((option) => (
              <TomSelectOption key={option.value} value={option.value}>
                {option.label}
              </TomSelectOption>
            ))}
          </TomSelect>
          {line && !pending && (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={`Clear ${item.name}`}
              onClick={() => commit({ value: '', unit })}
            >
              <X aria-hidden />
            </Button>
          )}
        </div>
        <RowStatus>
          {error ? (
            <span className="text-destructive">{error}</span>
          ) : pending ? (
            'Saving…'
          ) : draft && draft.value.trim() !== saved.value ? (
            'Not saved yet'
          ) : line?.source === 'ASSUMED' ? (
            `From system stock · ${line.countedBy.name} · ${clock(line.countedAt)}`
          ) : line ? (
            <span className="inline-flex items-center gap-1">
              <Check className="size-3.5 text-green-600" aria-hidden />
              {line.countedBy.name} · {clock(line.countedAt)}
            </span>
          ) : (
            hint
          )}
        </RowStatus>
      </div>
    </li>
  );
}

function RowStatus({ children }: { children: ReactNode }): ReactElement {
  return (
    <p className="min-h-4 text-right text-xs text-muted-foreground" aria-live="polite">
      {children}
    </p>
  );
}

function ResultRow({ item }: { item: StockCountSheetItem }): ReactElement {
  const line = item.line;
  const difference = line?.difference ? Number(line.difference) : null;
  return (
    <li className="grid gap-2 px-4 py-3 sm:grid-cols-[1fr_auto] sm:items-center">
      <ItemName item={item} />
      {line ? (
        <dl className="grid grid-cols-3 gap-4 text-right text-sm tabular-nums">
          <div>
            <dt className="text-xs text-muted-foreground">Counted</dt>
            <dd className="font-medium">
              {baseQuantityLabel(line.countedQuantity, item.baseUnit)}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Expected</dt>
            <dd>
              {line.systemQuantity ? baseQuantityLabel(line.systemQuantity, item.baseUnit) : '—'}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Difference</dt>
            <dd
              className={cn(
                'font-medium',
                difference !== null && difference < 0 && 'text-destructive',
                difference !== null && difference > 0 && 'text-green-700 dark:text-green-400',
              )}
            >
              {difference === null
                ? '—'
                : `${difference > 0 ? '+' : ''}${baseQuantityLabel(String(difference), item.baseUnit)}`}
            </dd>
          </div>
        </dl>
      ) : (
        <p className="text-sm text-muted-foreground">Not counted</p>
      )}
    </li>
  );
}

function VariancePreview({ countId }: { countId: string }): ReactElement | null {
  const { can } = usePermissions();
  const canSeeLoss = can(Permission.LOSS_READ);
  const analyses = useLossAnalyses(1, canSeeLoss);
  const summary = analyses.data?.data.find((a) => a.countId === countId);
  const detail = useLossAnalysis(summary?.id, canSeeLoss && Boolean(summary));

  if (!canSeeLoss || !detail.data) return null;
  const analysis = detail.data;
  const flagged = analysis.variances.filter((v) => v.status !== 'OK' && v.status !== 'FIRST_COUNT');

  return (
    <section aria-label="Variance preview" className="mt-4 space-y-3 rounded-xl border bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="flex items-center gap-1.5 text-sm font-semibold">
            <SearchCheck className="size-4 text-indigo-600 dark:text-indigo-400" aria-hidden />
            Variance preview
          </h2>
          <p className="text-xs text-muted-foreground">
            Total loss {signedRupees(analysis.kpis.totalLoss)} · {analysis.kpis.critical} critical ·{' '}
            {analysis.kpis.watch} watch · {analysis.kpis.check} check
          </p>
        </div>
        <Link
          href={`/inventory/loss?analysis=${analysis.id}`}
          className={buttonVariants({ size: 'sm', variant: 'outline' })}
        >
          Open in Loss Detective
        </Link>
      </div>

      {flagged.length > 0 ? (
        <ul className="divide-y rounded-lg border">
          {flagged.slice(0, 5).map((row) => (
            <li
              key={row.id}
              className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm"
            >
              <div className="flex items-center gap-2">
                <Link
                  href={`/inventory/loss/ingredients/${row.stockItemId}?analysis=${analysis.id}`}
                  className="font-medium hover:underline"
                >
                  {row.name}
                </Link>
                <VarianceStatusBadge status={row.status} />
              </div>
              <div className="flex items-center gap-3 text-xs tabular-nums">
                {row.variance !== null && (
                  <span className="text-muted-foreground">
                    {baseQuantityLabel(row.variance, row.baseUnit)}
                    {row.variancePct ? ` (${row.variancePct}%)` : ''}
                  </span>
                )}
                {row.lossAmount !== null && (
                  <span className="font-semibold">{signedRupees(row.lossAmount)}</span>
                )}
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-xs text-muted-foreground">
          {analysis.variances.every((v) => v.status === 'FIRST_COUNT')
            ? 'First count recorded. Variance windows will appear after the next count.'
            : 'All counted ingredients are within tolerance.'}
        </p>
      )}
    </section>
  );
}

function ClosedBanner({ count }: { count: StockCountSheet }): ReactElement | null {
  if (count.status === 'DRAFT') return null;
  const text =
    count.status === 'CANCELLED'
      ? 'This count was cancelled. Nothing was changed.'
      : count.appliedAt && count.appliedBy
        ? `Applied to stock by ${count.appliedBy.name}, ${when(count.appliedAt)}.`
        : `Submitted by ${count.submittedBy?.name ?? '—'}${count.submittedAt ? `, ${when(count.submittedAt)}` : ''}. Stock has not changed yet: apply the counts when you are happy with them.`;
  return <p className="mt-4 rounded-xl border bg-muted/40 px-4 py-3 text-sm">{text}</p>;
}

function ActionBar({ count }: { count: StockCountSheet }): ReactElement | null {
  const [confirm, setConfirm] = useState<'submit' | 'apply' | 'cancel' | null>(null);
  const saving = useIsMutating({ mutationKey: STOCK_COUNT_LINE_MUTATION }) > 0;
  const submit = useSubmitStockCount();
  const apply = useApplyStockCount();
  const cancel = useCancelStockCount();
  const close = () => setConfirm(null);

  const lines = count.areas.flatMap((area) => area.items).flatMap((item) => item.line ?? []);
  const changes = lines.filter((line) => line.difference && Number(line.difference) !== 0).length;
  const uncounted = count.totalItems - count.countedItems;

  let actions: ReactNode = null;
  if (count.status === 'DRAFT') {
    actions = (
      <>
        <Button variant="outline" size="lg" onClick={() => setConfirm('cancel')}>
          Cancel count
        </Button>
        <Button size="lg" disabled={count.countedItems === 0} onClick={() => setConfirm('submit')}>
          Submit count
        </Button>
        <ContextualHelp topic="Submit count">
          {'Records the completed count for review. Applying the count updates inventory.'}
        </ContextualHelp>
      </>
    );
  } else if (count.status === 'SUBMITTED' && !count.appliedAt) {
    actions = (
      <>
        <Button size="lg" onClick={() => setConfirm('apply')}>
          Apply counts to stock
        </Button>
        <ContextualHelp topic="Apply counts to stock">
          Posts the difference between the counted and expected quantities as a stock adjustment.
        </ContextualHelp>
      </>
    );
  }
  if (!actions) return null;

  return (
    <>
      <div className="sticky bottom-0 z-20 -mx-4 mt-6 flex justify-end gap-2 border-t bg-background/95 px-4 py-3 backdrop-blur sm:-mx-6 sm:px-6">
        {actions}
      </div>
      {confirm === 'submit' && (
        <Confirm
          title={`Submit ${stockCountLabel(count.number)}?`}
          action="Submit count"
          pending={submit.isPending || saving}
          onClose={close}
          onConfirm={() => submit.mutate(count.id, { onSuccess: close })}
        >
          {count.countedItems} of {count.totalItems} ingredients are counted.
          {uncounted > 0 && ' Ingredients not counted are left out.'} The count can&apos;t be edited
          after this. Stock doesn&apos;t change until you apply the counts.
        </Confirm>
      )}
      {confirm === 'apply' && (
        <Confirm
          title="Apply counts to stock?"
          action="Apply to stock"
          pending={apply.isPending}
          onClose={close}
          onConfirm={() => apply.mutate(count.id, { onSuccess: close })}
        >
          {changes === 0
            ? 'Every counted ingredient matches the system, so stock stays as it is.'
            : `Stock for ${changes} ingredient${changes === 1 ? '' : 's'} moves to the counted amount as an adjustment.`}{' '}
          Sales since each ingredient was counted are kept. This can only be done once.
        </Confirm>
      )}
      {confirm === 'cancel' && (
        <Confirm
          title={`Cancel ${stockCountLabel(count.number)}?`}
          action="Cancel count"
          destructive
          pending={cancel.isPending}
          onClose={close}
          onConfirm={() => cancel.mutate(count.id, { onSuccess: close })}
        >
          The {count.countedItems} counted ingredient{count.countedItems === 1 ? '' : 's'} will be
          discarded. Stock doesn&apos;t change.
        </Confirm>
      )}
    </>
  );
}

function Confirm({
  title,
  action,
  destructive,
  pending,
  onClose,
  onConfirm,
  children,
}: {
  title: string;
  action: string;
  destructive?: boolean;
  pending: boolean;
  onClose: () => void;
  onConfirm: () => void;
  children: ReactNode;
}): ReactElement {
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !pending) onClose();
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{children}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" disabled={pending} onClick={onClose}>
            Back
          </Button>
          <Button
            variant={destructive ? 'destructive' : 'default'}
            disabled={pending}
            onClick={onConfirm}
          >
            {pending ? 'Working…' : action}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
