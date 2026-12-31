'use client';

import { lossCaseLabel, type LossIngredientDetail, type LossRecordRef } from '@rms/api-contract';
import { Permission } from '@rms/permissions';
import { ExternalLink } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { type ReactElement, useMemo, useState } from 'react';

import { PageHeader } from '@/components/PageHeader';
import { buttonVariants } from '@/components/ui/button';
import { ContextualHelp } from '@/components/ui/contextual-help';
import usePermissionGuard from '@/hooks/auth/usePermissionGuard';
import { getApiErrorMessage } from '@/lib/api-error';
import { useLossAnalyses, useLossIngredient } from '@/services/api/requests/loss';

import EvidenceDrawer from './EvidenceDrawer';
import {
  baseQuantityLabel,
  ReceiptMatchBadge,
  rupees,
  shortDate,
  shortDateTime,
  signedRupees,
  VarianceStatusBadge,
} from './loss-ui';

export default function IngredientDetail({
  stockItemId,
}: {
  stockItemId: string;
}): ReactElement | null {
  const allowed = usePermissionGuard([Permission.LOSS_READ]);
  const searchParams = useSearchParams();
  const requestedAnalysis = searchParams.get('analysis') ?? undefined;
  const analyses = useLossAnalyses(1, allowed && !requestedAnalysis);
  const analysisId = requestedAnalysis ?? analyses.data?.data[0]?.id;

  const query = useLossIngredient(analysisId, stockItemId, allowed);
  const [drawerRecord, setDrawerRecord] = useState<LossRecordRef | null>(null);

  if (!allowed) return null;

  if (!requestedAnalysis && analyses.isPending) {
    return (
      <div className="mx-auto w-full max-w-6xl px-4 py-10 text-center text-sm text-muted-foreground">
        Loading analysis…
      </div>
    );
  }
  if (!analysisId) {
    return (
      <div className="mx-auto w-full max-w-6xl px-4 py-10 text-center text-sm">
        <p className="text-muted-foreground">No submitted count analysis is available yet.</p>
        <Link href="/inventory/loss" className="mt-2 inline-block underline">
          Back to Loss Detective
        </Link>
      </div>
    );
  }
  if (query.isPending) {
    return (
      <div className="mx-auto w-full max-w-6xl px-4 py-10 text-center text-sm text-muted-foreground">
        <PageHeader
          title="Ingredient"
          back={{ label: 'Back to Loss Detective', href: `/inventory/loss?analysis=${analysisId}` }}
        />
        Loading ingredient breakdown…
      </div>
    );
  }
  if (query.isError || !query.data) {
    return (
      <div className="mx-auto w-full max-w-6xl px-4 py-10 text-center text-sm">
        <PageHeader
          title="Ingredient"
          back={{ label: 'Back to Loss Detective', href: `/inventory/loss?analysis=${analysisId}` }}
        />
        <p className="text-destructive">
          {getApiErrorMessage(query.error, 'Could not load ingredient details.')}
        </p>
        <Link
          href={`/inventory/loss?analysis=${analysisId}`}
          className="mt-2 inline-block underline"
        >
          Back to Loss Detective
        </Link>
      </div>
    );
  }

  const data = query.data;
  const { variance } = data;

  return (
    <div className="mx-auto w-full max-w-6xl space-y-6 px-4 pt-2 pb-6 sm:px-6">
      <PageHeader
        title={variance.name}
        back={{
          label: 'Back to Loss Detective',
          href: `/inventory/loss?analysis=${data.analysisId}`,
        }}
        meta={
          <>
            {variance.windowStart
              ? `${shortDateTime(variance.windowStart)} → ${shortDateTime(variance.windowEnd)}`
              : `First count on ${shortDateTime(variance.windowEnd)}`}
            {variance.unitCost !== null &&
              ` · Cost ${rupees(variance.unitCost)} / ${variance.baseUnit.toLowerCase()}`}
          </>
        }
        actions={
          <>
            <VarianceStatusBadge status={variance.status} />
            {variance.caseId && variance.caseNumber !== null && (
              <Link
                href={`/inventory/loss/cases/${variance.caseId}`}
                className={buttonVariants({ size: 'sm' })}
              >
                Open {lossCaseLabel(variance.caseNumber)}
                <ExternalLink className="size-3.5" aria-hidden />
              </Link>
            )}
          </>
        }
      />

      <WaterfallCard data={data} />

      <div className="grid gap-5 lg:grid-cols-2">
        <HeatmapCard data={data} />
        <ReceiptsCard data={data} onOpenReceipt={setDrawerRecord} />
      </div>

      <DishesCard data={data} />

      <EvidenceDrawer record={drawerRecord} onClose={() => setDrawerRecord(null)} />
    </div>
  );
}

function WaterfallCard({ data }: { data: LossIngredientDetail }): ReactElement {
  const { variance, voidOutcomes } = data;
  const unit = variance.baseUnit;
  const actual = Number(variance.actual ?? 0);
  const theoretical = Number(variance.theoretical ?? 0);
  const maxBar = Math.max(1, actual, theoretical);
  const gapVal = variance.variance !== null ? Number(variance.variance) : null;

  const outcomeTotal =
    Number(voidOutcomes.unresolved) +
    Number(voidOutcomes.servedElsewhere) +
    Number(voidOutcomes.loggedAsWaste) +
    Number(voidOutcomes.returned);

  const steps: { label: string; value: string; sign?: string; tone?: string }[] = [
    {
      label: 'Opening',
      value: variance.opening !== null ? baseQuantityLabel(variance.opening, unit) : '—',
    },
    { label: 'Received', sign: '+', value: baseQuantityLabel(variance.received, unit) },
    { label: 'Waste', sign: '−', value: baseQuantityLabel(variance.waste, unit) },
    { label: 'Closing', sign: '−', value: baseQuantityLabel(variance.closing, unit) },
    {
      label: 'Actual usage',
      sign: '=',
      value: variance.actual !== null ? baseQuantityLabel(variance.actual, unit) : '—',
      tone: 'font-semibold',
    },
    {
      label: 'Theoretical (sales)',
      value: baseQuantityLabel(variance.theoretical, unit),
      tone: 'font-semibold',
    },
    {
      label: gapVal !== null && gapVal < 0 ? 'Surplus' : 'Unexplained gap',
      value:
        gapVal !== null
          ? `${gapVal < 0 ? '−' : ''}${baseQuantityLabel(String(Math.abs(gapVal)), unit)}${
              variance.variancePct ? ` (${variance.variancePct}%)` : ''
            }`
          : '—',
      tone:
        gapVal !== null && gapVal > 0
          ? 'font-bold text-red-700 dark:text-red-400'
          : gapVal !== null && gapVal < 0
            ? 'font-bold text-blue-700 dark:text-blue-400'
            : 'font-semibold',
    },
  ];

  return (
    <section aria-label="Stock waterfall" className="space-y-4 rounded-xl border bg-card p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="flex items-center gap-1">
          <h2 className="text-sm font-semibold">Stock math waterfall</h2>
          <ContextualHelp topic="Stock math" besideLabel>
            {
              'Theoretical usage comes from recorded activity and recipes. Actual usage comes from the change in stock after accounting for movements.'
            }
          </ContextualHelp>
        </div>
        {variance.lossAmount !== null && (
          <span className="text-sm font-semibold tabular-nums">
            Financial impact: {signedRupees(variance.lossAmount)}
          </span>
        )}
      </div>

      <div className="grid gap-2 sm:grid-cols-4 lg:grid-cols-7">
        {steps.map((s) => (
          <div key={s.label} className="rounded-lg border bg-muted/30 p-3">
            <p className="text-xs text-muted-foreground">
              {s.sign ? `${s.sign} ` : ''}
              {s.label}
            </p>
            <p className={`mt-1 text-sm tabular-nums ${s.tone ?? 'font-medium'}`}>{s.value}</p>
          </div>
        ))}
      </div>

      {variance.actual !== null && (
        <div className="space-y-2 pt-1">
          <div className="space-y-1">
            <div className="flex justify-between text-xs">
              <span className="text-muted-foreground">Actual usage</span>
              <span className="font-medium tabular-nums">
                {baseQuantityLabel(variance.actual, unit)}
              </span>
            </div>
            <div className="h-3 overflow-hidden rounded-full bg-muted">
              <div
                className="h-full rounded-full bg-slate-700 dark:bg-slate-300"
                style={{
                  width: `${Math.min(100, Math.round((Math.max(0, actual) / maxBar) * 100))}%`,
                }}
              />
            </div>
          </div>

          <div className="space-y-1">
            <div className="flex justify-between text-xs">
              <span className="text-muted-foreground">
                Theoretical usage + post-cooking void gap
              </span>
              <span className="font-medium tabular-nums">
                {baseQuantityLabel(variance.theoretical, unit)}
                {Number(variance.voidedCooked) > 0 &&
                  ` + ${baseQuantityLabel(variance.voidedCooked, unit)} voided`}
              </span>
            </div>
            <div className="flex h-3 overflow-hidden rounded-full bg-muted">
              <div
                className="h-full bg-emerald-600 dark:bg-emerald-500"
                style={{
                  width: `${Math.min(100, Math.round((Math.max(0, theoretical) / maxBar) * 100))}%`,
                }}
                title={`Theoretical: ${baseQuantityLabel(variance.theoretical, unit)}`}
              />
              {Number(variance.voidedCooked) > 0 && (
                <div
                  className="h-full bg-red-500 dark:bg-red-400"
                  style={{
                    width: `${Math.min(
                      100,
                      Math.round((Math.max(0, Number(variance.voidedCooked)) / maxBar) * 100),
                    )}%`,
                  }}
                  title={`Voided cooked (unaccounted): ${baseQuantityLabel(variance.voidedCooked, unit)}`}
                />
              )}
            </div>
          </div>
        </div>
      )}

      <div className="border-t pt-3">
        <p className="mb-2 text-xs font-semibold tracking-wider text-muted-foreground uppercase">
          Voids after cooking by resolution outcome
          {outcomeTotal === 0 && ' · None in this window'}
        </p>
        <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
          <OutcomeChip
            label="Unresolved"
            value={baseQuantityLabel(voidOutcomes.unresolved, unit)}
            tone="red"
          />
          <OutcomeChip
            label="Served elsewhere"
            value={baseQuantityLabel(voidOutcomes.servedElsewhere, unit)}
            tone="amber"
          />
          <OutcomeChip
            label="Logged as waste"
            value={baseQuantityLabel(voidOutcomes.loggedAsWaste, unit)}
            tone="green"
          />
          <OutcomeChip
            label="Returned to stock"
            value={baseQuantityLabel(voidOutcomes.returned, unit)}
            tone="blue"
          />
        </div>
      </div>
    </section>
  );
}

function OutcomeChip({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone: 'red' | 'amber' | 'green' | 'blue';
}): ReactElement {
  const cls =
    tone === 'red'
      ? 'border-red-200 bg-red-50/70 text-red-900 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200'
      : tone === 'amber'
        ? 'border-amber-200 bg-amber-50/70 text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200'
        : tone === 'green'
          ? 'border-emerald-200 bg-emerald-50/70 text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-200'
          : 'border-blue-200 bg-blue-50/70 text-blue-900 dark:border-blue-900/60 dark:bg-blue-950/40 dark:text-blue-200';
  return (
    <div className={`rounded-lg border px-3 py-2 ${cls}`}>
      <p className="opacity-80">{label}</p>
      <p className="mt-0.5 text-sm font-semibold tabular-nums">{value}</p>
    </div>
  );
}

function HeatmapCard({ data }: { data: LossIngredientDetail }): ReactElement {
  const unit = data.variance.baseUnit;
  const { periods, cells } = data.heatmap;

  const days = useMemo(() => {
    const byDay = new Map<
      string,
      { day: string; weekday: string; byPeriod: Map<string, { served: string; voided: string }> }
    >();
    for (const c of cells) {
      const entry = byDay.get(c.day) ?? {
        day: c.day,
        weekday: c.weekday,
        byPeriod: new Map(),
      };
      entry.byPeriod.set(c.period, { served: c.served, voided: c.voided });
      byDay.set(c.day, entry);
    }
    return [...byDay.values()];
  }, [cells]);

  const maxVoided = Math.max(1, ...cells.map((c) => Number(c.voided)));

  return (
    <section aria-label="Day by shift heatmap" className="rounded-xl border bg-card p-4">
      <h2 className="text-sm font-semibold">Day × shift usage & suspicious voids</h2>
      <p className="mt-0.5 text-xs text-muted-foreground">
        Red highlight marks shifts with unresolved or served-elsewhere voids.
      </p>

      {days.length === 0 ? (
        <p className="py-8 text-center text-sm text-muted-foreground">
          No sales or post-cooking voids recorded in this window.
        </p>
      ) : (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b text-muted-foreground">
                <th className="py-2 pr-2 font-semibold">Day</th>
                {periods.map((period) => (
                  <th key={period} className="px-2 py-2 text-right font-semibold">
                    {period}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y">
              {days.map((row) => (
                <tr key={row.day}>
                  <td className="py-2 pr-2 font-medium whitespace-nowrap tabular-nums">
                    {row.weekday} {row.day.slice(5)}
                  </td>
                  {periods.map((period) => {
                    const cell = row.byPeriod.get(period);
                    const voided = Number(cell?.voided ?? 0);
                    const intensity = voided > 0 ? Math.max(0.15, voided / maxVoided) : 0;
                    return (
                      <td key={period} className="px-1.5 py-1.5 text-right tabular-nums">
                        {cell ? (
                          <div
                            className="rounded px-2 py-1"
                            style={
                              voided > 0
                                ? {
                                    backgroundColor: `rgba(220, 38, 38, ${Math.min(0.35, intensity * 0.35)})`,
                                  }
                                : undefined
                            }
                          >
                            <div className="text-muted-foreground">
                              {baseQuantityLabel(cell.served, unit)}
                            </div>
                            {voided > 0 && (
                              <div className="font-semibold text-red-700 dark:text-red-300">
                                −{baseQuantityLabel(cell.voided, unit)} void
                              </div>
                            )}
                          </div>
                        ) : (
                          <span className="text-muted-foreground/50">—</span>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function ReceiptsCard({
  data,
  onOpenReceipt,
}: {
  data: LossIngredientDetail;
  onOpenReceipt: (ref: LossRecordRef) => void;
}): ReactElement {
  const unit = data.variance.baseUnit;
  return (
    <section aria-label="Receipts and purchase orders" className="rounded-xl border bg-card p-4">
      <h2 className="text-sm font-semibold">Goods receipts vs purchase orders</h2>
      <p className="mt-0.5 text-xs text-muted-foreground">
        Checks whether received stock matched the ordered quantity.
      </p>

      {data.receipts.length === 0 ? (
        <p className="py-8 text-center text-sm text-muted-foreground">
          No receipts recorded in this window.
        </p>
      ) : (
        <ul className="mt-3 divide-y">
          {data.receipts.map((receipt, index) => (
            <li
              key={`${receipt.receiptId}-${index}`}
              className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm"
            >
              <div>
                <button
                  type="button"
                  onClick={() =>
                    onOpenReceipt({
                      type: 'receipt',
                      id: receipt.receiptId,
                      label: receipt.label,
                    })
                  }
                  className="font-medium hover:underline"
                >
                  {receipt.label}
                </button>
                <p className="text-xs text-muted-foreground">{shortDate(receipt.receivedAt)}</p>
              </div>
              <div className="flex items-center gap-2.5">
                <span className="font-medium tabular-nums">
                  {baseQuantityLabel(receipt.quantity, unit)}
                </span>
                <ReceiptMatchBadge match={receipt.match} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function DishesCard({ data }: { data: LossIngredientDetail }): ReactElement {
  const unit = data.variance.baseUnit;
  const total = Math.max(1, Number(data.variance.theoretical));

  return (
    <section aria-label="Dish breakdown" className="rounded-xl border bg-card p-4">
      <h2 className="text-sm font-semibold">Dishes driving theoretical usage</h2>
      {data.dishes.length === 0 ? (
        <p className="py-6 text-center text-sm text-muted-foreground">
          No recipe sales recorded for this ingredient in the window.
        </p>
      ) : (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b text-xs text-muted-foreground uppercase">
              <tr>
                <th className="py-2 pr-3 font-semibold">Dish</th>
                <th className="px-3 py-2 text-right font-semibold">Portions</th>
                <th className="px-3 py-2 text-right font-semibold">Usage</th>
                <th className="py-2 pl-3 text-right font-semibold">Share</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {data.dishes.map((dish, index) => {
                const share = Math.round((Number(dish.quantity) / total) * 1000) / 10;
                return (
                  <tr key={`${dish.menuItemId ?? dish.name}-${dish.variantName ?? ''}-${index}`}>
                    <td className="py-2 pr-3 font-medium">
                      {dish.name}
                      {dish.variantName && (
                        <span className="ml-1.5 text-xs text-muted-foreground">
                          ({dish.variantName})
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">{dish.portions}</td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {baseQuantityLabel(dish.quantity, unit)}
                    </td>
                    <td className="py-2 pl-3 text-right text-muted-foreground tabular-nums">
                      {share}%
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
