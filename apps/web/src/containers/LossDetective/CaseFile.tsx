'use client';

import {
  type LossCaseDetail,
  type LossCaseEvent,
  lossCaseLabel,
  type LossCaseStatus,
  type LossRecordRef,
} from '@rms/api-contract';
import { Permission } from '@rms/permissions';
import {
  AlertTriangle,
  ArrowLeft,
  Camera,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Copy,
  Download,
  ExternalLink,
  HelpCircle,
  Loader2,
  MessageSquarePlus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  UserCheck,
  Users,
} from 'lucide-react';
import Link from 'next/link';
import { type ReactElement, useState } from 'react';
import { toast } from 'sonner';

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
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { Textarea } from '@/components/ui/textarea';
import usePermissionGuard from '@/hooks/auth/usePermissionGuard';
import usePermissions from '@/hooks/auth/usePermissions';
import { getApiErrorMessage } from '@/lib/api-error';
import {
  useAddLossCaseNote,
  useAssignLossCase,
  useLossCase,
  useLossCaseAction,
  useRecordLossCaseExport,
  useRetryLossNarrative,
  useUpdateLossCaseStatus,
} from '@/services/api/requests/loss';
import { useStaffList } from '@/services/api/requests/staff';

import { type CasePdfOptions, exportCasePdf } from './case-pdf';
import EvidenceDrawer from './EvidenceDrawer';
import {
  baseQuantityLabel,
  CaseStatusBadge,
  ConfidenceBadge,
  rupees,
  shortDate,
  shortDateTime,
} from './loss-ui';

const STATUS_FLOW: { status: LossCaseStatus; label: string }[] = [
  { status: 'OPEN', label: 'Open' },
  { status: 'UNDER_REVIEW', label: 'Under review' },
  { status: 'RESOLVED', label: 'Resolved' },
  { status: 'DISMISSED', label: 'Dismissed' },
];

const FINDING_LABELS: Record<string, string> = {
  stockMath: '1. Stock math',
  salesJustify: '2. Sales justification',
  supplierMatch: '3. Supplier PO match',
  voidsAfterCooking: '4. Voids after cooking',
  voidShareOfGap: '5. Void share of gap',
  shiftConcentration: '6. Shift concentration',
  staffConcentration: '7. Staff comparison',
  billPatterns: '8. Bill patterns',
  discounts: '9. Discounts',
  resolutions: '10. Void resolutions',
  residualSpread: '11. Residual spread',
  ruledOut: '12. Ruled out',
};

type FindingStep = {
  id: string;
  step: number;
  type: string;
  numbers: Record<string, unknown>;
  records: LossRecordRef[];
};

export default function CaseFile({ caseId }: { caseId: string }): ReactElement | null {
  const allowed = usePermissionGuard([Permission.LOSS_READ]);
  const { can } = usePermissions();
  const canManage = can(Permission.LOSS_MANAGE);
  const canReadStaff = can(Permission.USER_READ);

  const staff = useStaffList({ page: 1, pageSize: 100, status: 'ACTIVE' }, allowed && canReadStaff);
  const caseQuery = useLossCase(caseId, allowed);

  const [drawerRecord, setDrawerRecord] = useState<LossRecordRef | null>(null);
  const [statusModal, setStatusModal] = useState<LossCaseStatus | null>(null);
  const [exportModal, setExportModal] = useState(false);

  const retryNarrative = useRetryLossNarrative();
  const assignCase = useAssignLossCase();

  if (!allowed) return null;

  if (caseQuery.isPending) {
    return (
      <div className="mx-auto w-full max-w-5xl px-4 py-10 text-center text-sm text-muted-foreground">
        Loading case file…
      </div>
    );
  }
  if (caseQuery.isError || !caseQuery.data) {
    return (
      <div className="mx-auto w-full max-w-5xl px-4 py-10 text-center text-sm">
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
  const findingsSteps = (c.findings as { steps?: FindingStep[] } | null)?.steps ?? [];
  const people = (c.findings as { people?: { id: string; name: string }[] } | null)?.people ?? [];

  // Build assignee options (current assignee + active staff if accessible).
  const assigneeOptions = new Map<string, string>();
  if (c.assignee) assigneeOptions.set(c.assignee.id, c.assignee.name);
  for (const member of staff.data?.data ?? []) {
    if (!assigneeOptions.has(member.id)) assigneeOptions.set(member.id, member.name);
  }

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      toast.success('Case link copied');
    } catch {
      toast.error('Could not copy link');
    }
  };

  return (
    <div className="mx-auto w-full max-w-5xl space-y-5 px-3 py-5 sm:px-6 sm:py-6">
      {/* Dossier header */}
      <header className="space-y-4 rounded-xl border bg-card p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Link
            href={`/inventory/loss?analysis=${c.analysisId}`}
            className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="size-4" aria-hidden />
            Loss Detective
          </Link>
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" size="sm" variant="outline" onClick={copyLink}>
              <Copy className="size-3.5" aria-hidden />
              Copy link
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={c.narrativeStatus !== 'READY'}
              onClick={() => setExportModal(true)}
            >
              <Download className="size-3.5" aria-hidden />
              Export PDF
            </Button>
          </div>
        </div>

        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-sm font-semibold text-muted-foreground">
                {lossCaseLabel(c.number)}
              </span>
              <CaseStatusBadge status={c.status} />
              <ConfidenceBadge confidence={c.confidence} />
            </div>
            <h1 className="font-heading text-xl font-semibold tracking-tight sm:text-2xl">
              <Link
                href={`/inventory/loss/ingredients/${c.stockItem.id}?analysis=${c.analysisId}`}
                className="hover:underline"
              >
                {c.stockItem.name}
              </Link>
            </h1>
            <p className="text-xs text-muted-foreground sm:text-sm">
              {c.countLabel} · {shortDate(c.window.start)} → {shortDate(c.window.end)} (
              {c.window.days} days)
              {c.previousCaseId && (
                <>
                  {' '}
                  ·{' '}
                  <Link
                    href={`/inventory/loss/cases/${c.previousCaseId}`}
                    className="underline hover:text-foreground"
                  >
                    Previous case
                  </Link>
                </>
              )}
            </p>
          </div>

          {/* Assignee */}
          <div className="flex flex-col gap-1 sm:min-w-52">
            <label htmlFor="case-assignee" className="text-xs font-medium text-muted-foreground">
              Assignee
            </label>
            {canManage ? (
              <NativeSelect
                id="case-assignee"
                value={c.assignee?.id ?? ''}
                disabled={assignCase.isPending}
                onChange={(e) =>
                  assignCase.mutate({
                    id: c.id,
                    input: { assigneeId: e.target.value || null },
                  })
                }
                className="h-9 text-sm"
              >
                <NativeSelectOption value="">Unassigned</NativeSelectOption>
                {[...assigneeOptions.entries()].map(([id, name]) => (
                  <NativeSelectOption key={id} value={id}>
                    {name}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            ) : (
              <p className="text-sm font-medium">{c.assignee?.name ?? 'Unassigned'}</p>
            )}
          </div>
        </div>

        {/* Status stepper */}
        <div className="border-t pt-3">
          <p className="mb-2 text-xs font-medium text-muted-foreground">Case status</p>
          <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
            {STATUS_FLOW.map((step) => {
              const current = c.status === step.status;
              return (
                <button
                  key={step.status}
                  type="button"
                  disabled={!canManage || current}
                  onClick={() => setStatusModal(step.status)}
                  className={
                    current
                      ? 'flex min-h-9 items-center justify-center gap-1.5 rounded-lg border border-primary bg-primary/10 px-2.5 py-1.5 text-xs font-semibold text-primary'
                      : canManage
                        ? 'flex min-h-9 items-center justify-center gap-1.5 rounded-lg border bg-background px-2.5 py-1.5 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground'
                        : 'flex min-h-9 cursor-default items-center justify-center gap-1.5 rounded-lg border bg-muted/30 px-2.5 py-1.5 text-xs text-muted-foreground'
                  }
                >
                  {current && <Check className="size-3.5" aria-hidden />}
                  {step.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Key numbers & monthly estimates */}
        <div className="grid grid-cols-1 gap-2.5 border-t pt-3 sm:grid-cols-3">
          <div className="rounded-lg border bg-muted/30 p-3">
            <p className="text-xs text-muted-foreground">Window shortage</p>
            <p className="mt-0.5 text-base font-bold text-red-700 tabular-nums dark:text-red-400">
              {c.gapQuantity ? baseQuantityLabel(c.gapQuantity, c.stockItem.baseUnit) : '—'}
              {c.gapPct ? ` (${c.gapPct}%)` : ''}
            </p>
            <p className="text-xs text-muted-foreground tabular-nums">
              {c.lossAmount ? rupees(c.lossAmount) : 'Uncosted'} in window
            </p>
          </div>
          <div className="rounded-lg border bg-muted/30 p-3">
            <p className="text-xs text-muted-foreground">Est. monthly food cost</p>
            <p className="mt-0.5 text-base font-bold tabular-nums">
              {c.estMonthlyFoodCost ? rupees(c.estMonthlyFoodCost) : '—'}
            </p>
            <p className="text-xs text-muted-foreground">Estimate · scaled to 30 days</p>
          </div>
          <div className="rounded-lg border bg-muted/30 p-3">
            <p className="text-xs text-muted-foreground">Est. monthly unbilled</p>
            <p className="mt-0.5 text-base font-bold tabular-nums">
              {c.estMonthlyUnbilled ? rupees(c.estMonthlyUnbilled) : '—'}
            </p>
            <p className="text-xs text-muted-foreground">Estimate · scaled to 30 days</p>
          </div>
        </div>
      </header>

      {/* Narrative status gate: findings stay hidden until READY */}
      {c.narrativeStatus === 'PENDING' && (
        <section className="flex items-center gap-3 rounded-xl border border-indigo-200 bg-indigo-50/60 p-5 text-sm dark:border-indigo-900/60 dark:bg-indigo-950/30">
          <Loader2
            className="size-5 shrink-0 animate-spin text-indigo-600 dark:text-indigo-400"
            aria-hidden
          />
          <div>
            <p className="font-semibold">AI summary is being written</p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Findings and evidence appear automatically once the summary is validated.
            </p>
          </div>
        </section>
      )}

      {c.narrativeStatus === 'FAILED' && (
        <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/40 bg-destructive/10 p-5 text-sm">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 size-5 shrink-0 text-destructive" aria-hidden />
            <div>
              <p className="font-semibold text-destructive">AI summary failed · Retry</p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                The summary could not be validated against the case findings. Retry to generate a
                verified explanation.
              </p>
            </div>
          </div>
          {canManage && (
            <Button
              type="button"
              size="sm"
              disabled={retryNarrative.isPending}
              onClick={() => retryNarrative.mutate({ id: c.id })}
            >
              <RefreshCw
                className={`size-3.5 ${retryNarrative.isPending ? 'animate-spin' : ''}`}
                aria-hidden
              />
              Retry
            </Button>
          )}
        </section>
      )}

      {c.narrativeStatus === 'READY' && c.narrative && (
        <>
          {/* AI Headline */}
          <section className="space-y-2 rounded-xl border border-indigo-200/80 bg-indigo-50/40 p-4 sm:p-5 dark:border-indigo-900/60 dark:bg-indigo-950/20">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-800 dark:text-indigo-300">
                <Sparkles className="size-3.5" aria-hidden />
                AI investigation summary
              </span>
              <span className="rounded-full border border-indigo-200 bg-background px-2 py-0.5 text-[11px] font-medium text-muted-foreground dark:border-indigo-900">
                Verified against findings
              </span>
            </div>
            <p className="text-sm leading-relaxed font-medium sm:text-base">
              {c.narrative.headline}
            </p>
          </section>

          {/* Evidence Chain */}
          <EvidenceChainSection
            evidence={c.evidence}
            narrativeSteps={c.narrative.steps}
            onOpenRecord={setDrawerRecord}
          />

          {/* Staff comparison + Ruled out */}
          <div className="grid gap-5 lg:grid-cols-2">
            <StaffComparisonCard steps={findingsSteps} baseUnit={c.stockItem.baseUnit} />
            <RuledOutCard steps={findingsSteps} baseUnit={c.stockItem.baseUnit} />
          </div>

          {/* Void timeline */}
          <VoidTimelineCard
            steps={findingsSteps}
            baseUnit={c.stockItem.baseUnit}
            onOpenRecord={setDrawerRecord}
          />

          {/* Innocent explanations */}
          {c.narrative.innocentExplanations.length > 0 && (
            <section className="space-y-2 rounded-xl border bg-card p-4 sm:p-5">
              <h2 className="flex items-center gap-2 text-sm font-semibold">
                <HelpCircle className="size-4 text-muted-foreground" aria-hidden />
                Innocent & operational explanations to consider
              </h2>
              <ul className="list-disc space-y-1.5 pl-5 text-sm text-muted-foreground">
                {c.narrative.innocentExplanations.map((line, idx) => (
                  <li key={idx}>{line}</li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}

      {/* Actions & Notes + Audit trail */}
      <div className="grid gap-5 lg:grid-cols-2">
        <ActionsCard detail={c} people={people} canManage={canManage} />
        <NotesAndTrailCard detail={c} canManage={canManage} />
      </div>

      {/* Modals & Drawer */}
      <EvidenceDrawer record={drawerRecord} onClose={() => setDrawerRecord(null)} />

      {statusModal && (
        <StatusModal
          caseId={c.id}
          currentStatus={c.status}
          targetStatus={statusModal}
          onClose={() => setStatusModal(null)}
        />
      )}

      {exportModal && <ExportModal detail={c} onClose={() => setExportModal(false)} />}
    </div>
  );
}

function EvidenceChainSection({
  evidence,
  narrativeSteps,
  onOpenRecord,
}: {
  evidence: LossCaseDetail['evidence'];
  narrativeSteps: NonNullable<LossCaseDetail['narrative']>['steps'];
  onOpenRecord: (ref: LossRecordRef) => void;
}): ReactElement {
  const byFindingId = new Map(narrativeSteps.map((s) => [s.findingId, s.sentence]));
  return (
    <section aria-label="Evidence chain" className="space-y-3 rounded-xl border bg-card p-4 sm:p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-sm font-semibold">Evidence chain (12 checks)</h2>
        <ContextualHelp topic="Evidence checks">
          {
            'Use these checks to see which explanations the case investigated and what still needs review.'
          }
        </ContextualHelp>
        <span className="text-xs text-muted-foreground">
          Click any record chip to inspect its full lifecycle
        </span>
      </div>
      <ol className="divide-y">
        {evidence.map((ev) => {
          const fid = `F${ev.step}`;
          const sentence = byFindingId.get(fid);
          return (
            <li key={ev.step} className="space-y-2 py-3 first:pt-1 last:pb-1">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="text-xs font-semibold text-muted-foreground uppercase">
                  {FINDING_LABELS[ev.findingType] ?? `${ev.step}. ${ev.findingType}`}
                </span>
                <span className="font-mono text-[11px] text-muted-foreground">{fid}</span>
              </div>
              {sentence && <p className="text-sm leading-relaxed">{sentence}</p>}
              {ev.records.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {ev.records.map((ref) => (
                    <button
                      key={`${ev.step}:${ref.type}:${ref.id}`}
                      type="button"
                      onClick={() => onOpenRecord(ref)}
                      className="inline-flex min-h-7 items-center rounded-md border bg-muted/40 px-2 py-0.5 text-xs font-medium hover:bg-muted"
                    >
                      {ref.label}
                    </button>
                  ))}
                </div>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function StaffComparisonCard({
  steps,
  baseUnit,
}: {
  steps: FindingStep[];
  baseUnit: 'G' | 'ML' | 'UNIT';
}): ReactElement {
  const staffStep = steps.find((s) => s.type === 'staffConcentration');
  const rows = (staffStep?.numbers.staff ?? []) as {
    person: { id: string; name: string };
    asVoider: { voids: number; usage: string };
    asCaptain: { voids: number; usage: string };
    sharePct: number;
    windowPerWeek: number;
    baselinePerWeek: number;
  }[];

  return (
    <section
      aria-label="Staff comparison"
      className="space-y-3 rounded-xl border bg-card p-4 sm:p-5"
    >
      <div className="flex items-center gap-2">
        <Users className="size-4 text-muted-foreground" aria-hidden />
        <h2 className="text-sm font-semibold">Staff comparison (voider & captain)</h2>
      </div>
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No post-cooking voids were linked to specific staff in this window.
        </p>
      ) : (
        <div className="space-y-2.5">
          {rows.map((row) => (
            <div key={row.person.id} className="rounded-lg border bg-muted/20 p-3 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-semibold">{row.person.name}</span>
                <Badge variant="outline" className="tabular-nums">
                  {row.sharePct}% of suspicious gap
                </Badge>
              </div>
              <div className="mt-2 grid grid-cols-2 gap-2">
                <div>
                  <span className="text-muted-foreground">As voider</span>
                  <p className="font-medium tabular-nums">
                    {row.asVoider.voids} ({baseQuantityLabel(row.asVoider.usage, baseUnit)})
                  </p>
                </div>
                <div>
                  <span className="text-muted-foreground">As captain</span>
                  <p className="font-medium tabular-nums">
                    {row.asCaptain.voids} ({baseQuantityLabel(row.asCaptain.usage, baseUnit)})
                  </p>
                </div>
                <div>
                  <span className="text-muted-foreground">Window rate</span>
                  <p className="font-medium tabular-nums">{row.windowPerWeek} / week</p>
                </div>
                <div>
                  <span className="text-muted-foreground">6-wk baseline</span>
                  <p className="font-medium tabular-nums">{row.baselinePerWeek} / week</p>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function RuledOutCard({
  steps,
  baseUnit,
}: {
  steps: FindingStep[];
  baseUnit: 'G' | 'ML' | 'UNIT';
}): ReactElement {
  const ruled = steps.find((s) => s.type === 'ruledOut')?.numbers ?? {};
  const supplier = String(ruled.supplier ?? 'NO_RECEIPTS');
  const waste = String(ruled.waste ?? 'NONE_LOGGED');
  const wasteLogged = String(ruled.wasteLogged ?? '0');
  const otherShifts = String(ruled.otherShifts ?? 'NOT_CLEAR');
  const countError = String(ruled.countError ?? 'NOT_YET_CHECKED');

  const items = [
    {
      label: 'Supplier short-delivery',
      ok: supplier === 'RULED_OUT',
      value:
        supplier === 'RULED_OUT'
          ? 'Ruled out — all receipts matched POs'
          : supplier === 'NO_RECEIPTS'
            ? 'No receipts in window'
            : 'Not ruled out — check short / non-PO receipts',
    },
    {
      label: 'Waste logging',
      ok: waste === 'LOGGED',
      value:
        waste === 'LOGGED'
          ? `${baseQuantityLabel(wasteLogged, baseUnit)} logged as waste`
          : 'No waste logged in window',
    },
    {
      label: 'Other shifts',
      ok: otherShifts === 'NORMAL',
      value:
        otherShifts === 'NORMAL'
          ? 'Normal outside flagged shifts'
          : 'No narrow shift concentration',
    },
    {
      label: 'Count / unit error',
      ok: countError === 'RECHECKED',
      value:
        countError === 'RECHECKED'
          ? 'Recount submitted after window'
          : 'Not yet checked — request a recount below',
    },
  ];

  return (
    <section
      aria-label="Ruled out checks"
      className="space-y-3 rounded-xl border bg-card p-4 sm:p-5"
    >
      <div className="flex items-center gap-2">
        <ShieldCheck className="size-4 text-muted-foreground" aria-hidden />
        <h2 className="text-sm font-semibold">Ruled out & remaining checks</h2>
      </div>
      <ul className="space-y-2.5">
        {items.map((item) => (
          <li
            key={item.label}
            className="flex items-start gap-2.5 rounded-lg border bg-muted/20 p-3 text-xs"
          >
            {item.ok ? (
              <CheckCircle2
                className="mt-0.5 size-4 shrink-0 text-emerald-600 dark:text-emerald-400"
                aria-hidden
              />
            ) : (
              <HelpCircle
                className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400"
                aria-hidden
              />
            )}
            <div>
              <p className="font-semibold">{item.label}</p>
              <p className="text-muted-foreground">{item.value}</p>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

function VoidTimelineCard({
  steps,
  baseUnit,
  onOpenRecord,
}: {
  steps: FindingStep[];
  baseUnit: 'G' | 'ML' | 'UNIT';
  onOpenRecord: (ref: LossRecordRef) => void;
}): ReactElement {
  const f4 = steps.find((s) => s.type === 'voidsAfterCooking');
  const voids = (f4?.numbers.voids ?? []) as {
    voidId: string;
    kot: string;
    dish: string;
    quantity: number;
    usage: string;
    minutesAfterCookingStarted: number | null;
    reason: string;
    voidedBy: string;
    captain: string | null;
    resolution: string;
    suspicious: boolean;
  }[];

  return (
    <section
      aria-label="Post-cooking void timeline"
      className="space-y-3 rounded-xl border bg-card p-4 sm:p-5"
    >
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">Post-cooking void timeline</h2>
        <span className="text-xs text-muted-foreground">{voids.length} voids</span>
      </div>

      {voids.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No post-cooking voids touched this ingredient in the window.
        </p>
      ) : (
        <ul className="space-y-2.5">
          {voids.map((v) => (
            <li
              key={v.voidId}
              className="flex flex-wrap items-start justify-between gap-2 rounded-lg border bg-muted/20 p-3 text-xs"
            >
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      onOpenRecord({ type: 'void', id: v.voidId, label: `Void · ${v.kot}` })
                    }
                    className="rounded border bg-background px-1.5 py-0.5 font-medium hover:bg-muted"
                  >
                    Void · {v.kot}
                  </button>
                  <span className="font-semibold">
                    {v.quantity} × {v.dish}
                  </span>
                  {v.suspicious && <Badge variant="destructive">Flagged</Badge>}
                </div>
                <p className="text-muted-foreground">
                  {v.reason} · Voided by {v.voidedBy}
                  {v.captain ? ` · Captain ${v.captain}` : ''}
                  {v.minutesAfterCookingStarted !== null
                    ? ` · ${v.minutesAfterCookingStarted} min after cooking started`
                    : ''}
                </p>
              </div>
              <div className="text-right tabular-nums">
                <p className="font-semibold">{baseQuantityLabel(v.usage, baseUnit)}</p>
                <p className="text-muted-foreground">
                  {v.resolution.replace(/_/g, ' ').toLowerCase()}
                </p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function ActionsCard({
  detail,
  people,
  canManage,
}: {
  detail: LossCaseDetail;
  people: { id: string; name: string }[];
  canManage: boolean;
}): ReactElement {
  const act = useLossCaseAction();
  const [spotDays, setSpotDays] = useState(7);
  const { recount, spotCount, checklist = {} } = detail.actions;
  const cctvDone = Boolean(checklist.cctv?.done);

  return (
    <section
      aria-label="Recommended actions"
      className="space-y-4 rounded-xl border bg-card p-4 sm:p-5"
    >
      <h2 className="text-sm font-semibold">Actions & verification checklist</h2>

      {/* Recount */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/20 p-3 text-sm">
        <div className="min-w-0">
          <p className="font-medium">Request blind recount</p>
          <p className="text-xs text-muted-foreground">
            Adds {detail.stockItem.name} to an open spot count and notifies counters.
          </p>
          {recount && (
            <Link
              href={`/inventory/stock-count/${recount.countId}`}
              className="mt-1 inline-flex items-center gap-1 text-xs text-indigo-700 underline dark:text-indigo-300"
            >
              Open recount sheet
              <ExternalLink className="size-3" aria-hidden />
            </Link>
          )}
        </div>
        {canManage && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={act.isPending}
            onClick={() => act.mutate({ id: detail.id, input: { action: 'recount' } })}
          >
            <ClipboardCheck className="size-3.5" aria-hidden />
            {recount ? 'Recount again' : 'Request recount'}
          </Button>
        )}
      </div>

      {/* Daily spot count */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/20 p-3 text-sm">
        <div className="min-w-0">
          <p className="font-medium">Daily spot count</p>
          <p className="text-xs text-muted-foreground">
            {spotCount
              ? `Marked due daily until ${spotCount.until} (${spotCount.days} days).`
              : `Mark ${detail.stockItem.name} "Due today" on every count sheet.`}
          </p>
        </div>
        {canManage && (
          <div className="flex items-center gap-1.5">
            <Input
              type="number"
              min={1}
              max={30}
              aria-label="Spot count days"
              value={spotDays}
              onChange={(e) => setSpotDays(Math.max(1, Math.min(30, Number(e.target.value) || 1)))}
              className="h-8 w-16 text-center text-xs tabular-nums"
            />
            <span className="text-xs text-muted-foreground">days</span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={act.isPending}
              onClick={() =>
                act.mutate({ id: detail.id, input: { action: 'spot-count', days: spotDays } })
              }
            >
              Set
            </Button>
          </div>
        )}
      </div>

      {/* CCTV & Talk checklist */}
      <div className="space-y-2 rounded-lg border bg-muted/20 p-3 text-sm">
        <p className="font-medium">Investigation checklist</p>
        <label className="flex min-h-8 items-center gap-2.5 text-xs sm:text-sm">
          <input
            type="checkbox"
            className="size-4"
            checked={cctvDone}
            disabled={!canManage || act.isPending}
            onChange={(e) =>
              act.mutate({
                id: detail.id,
                input: { action: 'checklist', item: 'cctv', done: e.target.checked },
              })
            }
          />
          <Camera className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          <span>Review kitchen/pass CCTV for the flagged shifts</span>
        </label>
        {people.map((person) => {
          const done = Boolean(checklist[`talk:${person.id}`]?.done);
          return (
            <label key={person.id} className="flex min-h-8 items-center gap-2.5 text-xs sm:text-sm">
              <input
                type="checkbox"
                className="size-4"
                checked={done}
                disabled={!canManage || act.isPending}
                onChange={(e) =>
                  act.mutate({
                    id: detail.id,
                    input: {
                      action: 'checklist',
                      item: 'talk',
                      key: person.id,
                      done: e.target.checked,
                    },
                  })
                }
              />
              <UserCheck className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              <span>Talk with {person.name} about the flagged voids</span>
            </label>
          );
        })}
      </div>
    </section>
  );
}

function NotesAndTrailCard({
  detail,
  canManage,
}: {
  detail: LossCaseDetail;
  canManage: boolean;
}): ReactElement {
  const [note, setNote] = useState('');
  const addNote = useAddLossCaseNote();

  const submitNote = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = note.trim();
    if (!trimmed) return;
    addNote.mutate({ id: detail.id, input: { note: trimmed } }, { onSuccess: () => setNote('') });
  };

  return (
    <section
      aria-label="Notes and audit trail"
      className="space-y-4 rounded-xl border bg-card p-4 sm:p-5"
    >
      <h2 className="text-sm font-semibold">Notes & audit trail</h2>

      {canManage && (
        <form onSubmit={submitNote} className="space-y-2">
          <Textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Add an investigation note…"
            rows={2}
            maxLength={2000}
            aria-label="Investigation note"
          />
          <Button type="submit" size="sm" disabled={addNote.isPending || !note.trim()}>
            <MessageSquarePlus className="size-3.5" aria-hidden />
            {addNote.isPending ? 'Saving…' : 'Add note'}
          </Button>
        </form>
      )}

      <ol className="max-h-96 space-y-2.5 overflow-y-auto border-l-2 border-border pl-3.5 text-xs">
        {[...detail.events].reverse().map((ev) => (
          <li key={ev.id} className="relative">
            <span
              className="absolute top-1.5 -left-[19px] size-2 rounded-full border-2 border-background bg-muted-foreground"
              aria-hidden
            />
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <span className="font-semibold">{eventLabel(ev)}</span>
              <span className="inline-flex items-center gap-1 text-muted-foreground tabular-nums">
                <Clock className="size-3" aria-hidden />
                {shortDateTime(ev.createdAt)}
              </span>
            </div>
            {ev.actor && <p className="text-muted-foreground">By {ev.actor.name}</p>}
            {ev.note && (
              <p className="mt-1 rounded bg-muted/50 px-2.5 py-1.5 text-xs text-foreground">
                {ev.note}
              </p>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}

function eventLabel(ev: LossCaseEvent): string {
  switch (ev.kind) {
    case 'OPENED':
      return 'Case opened';
    case 'NARRATIVE_READY':
      return 'AI summary ready';
    case 'NARRATIVE_FAILED':
      return 'AI summary failed';
    case 'VIEWED':
      return 'Case viewed';
    case 'STATUS_CHANGED':
      return `Status changed (${String(ev.data.from ?? '')} → ${String(ev.data.to ?? '')})`;
    case 'ASSIGNED':
      return ev.data.assigneeId ? 'Case assigned' : 'Assignee cleared';
    case 'NOTE':
      return 'Note added';
    case 'ACTION':
      return `Action: ${String(ev.data.action ?? '')}`;
    case 'EXPORTED':
      return 'Exported PDF';
    default:
      return ev.kind;
  }
}

function StatusModal({
  caseId,
  currentStatus,
  targetStatus,
  onClose,
}: {
  caseId: string;
  currentStatus: LossCaseStatus;
  targetStatus: LossCaseStatus;
  onClose: () => void;
}): ReactElement {
  const [note, setNote] = useState('');
  const update = useUpdateLossCaseStatus();
  const needsNote = targetStatus === 'RESOLVED' || targetStatus === 'DISMISSED';

  return (
    <Dialog open onOpenChange={(open) => !open && !update.isPending && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Move case to {targetStatus.replace('_', ' ').toLowerCase()}?</DialogTitle>
          <DialogDescription>
            Current status is {currentStatus.replace('_', ' ').toLowerCase()}.
            {needsNote ? ' Add a closing note for the audit trail.' : ' Add an optional note.'}
          </DialogDescription>
        </DialogHeader>
        <Textarea
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder={
            needsNote ? 'Explain the finding or resolution (required)…' : 'Optional note…'
          }
          rows={3}
          maxLength={2000}
          aria-label="Status change note"
        />
        <DialogFooter>
          <Button type="button" variant="outline" disabled={update.isPending} onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="button"
            disabled={update.isPending || (needsNote && !note.trim())}
            onClick={() =>
              update.mutate(
                {
                  id: caseId,
                  input: {
                    status: targetStatus,
                    ...(note.trim() && { note: note.trim() }),
                  },
                },
                { onSuccess: onClose },
              )
            }
          >
            {update.isPending ? 'Saving…' : 'Confirm'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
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
