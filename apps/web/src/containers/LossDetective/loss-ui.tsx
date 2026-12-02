'use client';

import type {
  LossCaseConfidence,
  LossCaseStatus,
  LossFlagKind,
  LossFlagStatus,
  LossVarianceStatus,
} from '@rms/api-contract';
import { formatRupees } from '@rms/shared';
import { cn } from 'cn';
import { AlertTriangle, CheckCircle2, HelpCircle, TrendingUp } from 'lucide-react';
import type { ReactElement } from 'react';

import { baseQuantityLabel } from '@/containers/Waste/waste-ui';

export { baseQuantityLabel };

export const rupees = (value: string | number): string => formatRupees(value);

export const signedRupees = (value: string | number): string => {
  const n = Number(value);
  if (!Number.isFinite(n) || n === 0) return formatRupees(0);
  return `${n < 0 ? '−' : ''}${formatRupees(Math.abs(n))}`;
};

export function shortDate(iso: string): string {
  return new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium' }).format(new Date(iso));
}

export function shortDateTime(iso: string): string {
  return new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short' }).format(
    new Date(iso),
  );
}

const VARIANCE_META: Record<LossVarianceStatus, { label: string; cls: string }> = {
  CRITICAL: {
    label: 'Critical',
    cls: 'border-red-200 bg-red-100 text-red-800 dark:border-red-900/60 dark:bg-red-950/60 dark:text-red-300',
  },
  WATCH: {
    label: 'Watch',
    cls: 'border-amber-200 bg-amber-100 text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/60 dark:text-amber-300',
  },
  CHECK: {
    label: 'Check',
    cls: 'border-blue-200 bg-blue-100 text-blue-800 dark:border-blue-900/60 dark:bg-blue-950/60 dark:text-blue-300',
  },
  NEEDS_COST: {
    label: 'Needs cost',
    cls: 'border-slate-300 bg-slate-100 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300',
  },
  OK: {
    label: 'OK',
    cls: 'border-emerald-200 bg-emerald-100 text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/60 dark:text-emerald-300',
  },
  FIRST_COUNT: {
    label: 'First count',
    cls: 'border-border bg-muted text-muted-foreground',
  },
};

export function VarianceStatusBadge({ status }: { status: LossVarianceStatus }): ReactElement {
  const meta = VARIANCE_META[status];
  return (
    <span
      className={cn(
        'inline-flex h-5 shrink-0 items-center rounded-full border px-2 text-xs font-medium whitespace-nowrap',
        meta.cls,
      )}
    >
      {meta.label}
    </span>
  );
}

const CASE_STATUS_META: Record<LossCaseStatus, { label: string; cls: string }> = {
  OPEN: {
    label: 'Open',
    cls: 'border-red-200 bg-red-100 text-red-800 dark:border-red-900/60 dark:bg-red-950/60 dark:text-red-300',
  },
  UNDER_REVIEW: {
    label: 'Under review',
    cls: 'border-amber-200 bg-amber-100 text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/60 dark:text-amber-300',
  },
  RESOLVED: {
    label: 'Resolved',
    cls: 'border-emerald-200 bg-emerald-100 text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/60 dark:text-emerald-300',
  },
  DISMISSED: {
    label: 'Dismissed',
    cls: 'border-border bg-muted text-muted-foreground',
  },
};

export function CaseStatusBadge({ status }: { status: LossCaseStatus }): ReactElement {
  const meta = CASE_STATUS_META[status];
  return (
    <span
      className={cn(
        'inline-flex h-5 shrink-0 items-center rounded-full border px-2 text-xs font-medium whitespace-nowrap',
        meta.cls,
      )}
    >
      {meta.label}
    </span>
  );
}

const CONFIDENCE_META: Record<LossCaseConfidence, { label: string; cls: string }> = {
  HIGH: {
    label: 'High confidence',
    cls: 'border-red-200 bg-red-50 text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300',
  },
  MEDIUM: {
    label: 'Medium confidence',
    cls: 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300',
  },
  LOW: {
    label: 'Low confidence',
    cls: 'border-border bg-muted/60 text-muted-foreground',
  },
};

export function ConfidenceBadge({ confidence }: { confidence: LossCaseConfidence }): ReactElement {
  const meta = CONFIDENCE_META[confidence];
  return (
    <span
      className={cn(
        'inline-flex h-5 shrink-0 items-center rounded-full border px-2 text-xs font-medium whitespace-nowrap',
        meta.cls,
      )}
    >
      {meta.label}
    </span>
  );
}

const FLAG_KIND_META: Record<LossFlagKind, { label: string; cls: string }> = {
  VOID_AFTER_COOKING: {
    label: 'Void after cooking',
    cls: 'border-amber-200 bg-amber-100 text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/60 dark:text-amber-300',
  },
  REPEATED_VOIDS: {
    label: 'Repeated voids',
    cls: 'border-red-200 bg-red-100 text-red-800 dark:border-red-900/60 dark:bg-red-950/60 dark:text-red-300',
  },
  BILL_CANCELLED_AFTER_COOKING: {
    label: 'Cooked bill cancelled',
    cls: 'border-red-200 bg-red-100 text-red-800 dark:border-red-900/60 dark:bg-red-950/60 dark:text-red-300',
  },
  LARGE_DISCOUNT: {
    label: 'Large discount',
    cls: 'border-blue-200 bg-blue-100 text-blue-800 dark:border-blue-900/60 dark:bg-blue-950/60 dark:text-blue-300',
  },
};

export function FlagKindBadge({ kind }: { kind: LossFlagKind }): ReactElement {
  const meta = FLAG_KIND_META[kind];
  return (
    <span
      className={cn(
        'inline-flex h-5 shrink-0 items-center rounded-full border px-2 text-xs font-medium whitespace-nowrap',
        meta.cls,
      )}
    >
      {meta.label}
    </span>
  );
}

const FLAG_STATUS_META: Record<LossFlagStatus, { label: string; cls: string }> = {
  NEW: {
    label: 'New',
    cls: 'border-indigo-200 bg-indigo-100 text-indigo-800 dark:border-indigo-900/60 dark:bg-indigo-950/60 dark:text-indigo-300',
  },
  SEEN: {
    label: 'Seen',
    cls: 'border-border bg-muted text-muted-foreground',
  },
  DISMISSED: {
    label: 'Dismissed',
    cls: 'border-border bg-muted/50 text-muted-foreground',
  },
};

export function FlagStatusBadge({ status }: { status: LossFlagStatus }): ReactElement {
  const meta = FLAG_STATUS_META[status];
  return (
    <span
      className={cn(
        'inline-flex h-5 shrink-0 items-center rounded-full border px-2 text-xs font-medium whitespace-nowrap',
        meta.cls,
      )}
    >
      {meta.label}
    </span>
  );
}

export function ReceiptMatchBadge({
  match,
}: {
  match: 'MATCHED' | 'SHORT' | 'OVER' | 'NO_PO';
}): ReactElement {
  if (match === 'MATCHED') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-100 px-2 py-0.5 text-xs font-medium text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/60 dark:text-emerald-300">
        <CheckCircle2 className="size-3.5" aria-hidden />
        Matched PO
      </span>
    );
  }
  if (match === 'SHORT') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-red-200 bg-red-100 px-2 py-0.5 text-xs font-medium text-red-800 dark:border-red-900/60 dark:bg-red-950/60 dark:text-red-300">
        <AlertTriangle className="size-3.5" aria-hidden />
        Short vs PO
      </span>
    );
  }
  if (match === 'OVER') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-blue-200 bg-blue-100 px-2 py-0.5 text-xs font-medium text-blue-800 dark:border-blue-900/60 dark:bg-blue-950/60 dark:text-blue-300">
        <TrendingUp className="size-3.5" aria-hidden />
        Over PO
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-border bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
      <HelpCircle className="size-3.5" aria-hidden />
      No PO
    </span>
  );
}
