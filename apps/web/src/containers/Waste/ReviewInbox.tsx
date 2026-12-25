'use client';

import { Permission } from '@rms/permissions';
import { cn } from 'cn';
import { type ReactElement, useState } from 'react';

import HubTabs from '@/components/HubTabs';
import { PageToolbar } from '@/components/PageHeader';
import { PAGE_ROOT } from '@/components/PageHeader/classes';
import { ContextualHelp } from '@/components/ui/contextual-help';
import usePermissionGuard from '@/hooks/auth/usePermissionGuard';
import { useWasteEntries } from '@/services/api/requests/waste';

import EntrySheet from './EntrySheet';
import {
  quantityLabel,
  rupees,
  stationLabel,
  timeLabel,
  WastePhoto,
  WasteStatusBadge,
} from './waste-ui';
import { WasteHeader, WasteTabs } from './WasteHome';

const FILTERS = [
  { value: 'NEEDS_REVIEW', label: 'Needs review' },
  { value: 'DISPUTED', label: 'Disputed' },
  { value: 'ACKNOWLEDGED', label: 'Acknowledged' },
] as const;

/** Review inbox: escalated entries; each opens in the side pane (bottom sheet on phones). */
export default function ReviewInbox(): ReactElement | null {
  const allowed = usePermissionGuard([Permission.WASTE_REVIEW]);
  const [status, setStatus] = useState<(typeof FILTERS)[number]['value']>('NEEDS_REVIEW');
  const [openId, setOpenId] = useState<string | null>(null);
  const entries = useWasteEntries({ status, page: 1, pageSize: 50 }, allowed);
  if (!allowed) return null;
  const rows = entries.data?.data ?? [];
  return (
    <div className={`${PAGE_ROOT} gap-5`}>
      <WasteHeader title="Review" />
      <PageToolbar tabs={<HubTabs hub="inventory" />}>
        <WasteTabs />
        <ContextualHelp topic="Waste review">
          {'Entries can appear here when they exceed the configured waste limits.'}
        </ContextualHelp>
        <div className="flex flex-wrap gap-2" role="group" aria-label="Status">
          {FILTERS.map((filter) => (
            <button
              key={filter.value}
              type="button"
              aria-pressed={status === filter.value}
              onClick={() => setStatus(filter.value)}
              className={cn(
                'h-9 rounded-full border px-4 text-sm font-medium',
                status === filter.value
                  ? 'border-primary bg-primary text-primary-foreground'
                  : 'bg-card',
              )}
            >
              {filter.label}
              {status === filter.value && entries.data ? ` · ${entries.data.meta.total}` : ''}
            </button>
          ))}
        </div>
      </PageToolbar>
      {entries.isLoading && <p className="text-sm text-muted-foreground">Loading…</p>}
      {!entries.isLoading && rows.length === 0 && (
        <p className="rounded-xl border bg-card p-8 text-center text-sm text-muted-foreground">
          {status === 'NEEDS_REVIEW' ? 'Nothing is waiting for review.' : 'No entries here yet.'}
        </p>
      )}
      <ul className="divide-y rounded-xl border bg-card">
        {rows.map((entry) => (
          <li key={entry.id}>
            <button
              type="button"
              onClick={() => setOpenId(entry.id)}
              aria-current={openId === entry.id ? 'true' : undefined}
              className={cn(
                'flex w-full items-center gap-3 p-3 text-left outline-none hover:bg-muted/50 focus-visible:bg-muted/50',
                openId === entry.id && 'bg-muted/60',
              )}
            >
              <WastePhoto entryId={entry.id} alt="" className="size-12 shrink-0" />
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium">
                  {entry.itemName} {quantityLabel(entry)}
                </div>
                <div className="truncate text-xs text-muted-foreground">
                  {entry.loggedBy.name} · {stationLabel(entry.station)} ·{' '}
                  {timeLabel(entry.createdAt)} · {entry.localDay}
                </div>
                {entry.escalation && (
                  <div className="truncate text-xs text-amber-800">
                    {entry.escalation === 'SINGLE_ENTRY'
                      ? 'Over the single-entry limit'
                      : 'Took the day over the limit'}
                  </div>
                )}
              </div>
              <div className="flex flex-col items-end gap-1">
                <span className="font-medium tabular-nums">{rupees(entry.cost)}</span>
                <WasteStatusBadge status={entry.status} />
              </div>
            </button>
          </li>
        ))}
      </ul>
      <EntrySheet entryId={openId} onClose={() => setOpenId(null)} />
    </div>
  );
}
