'use client';

import {
  type LossCaseConfidence,
  type LossCaseDetail,
  type LossCaseEvent,
  lossCaseLabel,
  type LossCaseReason,
  type LossRecordRef,
} from '@rms/api-contract';
import { Permission } from '@rms/permissions';
import { cn } from 'cn';
import {
  AlertTriangle,
  ArrowLeft,
  Copy,
  Download,
  Info,
  Loader2,
  MessageSquarePlus,
  RefreshCw,
} from 'lucide-react';
import Link from 'next/link';
import { type FormEvent, type ReactElement, useRef, useState } from 'react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import usePermissionGuard from '@/hooks/auth/usePermissionGuard';
import usePermissions from '@/hooks/auth/usePermissions';
import { getApiErrorMessage } from '@/lib/api-error';
import {
  useAddLossCaseNote,
  useLossCase,
  useRecordLossCaseExport,
  useRetryLossNarrative,
} from '@/services/api/requests/loss';
import { useProfile } from '@/services/api/requests/profile';
import { useStaffList } from '@/services/api/requests/staff';

import { type CasePdfOptions, exportCasePdf } from './case-pdf';
import CaseActionRail, { CAUSE_LABELS } from './CaseActionRail';
import EvidenceDrawer from './EvidenceDrawer';
import { baseQuantityLabel, CaseStatusBadge, rupees, shortDate, shortDateTime } from './loss-ui';

type Unit = 'G' | 'ML' | 'UNIT';
type Tab = 'voids' | 'checks' | 'people' | 'history';

/** The 12 checks, named for a manager rather than an analyst. */
const CHECK_LABELS: Record<string, string> = {
  stockMath: 'Stock math',
  salesJustify: 'What sales should have used',
  supplierMatch: 'Deliveries vs purchase orders',
  voidsAfterCooking: 'Dishes voided after cooking',
  voidShareOfGap: 'How much of the gap they explain',
  shiftConcentration: 'Which shifts',
  staffConcentration: 'Which people',
  billPatterns: 'Bills on those tables',
  discounts: 'Discounts',
  resolutions: 'What happened to the voided dishes',
  residualSpread: 'The rest of the gap',
  ruledOut: 'Ruled out',
};

const TRUST: Record<LossCaseConfidence, { title: string; text: string }> = {
  HIGH: {
    title: 'Strong lead, not proof.',
    text: 'The pattern points at a few shifts and people, which is worth checking.',
  },
  MEDIUM: {
    title: 'A lead worth checking.',
    text: 'Part of the gap has a pattern; the rest could be honest mistakes.',
  },
  LOW: {
    title: 'No clear pattern.',
    text: 'Nothing points at a person or shift. Start with the count and the recipes.',
  },
};

const RESOLUTION: Record<string, { label: string; flag: boolean }> = {
  PENDING_RESOLUTION: { label: 'Never resolved', flag: true },
  SERVED_ELSEWHERE: { label: 'Served to another table', flag: true },
  LOGGED_AS_WASTE: { label: 'Logged as waste', flag: false },
  RETURNED_TO_STOCK: { label: 'Put back in stock', flag: false },
  GIVEN_TO_GUEST: { label: 'Guest paid, took it', flag: false },
};

type FindingStep = { type: string; numbers: Record<string, unknown> };

type VoidRow = {
  voidId: string;
  kot: string;
  dish: string;
  voidedAt?: string;
  quantity: number;
  usage: string;
  minutesAfterCookingStarted: number | null;
  reason: string;
  voidedBy: string;
  captain: string | null;
  resolution: string;
  suspicious: boolean;
};

type StaffRow = {
  person: { id: string; name: string };
  asVoider: { voids: number; usage: string };
  asCaptain: { voids: number; usage: string };
  sharePct: number;
  windowPerWeek: number;
  baselinePerWeek: number;
};

export default function CaseFile({ caseId }: { caseId: string }): ReactElement | null {
  const allowed = usePermissionGuard([Permission.LOSS_READ]);
  const { can } = usePermissions();
  const canManage = can(Permission.LOSS_MANAGE);
  const staff = useStaffList(
    { page: 1, pageSize: 100, status: 'ACTIVE' },
    allowed && can(Permission.USER_READ),
  );
  const profile = useProfile();
  const caseQuery = useLossCase(caseId, allowed);
  const retryNarrative = useRetryLossNarrative();

  const [tab, setTab] = useState<Tab>('voids');
  const [drawerRecord, setDrawerRecord] = useState<LossRecordRef | null>(null);
  const [exportModal, setExportModal] = useState(false);
  const tabsRef = useRef<HTMLElement>(null);

  if (!allowed) return null;

  if (caseQuery.isPending) {
    return (
      <div className="mx-auto w-full max-w-6xl px-4 py-10 text-center text-sm text-muted-foreground">
        Loading case file…
      </div>
    );
  }
  if (caseQuery.isError || !caseQuery.data) {
    return (
      <div className="mx-auto w-full max-w-6xl px-4 py-10 text-center text-sm">
        <p className="text-destructive">
          {getApiErrorMessage(caseQuery.error, 'Could not load this case file.')}
        </p>
        <Link href="/inventory/loss" className="mt-2 inline-block underline">
          Back to Loss Detective
        </Link>
      </div>
    );
  }

  const c = caseQuery.data;
  const unit = c.stockItem.baseUnit;
  const steps = (c.findings as { steps?: FindingStep[] } | null)?.steps ?? [];
  const ready = c.narrativeStatus === 'READY' && c.narrative !== null;
  const monthly = [c.estMonthlyFoodCost, c.estMonthlyUnbilled].find((v) => v && Number(v) > 0);
  // Until the explanation is ready only the history tab exists.
  const activeTab: Tab = ready ? tab : 'history';

  const openTab = (next: Tab) => {
    setTab(next);
    tabsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      toast.success('Case link copied');
    } catch {
      toast.error('Could not copy link');
    }
  };

  return (
    <div className="mx-auto w-full max-w-6xl px-3 pt-4 pb-12 sm:px-6">
      {/* Top bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b pb-3">
        <div className="flex min-w-0 flex-wrap items-center gap-2 text-sm text-muted-foreground">
          <Link
            href={`/inventory/loss?analysis=${c.analysisId}`}
            className="inline-flex items-center gap-1 hover:text-foreground"
          >
            <ArrowLeft className="size-4" aria-hidden />
            Loss Detective
          </Link>
          <span aria-hidden>/</span>
          <span className="tabular-nums">
            {c.countLabel} · {shortDate(c.window.start)} → {shortDate(c.window.end)}
          </span>
        </div>
        <div className="flex gap-2">
          <Button type="button" size="sm" variant="outline" onClick={copyLink}>
            <Copy className="size-3.5" aria-hidden />
            <span className="max-sm:sr-only">Copy link</span>
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={!ready}
            onClick={() => setExportModal(true)}
          >
            <Download className="size-3.5" aria-hidden />
            <span className="max-sm:sr-only">Export PDF</span>
          </Button>
        </div>
      </div>

      {/* Title + how bad */}
      <header className="flex flex-wrap items-end justify-between gap-x-8 gap-y-4 py-5">
        <div className="min-w-0">
          <div className="mb-1.5 flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold text-muted-foreground tabular-nums">
              {lossCaseLabel(c.number)}
            </span>
            <CaseStatusBadge status={c.status} />
            {c.cause && (
              <span className="text-xs font-medium text-muted-foreground">
                · {CAUSE_LABELS[c.cause]}
              </span>
            )}
            {c.previousCaseId && (
              <Link
                href={`/inventory/loss/cases/${c.previousCaseId}`}
                className="text-xs font-medium text-primary hover:underline"
              >
                Happened before: previous case
              </Link>
            )}
          </div>
          <h1 className="font-heading text-2xl font-bold tracking-tight sm:text-[28px]">
            <Link
              href={`/inventory/loss/ingredients/${c.stockItem.id}?analysis=${c.analysisId}`}
              className="hover:underline"
            >
              {c.stockItem.name}
            </Link>
          </h1>
        </div>
        <dl className="grid grid-cols-3 gap-x-6 gap-y-1 tabular-nums sm:flex sm:gap-8">
          <div>
            <dt className="text-xs text-muted-foreground">Missing</dt>
            <dd className="text-lg font-bold text-red-700 sm:text-xl dark:text-red-400">
              {c.gapQuantity ? baseQuantityLabel(c.gapQuantity, unit) : '—'}
              {c.gapPct && (
                <span className="text-sm font-semibold"> · {Number(c.gapPct).toFixed(1)}%</span>
              )}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Worth</dt>
            <dd className="text-lg font-bold sm:text-xl">
              {c.lossAmount ? rupees(c.lossAmount) : 'Uncosted'}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">If it continues</dt>
            <dd className="text-lg font-bold sm:text-xl">
              {monthly ? rupees(monthly) : '—'}
              {monthly && (
                <span className="text-sm font-medium text-muted-foreground"> /month</span>
              )}
            </dd>
          </div>
        </dl>
      </header>

      {/* Phone: verdict → rail → detail. Desktop: story left, rail sticky right. */}
      <div className="flex flex-col gap-5 lg:grid lg:grid-cols-[minmax(0,1fr)_380px] lg:items-start lg:gap-6">
        <div className="contents lg:col-start-1 lg:flex lg:min-w-0 lg:flex-col lg:gap-5">
          <div className="order-1">
            <Verdict
              detail={c}
              canManage={canManage}
              retrying={retryNarrative.isPending}
              onRetry={() => retryNarrative.mutate({ id: c.id })}
              onOpenChecks={() => openTab('checks')}
            />
          </div>

          <div className="order-3 flex min-w-0 flex-col gap-5">
            {ready && c.briefing && <Reasons reasons={c.briefing.reasons} onOpen={openTab} />}
            <section
              ref={tabsRef}
              aria-label="Case detail"
              className="scroll-mt-4 rounded-lg border bg-card"
            >
              <TabBar
                tab={activeTab}
                onChange={setTab}
                voids={voidRows(steps).length}
                ready={ready}
              />
              <div
                role="tabpanel"
                id={`case-panel-${activeTab}`}
                aria-labelledby={`case-tab-${activeTab}`}
              >
                {activeTab === 'voids' && (
                  <VoidsPanel rows={voidRows(steps)} unit={unit} onOpen={setDrawerRecord} />
                )}
                {activeTab === 'checks' && <ChecksPanel detail={c} onOpen={setDrawerRecord} />}
                {activeTab === 'people' && <PeoplePanel steps={steps} unit={unit} />}
                {activeTab === 'history' && <HistoryPanel detail={c} canManage={canManage} />}
              </div>
            </section>
          </div>
        </div>

        <aside className="order-2 lg:sticky lg:top-4 lg:col-start-2 lg:row-start-1">
          <CaseActionRail
            detail={c}
            canManage={canManage}
            viewerId={profile.data?.id ?? null}
            staff={(staff.data?.data ?? []).map((m) => ({ id: m.id, name: m.name }))}
          />
        </aside>
      </div>

      <EvidenceDrawer record={drawerRecord} onClose={() => setDrawerRecord(null)} />
      {exportModal && <ExportModal detail={c} onClose={() => setExportModal(false)} />}
    </div>
  );
}

function Verdict({
  detail,
  canManage,
  retrying,
  onRetry,
  onOpenChecks,
}: {
  detail: LossCaseDetail;
  canManage: boolean;
  retrying: boolean;
  onRetry: () => void;
  onOpenChecks: () => void;
}): ReactElement {
  if (detail.narrativeStatus === 'PENDING') {
    return (
      <section className="flex items-center gap-3 rounded-lg border bg-card p-5 text-sm">
        <Loader2 className="size-5 shrink-0 animate-spin text-primary" aria-hidden />
        <div>
          <p className="font-semibold">Working out what happened…</p>
          <p className="mt-0.5 text-[13px] text-muted-foreground">
            The explanation and next steps appear here in a few seconds.
          </p>
        </div>
      </section>
    );
  }
  if (detail.narrativeStatus === 'FAILED' || !detail.narrative) {
    return (
      <section className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/40 bg-destructive/5 p-5 text-sm">
        <div className="flex items-start gap-2.5">
          <AlertTriangle className="mt-0.5 size-5 shrink-0 text-destructive" aria-hidden />
          <div>
            <p className="font-semibold">The explanation couldn’t be written</p>
            <p className="mt-0.5 text-[13px] text-muted-foreground">
              It didn’t match the case numbers, so it wasn’t shown. Try again.
            </p>
          </div>
        </div>
        {canManage && (
          <Button type="button" size="sm" disabled={retrying} onClick={onRetry}>
            <RefreshCw className={cn('size-3.5', retrying && 'animate-spin')} aria-hidden />
            Try again
          </Button>
        )}
      </section>
    );
  }

  const trust = TRUST[detail.confidence];
  const honest = detail.narrative.innocentExplanations[0];
  return (
    <section className="rounded-lg border bg-card p-5 sm:p-6" aria-labelledby="verdict-title">
      <p id="verdict-title" className="mb-1.5 text-[13px] font-semibold text-muted-foreground">
        What happened
      </p>
      <p className="text-[17px] leading-snug font-semibold sm:text-[19px]">
        {detail.narrative.headline}
      </p>
      <div className="mt-4 flex items-start gap-3 rounded-md bg-amber-50/70 px-3.5 py-3 dark:bg-amber-950/20">
        <Info className="mt-0.5 size-4.5 shrink-0 text-primary" aria-hidden />
        <p className="text-[13.5px]">
          <b>{trust.title}</b> {trust.text}
          {honest && <> It could still be honest: {lowerFirst(honest)}</>}
        </p>
      </div>
      <p className="mt-3 text-xs text-muted-foreground">
        Written by AI from the case numbers, and checked against them.{' '}
        <button
          type="button"
          onClick={onOpenChecks}
          className="font-medium text-primary hover:underline"
        >
          See the 12 checks
        </button>
      </p>
    </section>
  );
}

function lowerFirst(text: string): string {
  return text ? text[0]!.toLowerCase() + text.slice(1) : text;
}

const REASON_MARK: Record<LossCaseReason['kind'], { mark: string; cls: string; sr: string }> = {
  FLAG: {
    mark: '!',
    cls: 'bg-red-50 text-red-800 dark:bg-red-950/50 dark:text-red-300',
    sr: 'Red flag',
  },
  OK: {
    mark: '✓',
    cls: 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300',
    sr: 'Ruled out',
  },
  OPEN: { mark: '?', cls: 'bg-muted text-muted-foreground', sr: 'Not checked yet' },
};

const REASON_LINK: Record<NonNullable<LossCaseReason['tab']>, string> = {
  voids: 'See voids',
  checks: 'See checks',
  people: 'See people',
};

function Reasons({
  reasons,
  onOpen,
}: {
  reasons: LossCaseReason[];
  onOpen: (tab: Tab) => void;
}): ReactElement {
  return (
    <section
      className="rounded-lg border bg-card px-5 py-4 sm:px-6"
      aria-labelledby="reasons-title"
    >
      <h2 id="reasons-title" className="mb-1 text-[15px] font-semibold">
        Why we think so
      </h2>
      <ul>
        {reasons.map((r) => {
          const mark = REASON_MARK[r.kind];
          return (
            <li key={r.title} className="flex items-start gap-3 border-t py-3 first:border-t-0">
              <span
                className={cn(
                  'grid size-[22px] shrink-0 place-items-center rounded-full text-xs font-bold',
                  mark.cls,
                )}
              >
                <span aria-hidden>{mark.mark}</span>
                <span className="sr-only">{mark.sr}:</span>
              </span>
              <div className="min-w-0 flex-1">
                <p className="font-semibold">{r.title}</p>
                <p className="text-[13px] text-muted-foreground">{r.detail}</p>
              </div>
              {r.tab && (
                <button
                  type="button"
                  onClick={() => onOpen(r.tab!)}
                  className="shrink-0 text-[13px] font-medium text-primary hover:underline max-sm:hidden"
                >
                  {REASON_LINK[r.tab]}
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function TabBar({
  tab,
  onChange,
  voids,
  ready,
}: {
  tab: Tab;
  onChange: (tab: Tab) => void;
  voids: number;
  ready: boolean;
}): ReactElement {
  const tabs: { id: Tab; label: string }[] = [
    ...(ready
      ? [
          { id: 'voids' as const, label: `Voids (${voids})` },
          { id: 'checks' as const, label: 'All 12 checks' },
          { id: 'people' as const, label: 'People' },
        ]
      : []),
    { id: 'history', label: 'History & notes' },
  ];
  const current = tab;
  return (
    <div
      role="tablist"
      aria-label="Case detail"
      className="flex gap-1 overflow-x-auto overflow-y-hidden border-b px-3 sm:px-4"
    >
      {tabs.map((t) => {
        const on = t.id === current;
        return (
          <button
            key={t.id}
            id={`case-tab-${t.id}`}
            type="button"
            role="tab"
            aria-selected={on}
            aria-controls={`case-panel-${t.id}`}
            onClick={() => onChange(t.id)}
            className={cn(
              '-mb-px h-11 shrink-0 border-b-2 px-3 text-sm whitespace-nowrap',
              on
                ? 'border-primary font-semibold text-foreground'
                : 'border-transparent font-medium text-muted-foreground hover:text-foreground',
            )}
          >
            {t.label}
          </button>
        );
      })}
    </div>
  );
}

function voidRows(steps: FindingStep[]): VoidRow[] {
  return (steps.find((s) => s.type === 'voidsAfterCooking')?.numbers.voids ?? []) as VoidRow[];
}

function VoidsPanel({
  rows,
  unit,
  onOpen,
}: {
  rows: VoidRow[];
  unit: Unit;
  onOpen: (ref: LossRecordRef) => void;
}): ReactElement {
  if (rows.length === 0) {
    return (
      <p className="px-5 py-6 text-sm text-muted-foreground">
        No dish with this ingredient was voided after cooking in this window.
      </p>
    );
  }
  const sorted = [...rows].sort((a, b) => (b.voidedAt ?? '').localeCompare(a.voidedAt ?? ''));
  const outcome = (v: VoidRow) => {
    const meta = RESOLUTION[v.resolution] ?? { label: v.resolution, flag: false };
    return (
      <span
        className={cn(
          'inline-flex rounded px-1.5 py-0.5 text-xs font-semibold whitespace-nowrap',
          v.suspicious
            ? 'bg-red-50 text-red-800 dark:bg-red-950/50 dark:text-red-300'
            : 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300',
        )}
      >
        {meta.label}
      </span>
    );
  };
  const when = (v: VoidRow) => (v.voidedAt ? shortDateTime(v.voidedAt) : v.kot);
  const open = (v: VoidRow) => onOpen({ type: 'void', id: v.voidId, label: `Void · ${v.kot}` });

  return (
    <div className="px-4 pb-4 sm:px-5">
      <p className="pt-3 pb-2 text-[13px] text-muted-foreground">
        Dishes voided after the kitchen started them. Red ones weren’t logged as waste and nobody
        paid for them. Tap a row for the full record.
      </p>
      {/* Desktop table */}
      <table className="w-full text-[13px] max-md:hidden">
        <thead>
          <tr className="text-left text-xs text-muted-foreground">
            <th className="py-2 pr-2 font-medium">When</th>
            <th className="p-2 font-medium">Dish</th>
            <th className="p-2 font-medium">Voided by · captain</th>
            <th className="p-2 font-medium">Reason</th>
            <th className="p-2 font-medium">What happened</th>
            <th className="py-2 pl-2 text-right font-medium">Used</th>
          </tr>
        </thead>
        <tbody>
          {sorted.map((v) => (
            <tr
              key={v.voidId}
              onClick={() => open(v)}
              className="cursor-pointer border-t hover:bg-muted/40"
            >
              <td className="py-2.5 pr-2 whitespace-nowrap tabular-nums">
                <button type="button" onClick={() => open(v)} className="hover:underline">
                  {when(v)}
                </button>
              </td>
              <td className="p-2">
                {v.quantity} × {v.dish}
              </td>
              <td className="p-2">
                {v.voidedBy}
                {v.captain ? ` · ${v.captain}` : ''}
              </td>
              <td className="p-2 text-muted-foreground">{v.reason}</td>
              <td className="p-2">{outcome(v)}</td>
              <td className="py-2.5 pl-2 text-right whitespace-nowrap tabular-nums">
                {baseQuantityLabel(v.usage, unit)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {/* Phone cards */}
      <ul className="space-y-2 md:hidden">
        {sorted.map((v) => (
          <li key={v.voidId}>
            <button
              type="button"
              onClick={() => open(v)}
              className="w-full rounded-md border p-3 text-left text-[13px] hover:bg-muted/40"
            >
              <div className="flex items-start justify-between gap-2">
                <span className="font-semibold">
                  {v.quantity} × {v.dish}
                </span>
                <span className="tabular-nums">{baseQuantityLabel(v.usage, unit)}</span>
              </div>
              <p className="mt-0.5 text-muted-foreground tabular-nums">
                {when(v)} · {v.voidedBy}
                {v.captain ? ` · ${v.captain}` : ''}
              </p>
              <div className="mt-1.5 flex flex-wrap items-center gap-2">
                {outcome(v)}
                <span className="text-muted-foreground">{v.reason}</span>
              </div>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function ChecksPanel({
  detail,
  onOpen,
}: {
  detail: LossCaseDetail;
  onOpen: (ref: LossRecordRef) => void;
}): ReactElement {
  const sentences = new Map(detail.narrative?.steps.map((s) => [s.findingId, s.sentence]) ?? []);
  return (
    <div className="px-4 pb-3 sm:px-5">
      <p className="pt-3 pb-1 text-[13px] text-muted-foreground">
        Every check the case ran. Open a record to see where a number came from.
      </p>
      <ol>
        {detail.evidence.map((ev) => (
          <li key={ev.step} className="flex gap-3 border-t py-3">
            <span className="w-5 shrink-0 text-xs text-muted-foreground tabular-nums">
              {ev.step}
            </span>
            <div className="min-w-0 flex-1">
              <p className="font-semibold">{CHECK_LABELS[ev.findingType] ?? ev.findingType}</p>
              {sentences.get(`F${ev.step}`) && (
                <p className="text-[13px]">{sentences.get(`F${ev.step}`)}</p>
              )}
              {ev.records.length > 0 && (
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {ev.records.slice(0, 12).map((ref) => (
                    <button
                      key={`${ref.type}:${ref.id}`}
                      type="button"
                      onClick={() => onOpen(ref)}
                      className="inline-flex min-h-7 items-center rounded border bg-muted/40 px-2 text-xs font-medium hover:bg-muted"
                    >
                      {ref.label}
                    </button>
                  ))}
                  {ev.records.length > 12 && (
                    <span className="self-center text-xs text-muted-foreground">
                      +{ev.records.length - 12} more
                    </span>
                  )}
                </div>
              )}
            </div>
          </li>
        ))}
      </ol>
      {detail.narrative && detail.narrative.innocentExplanations.length > 0 && (
        <div className="mt-1 border-t pt-3">
          <p className="text-[13px] font-semibold">Honest explanations to rule out</p>
          <ul className="mt-1 list-disc space-y-1 pl-5 text-[13px] text-muted-foreground">
            {detail.narrative.innocentExplanations.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function PeoplePanel({ steps, unit }: { steps: FindingStep[]; unit: Unit }): ReactElement {
  const rows = (steps.find((s) => s.type === 'staffConcentration')?.numbers.staff ??
    []) as StaffRow[];
  if (rows.length === 0) {
    return (
      <p className="px-5 py-6 text-sm text-muted-foreground">
        No voids after cooking tie to anyone in this window.
      </p>
    );
  }
  return (
    <div className="grid gap-3 p-4 sm:grid-cols-2 sm:p-5">
      {rows.map((row) => {
        const roles = [
          row.asVoider.voids > 0 &&
            `voided ${row.asVoider.voids} (${baseQuantityLabel(row.asVoider.usage, unit)})`,
          row.asCaptain.voids > 0 &&
            `${row.asCaptain.voids} on their tables (${baseQuantityLabel(row.asCaptain.usage, unit)})`,
        ].filter(Boolean);
        return (
          <div key={row.person.id} className="rounded-md border p-3.5">
            <p className="font-semibold">{row.person.name}</p>
            <p className="mt-1 text-xl font-bold tabular-nums">{row.sharePct}%</p>
            <p className="text-xs text-muted-foreground">of the suspicious voids tie to them</p>
            <p className="mt-2 text-[13px]">{roles.join(' · ') || 'No voids'}</p>
            <p className="mt-0.5 text-[13px] text-muted-foreground tabular-nums">
              {row.windowPerWeek} voids a week now, {row.baselinePerWeek} before
            </p>
          </div>
        );
      })}
    </div>
  );
}

function HistoryPanel({
  detail,
  canManage,
}: {
  detail: LossCaseDetail;
  canManage: boolean;
}): ReactElement {
  const [note, setNote] = useState('');
  const addNote = useAddLossCaseNote();
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = note.trim();
    if (!trimmed) return;
    addNote.mutate({ id: detail.id, input: { note: trimmed } }, { onSuccess: () => setNote('') });
  };
  const events = [...detail.events].filter((e) => e.kind !== 'VIEWED').reverse();

  return (
    <div className="px-4 pb-4 sm:px-5">
      {canManage && (
        <form onSubmit={submit} className="flex flex-col gap-2 pt-4 sm:flex-row">
          <Textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Add a note for the team…"
            rows={1}
            maxLength={2000}
            aria-label="Add a note"
            className="min-h-9 flex-1"
          />
          <Button type="submit" size="sm" disabled={addNote.isPending || !note.trim()}>
            <MessageSquarePlus className="size-3.5" aria-hidden />
            Add note
          </Button>
        </form>
      )}
      <ol className="mt-3">
        {events.map((ev) => (
          <li
            key={ev.id}
            className="flex flex-col gap-0.5 border-t py-2.5 text-[13px] sm:flex-row sm:gap-3"
          >
            <span className="shrink-0 text-muted-foreground tabular-nums sm:w-32">
              {shortDateTime(ev.createdAt)}
            </span>
            <div className="min-w-0">
              <p>
                {eventLabel(ev, detail)}
                {ev.actor && <span className="text-muted-foreground"> · {ev.actor.name}</span>}
              </p>
              {ev.note && <p className="mt-1 rounded bg-muted/60 px-2.5 py-1.5">{ev.note}</p>}
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}

const STATUS_WORDS: Record<string, string> = {
  OPEN: 'open',
  UNDER_REVIEW: 'under review',
  RESOLVED: 'closed',
  DISMISSED: 'dismissed',
};

function eventLabel(ev: LossCaseEvent, detail: LossCaseDetail): string {
  const d = ev.data;
  const name = (id: unknown) =>
    detail.voidRestrictions.find((r) => r.user.id === id)?.user.name ??
    (detail.findings as { people?: { id: string; name: string }[] } | null)?.people?.find(
      (p) => p.id === id,
    )?.name ??
    'someone';
  switch (ev.kind) {
    case 'COMPUTED':
    case 'OPENED':
      return `Case opened after ${detail.countLabel}`;
    case 'NARRATIVE_READY':
      return 'Explanation written and checked against the numbers';
    case 'NARRATIVE_FAILED':
      return 'Explanation failed the number check';
    case 'STATUS_CHANGED':
      return d.to === 'RESOLVED' && typeof d.cause === 'string'
        ? `Closed: ${CAUSE_LABELS[d.cause as keyof typeof CAUSE_LABELS] ?? d.cause}`
        : `Marked ${STATUS_WORDS[String(d.to)] ?? String(d.to)}`;
    case 'ASSIGNED':
      return d.assigneeId ? `Assigned to ${name(d.assigneeId)}` : 'Unassigned';
    case 'NOTE':
      return 'Note';
    case 'EXPORTED':
      return 'Exported as PDF';
    case 'ACTION':
      switch (d.action) {
        case 'recount':
          return 'Recount requested';
        case 'spot-count':
          return `Daily count started until ${String(d.until)}`;
        case 'checklist':
          return `${d.done ? 'Done' : 'Not done'}: ${checklistWords(String(d.item), name)}`;
        case 'add-step':
          return `Step added: ${String(d.text)}`;
        case 'toggle-step':
          return `${d.done ? 'Done' : 'Not done'}: ${String(d.text)}`;
        case 'remove-step':
          return `Step removed: ${String(d.text)}`;
        case 'restrict-voids':
          return `Voids tightened for ${name(d.userId)}, ${String(d.days)} days`;
        case 'lift-restriction':
          return `Void restriction lifted for ${name(d.userId)}`;
        default:
          return String(d.action ?? 'Action');
      }
    default:
      return ev.kind;
  }
}

function checklistWords(item: string, name: (id: unknown) => string): string {
  if (item.startsWith('talk:')) return `talked to ${name(item.slice(5))}`;
  return (
    {
      cctv: 'CCTV checked',
      supplier: 'raised with supplier',
      'waste-log': 'kitchen reminded to log waste',
      recipe: 'portions checked',
    }[item] ?? item
  );
}

function ExportModal({
  detail,
  onClose,
}: {
  detail: LossCaseDetail;
  onClose: () => void;
}): ReactElement {
  const [options, setOptions] = useState<CasePdfOptions>({
    appendix: true,
    anonymise: false,
    notes: true,
  });
  const [busy, setBusy] = useState(false);
  const recordExport = useRecordLossCaseExport();

  const handleExport = async () => {
    setBusy(true);
    try {
      await recordExport.mutateAsync({ id: detail.id, input: options });
      await exportCasePdf(detail, options);
      toast.success('PDF downloaded');
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Export {lossCaseLabel(detail.number)} PDF</DialogTitle>
          <DialogDescription>
            Generates a PDF dossier locally and records the export in the case audit trail.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3 text-sm">
          <label className="flex items-center gap-2.5">
            <input
              type="checkbox"
              className="size-4"
              checked={options.appendix}
              onChange={(e) => setOptions((o) => ({ ...o, appendix: e.target.checked }))}
            />
            <span>Include evidence appendix & staff comparison</span>
          </label>
          <label className="flex items-center gap-2.5">
            <input
              type="checkbox"
              className="size-4"
              checked={options.anonymise}
              onChange={(e) => setOptions((o) => ({ ...o, anonymise: e.target.checked }))}
            />
            <span>Anonymise staff names (Staff A, Staff B…)</span>
          </label>
          <label className="flex items-center gap-2.5">
            <input
              type="checkbox"
              className="size-4"
              checked={options.notes}
              onChange={(e) => setOptions((o) => ({ ...o, notes: e.target.checked }))}
            />
            <span>Include notes & audit trail</span>
          </label>
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button type="button" disabled={busy} onClick={handleExport}>
            <Download className="size-3.5" aria-hidden />
            {busy ? 'Exporting…' : 'Download PDF'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
