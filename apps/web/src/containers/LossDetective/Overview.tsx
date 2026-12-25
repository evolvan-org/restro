'use client';

import {
  type LossAnalysisDetail,
  lossCaseLabel,
  type LossVarianceRow,
  type LossVarianceStatus,
} from '@rms/api-contract';
import { Permission } from '@rms/permissions';
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  Clock,
  Flag,
  FolderSearch,
  History,
  Info,
  Loader2,
  Search,
  Settings,
  Sparkles,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { type ReactElement, useMemo, useState } from 'react';

import HubTabs from '@/components/HubTabs';
import { Badge } from '@/components/ui/badge';
import { Button, buttonVariants } from '@/components/ui/button';
import { ContextualHelp } from '@/components/ui/contextual-help';
import { Input } from '@/components/ui/input';
import { TomSelect, TomSelectOption } from '@/components/ui/tom-select';
import usePermissionGuard from '@/hooks/auth/usePermissionGuard';
import usePermissions from '@/hooks/auth/usePermissions';
import { getApiErrorMessage } from '@/lib/api-error';
import {
  useAnalyseLossAnalysis,
  useLossAnalyses,
  useLossAnalysis,
  useLossCases,
  useLossFlags,
  useRetryLossAnalysisSummary,
} from '@/services/api/requests/loss';

import FlagsTab from './FlagsTab';
import {
  baseQuantityLabel,
  CaseStatusBadge,
  ConfidenceBadge,
  rupees,
  shortDate,
  shortDateTime,
  signedRupees,
  VarianceStatusBadge,
} from './loss-ui';

type SortKey =
  'name' | 'status' | 'actual' | 'theoretical' | 'variance' | 'variancePct' | 'lossAmount';
type Tab = 'overview' | 'cases' | 'flags';

const STATUS_RANK: Record<LossVarianceStatus, number> = {
  CRITICAL: 0,
  WATCH: 1,
  NEEDS_COST: 2,
  CHECK: 3,
  OK: 4,
  FIRST_COUNT: 5,
};

function num(value: string | null): number {
  if (value === null) return Number.NEGATIVE_INFINITY;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : Number.NEGATIVE_INFINITY;
}

export default function LossDetectiveOverview(): ReactElement | null {
  const allowed = usePermissionGuard([Permission.LOSS_READ]);
  const { can } = usePermissions();
  const router = useRouter();
  const searchParams = useSearchParams();

  const initialTab: Tab =
    searchParams.get('tab') === 'flags'
      ? 'flags'
      : searchParams.get('tab') === 'cases'
        ? 'cases'
        : 'overview';
  const [tab, setTab] = useState<Tab>(initialTab);

  const analysesQuery = useLossAnalyses(1, allowed);
  const analyses = analysesQuery.data?.data ?? [];
  const requestedId = searchParams.get('analysis') ?? undefined;
  const selectedId =
    requestedId && analyses.some((a) => a.id === requestedId) ? requestedId : analyses[0]?.id;
  const latestId = analyses[0]?.id;
  const isPastWindow = Boolean(selectedId && latestId && selectedId !== latestId);

  const analysisQuery = useLossAnalysis(selectedId, allowed);
  const flagsPeek = useLossFlags({ page: 1, pageSize: 1 }, allowed);
  const casesQuery = useLossCases({ page: 1, pageSize: 20 }, allowed && tab === 'cases');

  const [howOpen, setHowOpen] = useState(false);

  if (!allowed) return null;

  const newFlagCount = flagsPeek.data?.newCount ?? 0;

  const selectWindow = (nextId: string) => {
    const params = new URLSearchParams(searchParams.toString());
    params.set('analysis', nextId);
    router.replace(`/inventory/loss?${params.toString()}`);
  };

  const switchTab = (next: Tab) => {
    setTab(next);
    const params = new URLSearchParams(searchParams.toString());
    if (next === 'overview') params.delete('tab');
    else params.set('tab', next);
    const qs = params.toString();
    router.replace(qs ? `/inventory/loss?${qs}` : '/inventory/loss');
  };

  return (
    <div className="mx-auto w-full max-w-7xl space-y-5 px-4 py-6 sm:px-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="font-heading text-2xl font-semibold tracking-tight">
              Loss Detective{' '}
              <ContextualHelp topic="Loss Detective">
                {
                  'Compare recorded stock usage with recipe-based expectations and review flagged differences.'
                }
              </ContextualHelp>
            </h1>
            <Badge variant="secondary" className="text-[11px] font-semibold">
              NEW
            </Badge>
          </div>
          <p className="text-sm text-muted-foreground">
            Compares counted stock against recipe sales, receipts and post-cooking voids.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {analyses.length > 0 && (
            <div className="flex items-center gap-2">
              <label
                htmlFor="loss-window-picker"
                className="text-xs font-medium text-muted-foreground"
              >
                Window
              </label>
              <TomSelect
                id="loss-window-picker"
                aria-label="Count window"
                value={selectedId ?? ''}
                onChange={(e) => selectWindow(e.target.value)}
                className="h-9 min-w-48 text-sm"
              >
                {analyses.map((a, index) => (
                  <TomSelectOption key={a.id} value={a.id}>
                    {a.countLabel} · {shortDate(a.computedAt)}
                    {index === 0 ? ' (Latest)' : ''}
                  </TomSelectOption>
                ))}
              </TomSelect>
            </div>
          )}
          {can(Permission.STOCK_COUNT_WRITE) && (
            <Link
              href="/inventory/stock-count"
              className={buttonVariants({ variant: 'outline', size: 'sm' })}
            >
              <ClipboardCheck aria-hidden />
              Stock count
            </Link>
          )}
          <Link
            href="/restaurant/settings/loss-detective"
            className={buttonVariants({ variant: 'outline', size: 'sm' })}
          >
            <Settings aria-hidden />
            Settings
          </Link>
        </div>
      </header>
      {/* REST-176: move into the sticky page toolbar once it lands. */}
      <HubTabs hub="inventory" />

      <nav
        data-tour="loss-sections"
        aria-label="Loss Detective sections"
        className="flex flex-wrap items-center gap-1 rounded-xl border bg-card p-1.5"
      >
        <Button
          type="button"
          variant={tab === 'overview' ? 'secondary' : 'ghost'}
          size="sm"
          onClick={() => switchTab('overview')}
        >
          <FolderSearch aria-hidden />
          Overview
        </Button>
        <Button
          type="button"
          variant={tab === 'cases' ? 'secondary' : 'ghost'}
          size="sm"
          onClick={() => switchTab('cases')}
        >
          Cases
        </Button>
        <Button
          type="button"
          variant={tab === 'flags' ? 'secondary' : 'ghost'}
          size="sm"
          onClick={() => switchTab('flags')}
        >
          <Flag aria-hidden />
          Live flags
          {newFlagCount > 0 && (
            <span className="ml-1 rounded-full bg-indigo-600 px-1.5 py-0.5 text-[10px] font-bold text-white">
              {newFlagCount}
            </span>
          )}
        </Button>
      </nav>

      {tab === 'flags' ? (
        <FlagsTab />
      ) : tab === 'cases' ? (
        <CasesTab
          isPending={casesQuery.isPending}
          isError={casesQuery.isError}
          error={casesQuery.error}
          cases={casesQuery.data?.data ?? []}
        />
      ) : (
        <OverviewContent
          analysesLoading={analysesQuery.isPending}
          analysesError={analysesQuery.isError ? analysesQuery.error : null}
          analysesCount={analyses.length}
          analysisQuery={analysisQuery}
          isPastWindow={isPastWindow}
          latestId={latestId}
          onJumpLatest={() => latestId && selectWindow(latestId)}
          onSelectWindow={selectWindow}
          canCount={can(Permission.STOCK_COUNT_WRITE)}
          canAnalyse={can(Permission.LOSS_MANAGE)}
          howOpen={howOpen}
          onToggleHow={() => setHowOpen((v) => !v)}
        />
      )}
    </div>
  );
}

function OverviewContent({
  analysesLoading,
  analysesError,
  analysesCount,
  analysisQuery,
  isPastWindow,
  latestId,
  onJumpLatest,
  onSelectWindow,
  canCount,
  canAnalyse,
  howOpen,
  onToggleHow,
}: {
  analysesLoading: boolean;
  analysesError: unknown;
  analysesCount: number;
  analysisQuery: ReturnType<typeof useLossAnalysis>;
  isPastWindow: boolean;
  latestId: string | undefined;
  onJumpLatest: () => void;
  onSelectWindow: (id: string) => void;
  canCount: boolean;
  canAnalyse: boolean;
  howOpen: boolean;
  onToggleHow: () => void;
}): ReactElement {
  if (analysesLoading) {
    return (
      <div className="rounded-xl border bg-card px-4 py-12 text-center text-sm text-muted-foreground">
        Loading Loss Detective…
      </div>
    );
  }
  if (analysesError) {
    return (
      <div className="rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-6 text-sm text-destructive">
        {getApiErrorMessage(analysesError, 'Could not load Loss Detective analyses.')}
      </div>
    );
  }
  if (analysesCount === 0) {
    return (
      <div className="space-y-4">
        <div className="rounded-xl border bg-card px-6 py-10 text-center">
          <ClipboardCheck className="mx-auto size-9 text-muted-foreground/70" aria-hidden />
          <h2 className="mt-3 text-lg font-semibold">No submitted stock counts yet</h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">
            Loss Detective measures real usage between two submitted counts. Start and submit your
            first count to establish opening quantities.
          </p>
          {canCount && (
            <Link
              href="/inventory/stock-count"
              className={buttonVariants({ size: 'lg', className: 'mt-4' })}
            >
              Start a stock count
            </Link>
          )}
        </div>
        <HowItWorks open={howOpen} onToggle={onToggleHow} defaultOpen />
      </div>
    );
  }

  if (analysisQuery.isPending) {
    return (
      <div className="rounded-xl border bg-card px-4 py-12 text-center text-sm text-muted-foreground">
        Loading count analysis…
      </div>
    );
  }
  if (analysisQuery.isError || !analysisQuery.data) {
    return (
      <div className="rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-6 text-sm text-destructive">
        {getApiErrorMessage(analysisQuery.error, 'Could not load this analysis.')}
      </div>
    );
  }

  const analysis = analysisQuery.data;
  const { kpis, variances } = analysis;
  const allFirstCount =
    variances.length > 0 && variances.every((row) => row.status === 'FIRST_COUNT');
  const allWithinTolerance =
    !allFirstCount &&
    variances.length > 0 &&
    kpis.critical === 0 &&
    kpis.watch === 0 &&
    kpis.check === 0 &&
    kpis.needsCost === 0;

  return (
    <div className="space-y-5">
      {/* Window metadata bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium text-foreground">{analysis.countLabel}</span>
          <span>·</span>
          <span>
            Counted {analysis.countedBy ? `by ${analysis.countedBy}, ` : ''}
            {shortDateTime(analysis.computedAt)}
          </span>
        </div>
        <Badge variant="outline" className="tabular-nums">
          Coverage: {analysis.countedItems} / {analysis.activeItems} items ({kpis.coveragePct}%)
        </Badge>
      </div>

      {/* State banners */}
      {isPastWindow && latestId && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-300/60 bg-amber-50/70 px-4 py-2.5 text-sm dark:border-amber-900/60 dark:bg-amber-950/30">
          <span className="inline-flex items-center gap-2">
            <History className="size-4 text-amber-700 dark:text-amber-300" aria-hidden />
            Viewing past window <strong>{analysis.countLabel}</strong> (read-only).
          </span>
          <Button type="button" size="sm" variant="outline" onClick={onJumpLatest}>
            Jump to latest
          </Button>
        </div>
      )}

      {!analysis.analysedAt && <AnalyseBanner analysis={analysis} canAnalyse={canAnalyse} />}

      {analysis.status === 'ANALYSING' && (
        <div className="flex items-center gap-2.5 rounded-xl border border-indigo-200 bg-indigo-50/70 px-4 py-3 text-sm dark:border-indigo-900/60 dark:bg-indigo-950/30">
          <Loader2
            className="size-4 animate-spin text-indigo-600 dark:text-indigo-400"
            aria-hidden
          />
          <span>
            Analysing critical variances and writing AI case summaries… This updates automatically.
          </span>
        </div>
      )}

      {analysis.status === 'FAILED' && (
        <div className="flex items-center gap-2.5 rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          <AlertCircle className="size-4 shrink-0" aria-hidden />
          <span>Some case detection jobs failed to run for this count.</span>
        </div>
      )}

      {allFirstCount && (
        <div className="flex items-start gap-2.5 rounded-xl border bg-muted/40 px-4 py-3 text-sm">
          <Info className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
          <div>
            <p className="font-medium">Baseline count recorded</p>
            <p className="text-muted-foreground">
              Every ingredient here is a first count. Variance windows open once a second count is
              submitted.
            </p>
          </div>
        </div>
      )}

      {allWithinTolerance && (
        <div className="flex items-center gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50/70 px-4 py-3 text-sm text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-200">
          <CheckCircle2 className="size-4 shrink-0" aria-hidden />
          <span>
            All counted ingredients are within tolerance. No unexplained shortages or surpluses in{' '}
            {analysis.countLabel}.
          </span>
        </div>
      )}

      {/* 5 KPIs */}
      <section aria-label="Key metrics" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <KpiCard
          label="Total window loss"
          value={signedRupees(kpis.totalLoss)}
          hint="Costed shortages minus surpluses"
          highlight={Number(kpis.totalLoss) > 0 ? 'critical' : undefined}
        />
        <KpiCard
          label="Critical"
          value={String(kpis.critical)}
          hint="Cases opened"
          highlight={kpis.critical > 0 ? 'critical' : undefined}
        />
        <KpiCard
          label="Watch"
          value={String(kpis.watch)}
          hint="Over tolerance"
          highlight={kpis.watch > 0 ? 'watch' : undefined}
        />
        <KpiCard
          label="Check / Needs cost"
          value={String(kpis.check + kpis.needsCost)}
          hint={`${kpis.check} surplus · ${kpis.needsCost} uncosted`}
        />
        <KpiCard
          label="Coverage"
          value={`${kpis.coveragePct}%`}
          hint={`${analysis.countedItems} of ${analysis.activeItems} active items`}
        />
      </section>

      {/* AI headline card + 6-window trend */}
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <AiHeadlineCard analysis={analysis} />
        </div>
        <TrendCard trend={analysis.trend} selectedId={analysis.id} onSelect={onSelectWindow} />
      </div>

      {/* Sortable variance table */}
      <VarianceTable analysisId={analysis.id} rows={variances} />

      {/* How it works */}
      <HowItWorks open={howOpen} onToggle={onToggleHow} />
    </div>
  );
}

function KpiCard({
  label,
  value,
  hint,
  highlight,
}: {
  label: string;
  value: string;
  hint: string;
  highlight?: 'critical' | 'watch';
}): ReactElement {
  return (
    <div className="rounded-xl border bg-card p-4">
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <p
        className={
          highlight === 'critical'
            ? 'mt-1 text-2xl font-bold text-red-700 tabular-nums dark:text-red-400'
            : highlight === 'watch'
              ? 'mt-1 text-2xl font-bold text-amber-700 tabular-nums dark:text-amber-400'
              : 'mt-1 text-2xl font-bold tabular-nums'
        }
      >
        {value}
      </p>
      <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>
    </div>
  );
}

function AnalyseBanner({
  analysis,
  canAnalyse,
}: {
  analysis: LossAnalysisDetail;
  canAnalyse: boolean;
}): ReactElement {
  const analyse = useAnalyseLossAnalysis();
  const pending = analysis.pendingWaste;
  const blocked = pending.length > 0;
  return (
    <div className="flex flex-col gap-3 rounded-xl border border-indigo-200 bg-indigo-50/70 px-4 py-3 text-sm dark:border-indigo-900/60 dark:bg-indigo-950/30">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <Sparkles
            className="mt-0.5 size-4 shrink-0 text-indigo-600 dark:text-indigo-400"
            aria-hidden
          />
          <div>
            <p className="font-medium">
              {blocked
                ? `Waste needs review before ${analysis.countLabel} can be analysed`
                : `Ready to analyse ${analysis.countLabel}`}
            </p>
            <p className="text-muted-foreground">
              {blocked
                ? 'Analyse waits until every waste entry in this count is acknowledged or disputed. Disputed waste is left out of the numbers.'
                : 'The variances above are final. Analyse opens case files and writes AI summaries for the critical ingredients.'}
            </p>
          </div>
        </div>
        {canAnalyse ? (
          <Button
            type="button"
            size="sm"
            disabled={analyse.isPending || blocked}
            onClick={() => analyse.mutate({ id: analysis.id })}
          >
            {analyse.isPending && <Loader2 className="size-4 animate-spin" aria-hidden />}
            Analyse
          </Button>
        ) : (
          <span className="text-xs text-muted-foreground">A manager can run the analysis.</span>
        )}
      </div>
      {blocked && (
        <div className="rounded-lg border border-indigo-200 bg-background/70 px-3 py-2 dark:border-indigo-900/60">
          <ul className="divide-y text-sm">
            {pending.map((entry) => (
              <li
                key={entry.id}
                className="flex flex-wrap items-center justify-between gap-2 py-1.5"
              >
                <span>
                  <span className="font-medium">{entry.itemName}</span>
                  <span className="text-muted-foreground"> · {entry.reasonName}</span>
                </span>
                <span className="text-xs text-muted-foreground tabular-nums">{entry.localDay}</span>
              </li>
            ))}
          </ul>
          <Link
            href="/waste/review"
            className="mt-2 inline-block text-xs font-medium text-indigo-700 underline-offset-4 hover:underline dark:text-indigo-300"
          >
            Review waste
          </Link>
        </div>
      )}
    </div>
  );
}

export function AiHeadlineCard({ analysis }: { analysis: LossAnalysisDetail }): ReactElement {
  const { can } = usePermissions();
  const canManage = can(Permission.LOSS_MANAGE);
  const retrySummary = useRetryLossAnalysisSummary();
  const cases = analysis.criticalCases;

  if (cases.length === 0) {
    return (
      <section className="flex h-full flex-col justify-between rounded-xl border bg-card p-4">
        <div className="flex items-center gap-2 text-xs font-semibold tracking-wider text-muted-foreground uppercase">
          <Sparkles className="size-3.5 text-indigo-600 dark:text-indigo-400" aria-hidden />
          AI investigation summary
        </div>
        <p className="mt-2 text-sm text-muted-foreground">
          {analysis.status === 'ANALYSING'
            ? 'Checking critical ingredients and building case summaries…'
            : 'No critical cases were opened for this count.'}
        </p>
      </section>
    );
  }

  const anyCasePending = cases.some((c) => c.narrativeStatus === 'PENDING');
  const anyCaseFailed = cases.some((c) => c.narrativeStatus === 'FAILED');

  return (
    <section className="flex h-full flex-col justify-between gap-3 rounded-xl border border-indigo-200/80 bg-indigo-50/40 p-4 dark:border-indigo-900/60 dark:bg-indigo-950/20">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-800 dark:text-indigo-300">
          <Sparkles className="size-3.5" aria-hidden />
          AI investigation summary · {cases.length} critical case{cases.length === 1 ? '' : 's'}
        </span>
        <span className="rounded-full border border-indigo-200 bg-background px-2 py-0.5 text-[11px] font-medium text-muted-foreground dark:border-indigo-900">
          AI explanation · verified against findings
        </span>
      </div>

      {/* Count-level combined summary */}
      {analysis.summaryStatus === 'READY' && analysis.summary ? (
        <p className="text-sm leading-relaxed font-medium">{analysis.summary}</p>
      ) : analysis.summaryStatus === 'PENDING' ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-3.5 animate-spin" aria-hidden />
          Writing combined summary across critical cases…
        </p>
      ) : analysis.summaryStatus === 'FAILED' ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2">
          <span className="text-sm text-destructive">Combined AI summary failed.</span>
          {canManage && (
            <Button
              size="sm"
              variant="outline"
              disabled={retrySummary.isPending}
              onClick={() => retrySummary.mutate({ id: analysis.id })}
            >
              {retrySummary.isPending ? 'Retrying…' : 'Retry summary'}
            </Button>
          )}
        </div>
      ) : anyCasePending ? (
        <p className="text-sm text-muted-foreground">
          Waiting for all critical case summaries to finish…
        </p>
      ) : anyCaseFailed ? (
        <p className="text-sm text-muted-foreground">
          Combined summary unavailable while one or more case summaries failed.
        </p>
      ) : null}

      {/* Every CRITICAL case for the count */}
      <ul className="divide-y divide-indigo-200/60 rounded-lg border border-indigo-200/70 bg-background/80 dark:divide-indigo-900/50 dark:border-indigo-900/50">
        {cases.map((c) => (
          <li key={c.id}>
            <Link
              href={`/inventory/loss/cases/${c.id}`}
              className="flex flex-col gap-1 px-3 py-2.5 transition-colors hover:bg-indigo-50/60 dark:hover:bg-indigo-950/30"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-semibold text-indigo-800 dark:text-indigo-300">
                    {lossCaseLabel(c.number)} · {c.stockItemName}
                  </span>
                  <CaseStatusBadge status={c.status} />
                </div>
                {c.lossAmount && (
                  <span className="text-xs font-semibold tabular-nums">{rupees(c.lossAmount)}</span>
                )}
              </div>
              <p className="line-clamp-1 text-xs text-muted-foreground">
                {c.narrativeStatus === 'READY' && c.headline
                  ? c.headline
                  : c.narrativeStatus === 'PENDING'
                    ? 'AI summary is being written…'
                    : 'AI summary failed · Open the case file to retry.'}
              </p>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

function TrendCard({
  trend,
  selectedId,
  onSelect,
}: {
  trend: LossAnalysisDetail['trend'];
  selectedId: string;
  onSelect: (id: string) => void;
}): ReactElement {
  const max = Math.max(1, ...trend.map((t) => Math.max(0, Number(t.totalLoss))));
  return (
    <section className="rounded-xl border bg-card p-4">
      <div className="flex items-center justify-between">
        <h2 className="text-xs font-semibold tracking-wider text-muted-foreground uppercase">
          Loss trend (last {trend.length})
        </h2>
      </div>
      {trend.length === 0 ? (
        <p className="mt-4 text-xs text-muted-foreground">No history yet.</p>
      ) : (
        <div className="mt-3 flex h-28 items-end gap-2">
          {trend.map((point) => {
            const val = Math.max(0, Number(point.totalLoss));
            const pct = Math.max(8, Math.round((val / max) * 100));
            const current = point.analysisId === selectedId;
            return (
              <button
                key={point.analysisId}
                type="button"
                onClick={() => onSelect(point.analysisId)}
                title={`${point.countLabel}: ${rupees(point.totalLoss)}`}
                className="group flex flex-1 flex-col items-center gap-1 text-center"
              >
                <span className="text-[10px] text-muted-foreground tabular-nums">
                  {val > 0 ? rupees(val) : '₹0'}
                </span>
                <div className="flex h-16 w-full items-end rounded bg-muted/50 px-1">
                  <div
                    className={
                      current
                        ? 'w-full rounded-t bg-indigo-600 dark:bg-indigo-400'
                        : 'w-full rounded-t bg-muted-foreground/40 group-hover:bg-muted-foreground/70'
                    }
                    style={{ height: `${pct}%` }}
                  />
                </div>
                <span
                  className={
                    current
                      ? 'text-[10px] font-semibold text-foreground tabular-nums'
                      : 'text-[10px] text-muted-foreground tabular-nums'
                  }
                >
                  {point.countLabel.replace('CS-', '#')}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}

function VarianceTable({
  analysisId,
  rows,
}: {
  analysisId: string;
  rows: readonly LossVarianceRow[];
}): ReactElement {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<LossVarianceStatus | 'ALL'>('ALL');
  const [sortKey, setSortKey] = useState<SortKey>('lossAmount');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir(key === 'name' || key === 'status' ? 'asc' : 'desc');
    }
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const subset = rows.filter(
      (row) =>
        (!q || row.name.toLowerCase().includes(q)) &&
        (statusFilter === 'ALL' || row.status === statusFilter),
    );
    return [...subset].sort((a, b) => {
      const mul = sortDir === 'asc' ? 1 : -1;
      switch (sortKey) {
        case 'name':
          return mul * a.name.localeCompare(b.name);
        case 'status':
          return mul * (STATUS_RANK[a.status] - STATUS_RANK[b.status]);
        case 'actual':
          return mul * (num(a.actual) - num(b.actual));
        case 'theoretical':
          return mul * (num(a.theoretical) - num(b.theoretical));
        case 'variance':
          return mul * (num(a.variance) - num(b.variance));
        case 'variancePct':
          return mul * (num(a.variancePct) - num(b.variancePct));
        case 'lossAmount':
        default:
          return mul * (num(a.lossAmount) - num(b.lossAmount));
      }
    });
  }, [rows, search, statusFilter, sortKey, sortDir]);

  const sortIcon = (key: SortKey) => {
    if (sortKey !== key) return <ArrowUpDown className="size-3 opacity-40" aria-hidden />;
    return sortDir === 'asc' ? (
      <ArrowUp className="size-3" aria-hidden />
    ) : (
      <ArrowDown className="size-3" aria-hidden />
    );
  };

  const statusChips: { label: string; value: LossVarianceStatus | 'ALL' }[] = [
    { label: 'All', value: 'ALL' },
    { label: 'Critical', value: 'CRITICAL' },
    { label: 'Watch', value: 'WATCH' },
    { label: 'Check', value: 'CHECK' },
    { label: 'Needs cost', value: 'NEEDS_COST' },
    { label: 'OK', value: 'OK' },
  ];

  return (
    <section aria-label="Ingredient variances" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5">
          {statusChips.map((chip) => (
            <Button
              key={chip.value}
              type="button"
              size="sm"
              variant={statusFilter === chip.value ? 'secondary' : 'outline'}
              onClick={() => setStatusFilter(chip.value)}
            >
              {chip.label}
            </Button>
          ))}
        </div>
        <div className="relative min-w-52">
          <Search
            className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <Input
            type="search"
            aria-label="Filter ingredients"
            placeholder="Filter ingredients"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="h-9 pl-8 text-sm"
          />
        </div>
      </div>

      <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full min-w-[820px] text-left text-sm">
          <thead className="border-b bg-muted/50 text-xs text-muted-foreground uppercase">
            <tr>
              <th className="px-3 py-2.5">
                <button
                  type="button"
                  onClick={() => toggleSort('name')}
                  className="inline-flex items-center gap-1 font-semibold hover:text-foreground"
                >
                  Ingredient {sortIcon('name')}
                </button>
              </th>
              <th className="px-3 py-2.5">
                <button
                  type="button"
                  onClick={() => toggleSort('status')}
                  className="inline-flex items-center gap-1 font-semibold hover:text-foreground"
                >
                  Status {sortIcon('status')}
                </button>
              </th>
              <th className="px-3 py-2.5 text-right">
                <button
                  type="button"
                  onClick={() => toggleSort('actual')}
                  className="inline-flex items-center justify-end gap-1 font-semibold hover:text-foreground"
                >
                  Actual {sortIcon('actual')}
                </button>
              </th>
              <th className="px-3 py-2.5 text-right">
                <button
                  type="button"
                  onClick={() => toggleSort('theoretical')}
                  className="inline-flex items-center justify-end gap-1 font-semibold hover:text-foreground"
                >
                  Theoretical {sortIcon('theoretical')}
                </button>
              </th>
              <th className="px-3 py-2.5 text-right">
                <button
                  type="button"
                  onClick={() => toggleSort('variance')}
                  className="inline-flex items-center justify-end gap-1 font-semibold hover:text-foreground"
                >
                  Variance {sortIcon('variance')}
                </button>
              </th>
              <th className="px-3 py-2.5 text-right">
                <button
                  type="button"
                  onClick={() => toggleSort('variancePct')}
                  className="inline-flex items-center justify-end gap-1 font-semibold hover:text-foreground"
                >
                  Gap % {sortIcon('variancePct')}
                </button>
              </th>
              <th className="px-3 py-2.5 text-right">
                <button
                  type="button"
                  onClick={() => toggleSort('lossAmount')}
                  className="inline-flex items-center justify-end gap-1 font-semibold hover:text-foreground"
                >
                  Loss (₹) {sortIcon('lossAmount')}
                </button>
              </th>
              <th className="px-3 py-2.5 font-semibold">Case</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={8} className="px-3 py-8 text-center text-muted-foreground">
                  No ingredients match this filter.
                </td>
              </tr>
            ) : (
              filtered.map((row) => {
                const v = row.variance ? Number(row.variance) : null;
                return (
                  <tr key={row.id} className="hover:bg-muted/30">
                    <td className="px-3 py-2.5 font-medium">
                      <Link
                        href={`/inventory/loss/ingredients/${row.stockItemId}?analysis=${analysisId}`}
                        className="hover:underline"
                      >
                        {row.name}
                      </Link>
                    </td>
                    <td className="px-3 py-2.5">
                      <VarianceStatusBadge status={row.status} />
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums">
                      {row.actual !== null ? baseQuantityLabel(row.actual, row.baseUnit) : '—'}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums">
                      {baseQuantityLabel(row.theoretical, row.baseUnit)}
                    </td>
                    <td
                      className={
                        v !== null && v > 0
                          ? 'px-3 py-2.5 text-right font-medium text-red-700 tabular-nums dark:text-red-400'
                          : v !== null && v < 0
                            ? 'px-3 py-2.5 text-right font-medium text-blue-700 tabular-nums dark:text-blue-400'
                            : 'px-3 py-2.5 text-right tabular-nums'
                      }
                    >
                      {row.variance !== null
                        ? `${v !== null && v < 0 ? '−' : ''}${baseQuantityLabel(String(Math.abs(v ?? 0)), row.baseUnit)}`
                        : '—'}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums">
                      {row.variancePct !== null ? `${row.variancePct}%` : '—'}
                    </td>
                    <td className="px-3 py-2.5 text-right font-medium tabular-nums">
                      {row.lossAmount !== null ? signedRupees(row.lossAmount) : '—'}
                    </td>
                    <td className="px-3 py-2.5">
                      {row.caseId && row.caseNumber !== null ? (
                        <Link
                          href={`/inventory/loss/cases/${row.caseId}`}
                          className="inline-flex items-center rounded-md border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-xs font-medium text-indigo-800 hover:bg-indigo-100 dark:border-indigo-900/60 dark:bg-indigo-950/60 dark:text-indigo-300"
                        >
                          {lossCaseLabel(row.caseNumber)}
                        </Link>
                      ) : (
                        <span className="text-xs text-muted-foreground">—</span>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function CasesTab({
  isPending,
  isError,
  error,
  cases,
}: {
  isPending: boolean;
  isError: boolean;
  error: unknown;
  cases: ReturnType<typeof useLossCases>['data'] extends infer D
    ? D extends { data: infer T }
      ? T
      : never
    : never;
}): ReactElement {
  if (isPending) {
    return (
      <div className="rounded-xl border bg-card px-4 py-10 text-center text-sm text-muted-foreground">
        Loading cases…
      </div>
    );
  }
  if (isError) {
    return (
      <div className="rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-6 text-sm text-destructive">
        {getApiErrorMessage(error, 'Could not load cases.')}
      </div>
    );
  }
  if (cases.length === 0) {
    return (
      <div className="rounded-xl border bg-card px-4 py-10 text-center text-sm text-muted-foreground">
        No critical cases have been opened yet.
      </div>
    );
  }
  return (
    <ul className="space-y-3">
      {cases.map((c) => (
        <li key={c.id} className="rounded-xl border bg-card p-4 hover:border-border/80">
          <Link href={`/inventory/loss/cases/${c.id}`} className="block space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold tabular-nums">{lossCaseLabel(c.number)}</span>
                <span className="font-medium">{c.stockItem.name}</span>
                <CaseStatusBadge status={c.status} />
                <ConfidenceBadge confidence={c.confidence} />
              </div>
              <span className="text-sm font-semibold text-red-700 tabular-nums dark:text-red-400">
                {c.lossAmount ? rupees(c.lossAmount) : 'Uncosted'}
              </span>
            </div>
            <p className="text-sm text-muted-foreground">
              {c.narrativeStatus === 'READY' && c.headline
                ? c.headline
                : c.narrativeStatus === 'PENDING'
                  ? 'AI summary is being written…'
                  : 'AI summary failed · Open to retry'}
            </p>
            <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
              <span>{c.countLabel}</span>
              {c.gapQuantity && (
                <span>
                  Gap: {baseQuantityLabel(c.gapQuantity, c.stockItem.baseUnit)}
                  {c.gapPct ? ` (${c.gapPct}%)` : ''}
                </span>
              )}
              {c.assignee && <span>Assigned to {c.assignee.name}</span>}
              <span className="inline-flex items-center gap-1">
                <Clock className="size-3" aria-hidden />
                {shortDate(c.createdAt)}
              </span>
            </div>
          </Link>
        </li>
      ))}
    </ul>
  );
}

function HowItWorks({
  open,
  onToggle,
  defaultOpen = false,
}: {
  open: boolean;
  onToggle: () => void;
  defaultOpen?: boolean;
}): ReactElement {
  const expanded = defaultOpen || open;
  return (
    <section className="rounded-xl border bg-card">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={expanded}
        className="flex w-full items-center justify-between px-4 py-3 text-left text-sm font-medium hover:bg-muted/40"
      >
        <span className="inline-flex items-center gap-2">
          <Info className="size-4 text-muted-foreground" aria-hidden />
          How Loss Detective works
        </span>
        {!defaultOpen &&
          (expanded ? (
            <ChevronUp className="size-4 text-muted-foreground" aria-hidden />
          ) : (
            <ChevronDown className="size-4 text-muted-foreground" aria-hidden />
          ))}
      </button>
      {expanded && (
        <div className="grid gap-4 border-t px-4 py-4 text-sm sm:grid-cols-3">
          <div>
            <p className="font-medium">1. Count-to-count stock math</p>
            <p className="mt-1 text-xs text-muted-foreground">
              For each ingredient, Loss Detective compares Actual usage (Opening + Received − Waste
              − Closing) against Theoretical recipe usage from active KOT sales.
            </p>
          </div>
          <div>
            <p className="font-medium">2. Code finds, AI explains</p>
            <p className="mt-1 text-xs text-muted-foreground">
              Deterministic checks examine supplier POs, voids after cooking, shift concentration,
              staff rates, bill patterns and discounts. AI summarises only verified findings.
            </p>
          </div>
          <div>
            <p className="font-medium">3. Real-time live flags</p>
            <p className="mt-1 text-xs text-muted-foreground">
              Post-cooking voids, repeated voids in one shift, cooked-bill cancellations and large
              discounts raise live flags immediately and link to cases when counts close.
            </p>
          </div>
        </div>
      )}
    </section>
  );
}
