'use client';

import { lossCaseLabel, type LossFlagStatus, type LossRecordRef } from '@rms/api-contract';
import { Permission } from '@rms/permissions';
import { Check, ExternalLink, Flag, X } from 'lucide-react';
import Link from 'next/link';
import { type ReactElement, useState } from 'react';

import { Button } from '@/components/ui/button';
import { ContextualHelp } from '@/components/ui/contextual-help';
import usePermissions from '@/hooks/auth/usePermissions';
import { getApiErrorMessage } from '@/lib/api-error';
import { useLossFlags, useUpdateLossFlagStatus } from '@/services/api/requests/loss';

import EvidenceDrawer from './EvidenceDrawer';
import { FlagKindBadge, FlagStatusBadge, shortDateTime } from './loss-ui';

const FILTERS: { label: string; value: LossFlagStatus | 'ALL' }[] = [
  { label: 'All', value: 'ALL' },
  { label: 'New', value: 'NEW' },
  { label: 'Seen', value: 'SEEN' },
  { label: 'Dismissed', value: 'DISMISSED' },
];

export default function FlagsTab(): ReactElement {
  const { can } = usePermissions();
  const canManage = can(Permission.LOSS_MANAGE);
  const [status, setStatus] = useState<LossFlagStatus | 'ALL'>('ALL');
  const [page, setPage] = useState(1);
  const [drawerRecord, setDrawerRecord] = useState<LossRecordRef | null>(null);

  const flags = useLossFlags({
    page,
    pageSize: 20,
    ...(status !== 'ALL' && { status }),
  });
  const updateStatus = useUpdateLossFlagStatus();
  const rows = flags.data?.data ?? [];
  const meta = flags.data?.meta;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter flags">
          {FILTERS.map((filter) => (
            <Button
              key={filter.value}
              type="button"
              size="sm"
              variant={status === filter.value ? 'secondary' : 'outline'}
              onClick={() => {
                setStatus(filter.value);
                setPage(1);
              }}
            >
              {filter.label}
              {filter.value === 'NEW' && (flags.data?.newCount ?? 0) > 0 && (
                <span className="ml-1.5 rounded-full bg-indigo-600 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                  {flags.data?.newCount}
                </span>
              )}
            </Button>
          ))}
        </div>
        <div className="flex items-center gap-1">
          <p className="text-xs text-muted-foreground">
            Live flags trigger immediately on voids after cooking, repeated shift voids, cancelled
            cooked bills and large discounts.
          </p>
          <ContextualHelp topic="Loss flags" besideLabel>
            {
              'Flags mark activity or stock differences that met a configured rule and may need review.'
            }
          </ContextualHelp>
        </div>
      </div>

      {flags.isPending && (
        <div className="rounded-xl border bg-card px-4 py-10 text-center text-sm text-muted-foreground">
          Loading live flags…
        </div>
      )}
      {flags.isError && (
        <div className="rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-6 text-sm text-destructive">
          {getApiErrorMessage(flags.error, 'Could not load live flags.')}
        </div>
      )}
      {flags.isSuccess && rows.length === 0 && (
        <div className="rounded-xl border bg-card px-4 py-10 text-center">
          <Flag className="mx-auto size-7 text-muted-foreground/60" aria-hidden />
          <p className="mt-2 font-medium">
            No live flags {status !== 'ALL' ? `in ${status.toLowerCase()}` : 'yet'}
          </p>
          <p className="mt-1 text-sm text-muted-foreground">
            Real-time alerts will appear here during service when a threshold is hit.
          </p>
        </div>
      )}

      {rows.length > 0 && (
        <ul className="space-y-3">
          {rows.map((flag) => (
            <li
              key={flag.id}
              className="rounded-xl border bg-card p-4 transition-colors hover:border-border/80"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <FlagKindBadge kind={flag.kind} />
                    <FlagStatusBadge status={flag.status} />
                    {flag.servicePeriodName && (
                      <span className="text-xs text-muted-foreground">
                        {flag.servicePeriodName}
                      </span>
                    )}
                    <span className="text-xs text-muted-foreground tabular-nums">
                      {shortDateTime(flag.occurredAt)}
                    </span>
                  </div>

                  <p className="font-medium">{flag.title}</p>
                  <p className="text-sm text-muted-foreground">{flag.summary}</p>

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    {flag.subjectUsers.map((user) => (
                      <span
                        key={user.id}
                        className="inline-flex items-center rounded-md bg-muted px-2 py-0.5 text-xs font-medium"
                      >
                        {user.name}
                      </span>
                    ))}
                    {flag.records.map((ref) => (
                      <button
                        key={`${ref.type}:${ref.id}`}
                        type="button"
                        onClick={() => setDrawerRecord(ref)}
                        className="inline-flex items-center gap-1 rounded-md border bg-background px-2 py-0.5 text-xs font-medium hover:bg-muted"
                      >
                        {ref.label}
                      </button>
                    ))}
                    {flag.caseId && flag.caseNumber !== null && (
                      <Link
                        href={`/inventory/loss/cases/${flag.caseId}`}
                        className="inline-flex items-center gap-1 rounded-md border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-xs font-medium text-indigo-800 hover:bg-indigo-100 dark:border-indigo-900/60 dark:bg-indigo-950/60 dark:text-indigo-300"
                      >
                        Linked to {lossCaseLabel(flag.caseNumber)}
                        <ExternalLink className="size-3" aria-hidden />
                      </Link>
                    )}
                  </div>
                </div>

                {canManage && flag.status !== 'DISMISSED' && (
                  <div className="flex shrink-0 items-center gap-2">
                    {flag.status === 'NEW' && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={updateStatus.isPending}
                        onClick={() =>
                          updateStatus.mutate({ id: flag.id, input: { status: 'SEEN' } })
                        }
                      >
                        <Check className="size-3.5" aria-hidden />
                        Mark seen
                      </Button>
                    )}
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      disabled={updateStatus.isPending}
                      onClick={() =>
                        updateStatus.mutate({ id: flag.id, input: { status: 'DISMISSED' } })
                      }
                    >
                      <X className="size-3.5" aria-hidden />
                      Dismiss
                    </Button>
                  </div>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      {meta && meta.totalPages > 1 && (
        <div className="flex items-center justify-between rounded-xl border bg-card px-4 py-2 text-sm">
          <Button
            variant="ghost"
            size="sm"
            disabled={page <= 1}
            onClick={() => setPage((p) => p - 1)}
          >
            Previous
          </Button>
          <span className="text-muted-foreground">
            Page {page} of {meta.totalPages}
          </span>
          <Button
            variant="ghost"
            size="sm"
            disabled={page >= meta.totalPages}
            onClick={() => setPage((p) => p + 1)}
          >
            Next
          </Button>
        </div>
      )}

      <EvidenceDrawer record={drawerRecord} onClose={() => setDrawerRecord(null)} />
    </div>
  );
}
