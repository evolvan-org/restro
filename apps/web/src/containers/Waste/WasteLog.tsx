'use client';

import {
  WASTE_ENTRY_STATUSES,
  WASTE_STATUS_LABELS,
  type WasteEntry,
  type WasteEntryStatus,
} from '@rms/api-contract';
import { Permission } from '@rms/permissions';
import { cn } from 'cn';
import { LayoutGrid, List, Search } from 'lucide-react';
import { type ReactElement, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import usePermissionGuard from '@/hooks/auth/usePermissionGuard';
import usePermissions from '@/hooks/auth/usePermissions';
import useDebouncedValue from '@/hooks/useDebouncedValue';
import useMediaQuery from '@/hooks/useMediaQuery';
import {
  useReviewWaste,
  useWasteEntries,
  useWasteReasons,
  useWasteToday,
} from '@/services/api/requests/waste';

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

type Range = 'TODAY' | '7_DAYS' | '30_DAYS' | 'ALL';
const RANGES: { value: Range; label: string; days: number | null }[] = [
  { value: 'TODAY', label: 'Today', days: 0 },
  { value: '7_DAYS', label: 'Last 7 days', days: 6 },
  { value: '30_DAYS', label: 'Last 30 days', days: 29 },
  { value: 'ALL', label: 'All time', days: null },
];

function shift(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - days);
  return date.toISOString().slice(0, 10);
}

const PAGE_SIZE = 25;

/** Waste log: table with a detail drawer on desktop, photo cards on tablet (toggle). */
export default function WasteLog(): ReactElement | null {
  // Staff with only waste:log see their own entries here (the API scopes the list to them).
  const allowed = usePermissionGuard([
    Permission.WASTE_LOG,
    Permission.WASTE_READ,
    Permission.WASTE_REVIEW,
  ]);
  const { can } = usePermissions();
  const wide = useMediaQuery('(min-width: 1100px)');
  const [view, setView] = useState<'table' | 'cards' | null>(null);
  const [status, setStatus] = useState<WasteEntryStatus | ''>('');
  const [reasonId, setReasonId] = useState('');
  const [range, setRange] = useState<Range>('TODAY');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [openId, setOpenId] = useState<string | null>(null);
  const q = useDebouncedValue(search.trim(), 300);
  const today = useWasteToday(allowed);
  const reasons = useWasteReasons(allowed && can(Permission.WASTE_SETTINGS));
  const day = today.data?.day;
  const days = RANGES.find((entry) => entry.value === range)!.days;
  const entries = useWasteEntries(
    {
      page,
      pageSize: PAGE_SIZE,
      ...(status && { status }),
      ...(reasonId && { reasonId }),
      ...(q && { q }),
      ...(day && days !== null && { from: shift(day, days), to: day }),
    },
    allowed && Boolean(day),
  );
  const review = useReviewWaste();

  if (!allowed) return null;
  const layout = view ?? (wide ? 'table' : 'cards');
  const rows = entries.data?.data ?? [];
  const reasonOptions = reasons.data ?? [
    ...new Map(
      rows.map((entry) => [entry.reason.id, { id: entry.reason.id, name: entry.reason.name }]),
    ).values(),
  ];

  const reset = () => setPage(1);

  return (
    <div className="mx-auto w-full max-w-7xl space-y-5 px-4 py-6 sm:px-6">
      <WasteHeader
        subtitle={
          can(Permission.WASTE_READ) || can(Permission.WASTE_REVIEW)
            ? 'All entries with their photos'
            : 'Your entries with their photos'
        }
      />
      <WasteTabs />
      <div className="flex flex-wrap items-center gap-2">
        <label className="relative min-w-52 flex-1">
          <span className="sr-only">Search item or person</span>
          <Search
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <Input
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
              reset();
            }}
            placeholder="Search item or person"
            className="pl-9"
          />
        </label>
        <NativeSelect
          aria-label="Status"
          value={status}
          onChange={(event) => {
            setStatus(event.target.value as WasteEntryStatus | '');
            reset();
          }}
        >
          <NativeSelectOption value="">All status</NativeSelectOption>
          {WASTE_ENTRY_STATUSES.map((value) => (
            <NativeSelectOption key={value} value={value}>
              {WASTE_STATUS_LABELS[value]}
            </NativeSelectOption>
          ))}
        </NativeSelect>
        <NativeSelect
          aria-label="Reason"
          value={reasonId}
          onChange={(event) => {
            setReasonId(event.target.value);
            reset();
          }}
        >
          <NativeSelectOption value="">All reasons</NativeSelectOption>
          {reasonOptions.map((reason) => (
            <NativeSelectOption key={reason.id} value={reason.id}>
              {reason.name}
            </NativeSelectOption>
          ))}
        </NativeSelect>
        <NativeSelect
          aria-label="Date"
          value={range}
          onChange={(event) => {
            setRange(event.target.value as Range);
            reset();
          }}
        >
          {RANGES.map((option) => (
            <NativeSelectOption key={option.value} value={option.value}>
              {option.label}
            </NativeSelectOption>
          ))}
        </NativeSelect>
        <div className="flex gap-1" role="group" aria-label="Layout">
          <Button
            variant={layout === 'table' ? 'secondary' : 'ghost'}
            size="icon"
            aria-label="Table view"
            aria-pressed={layout === 'table'}
            onClick={() => setView('table')}
          >
            <List aria-hidden />
          </Button>
          <Button
            variant={layout === 'cards' ? 'secondary' : 'ghost'}
            size="icon"
            aria-label="Photo view"
            aria-pressed={layout === 'cards'}
            onClick={() => setView('cards')}
          >
            <LayoutGrid aria-hidden />
          </Button>
        </div>
      </div>

      {entries.isLoading && <p className="text-sm text-muted-foreground">Loading…</p>}
      {!entries.isLoading && rows.length === 0 && (
        <p className="rounded-xl border bg-card p-8 text-center text-sm text-muted-foreground">
          No waste entries match these filters.
        </p>
      )}

      {rows.length > 0 && layout === 'table' && (
        <div className="overflow-x-auto rounded-xl border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Item</TableHead>
                <TableHead>Reason</TableHead>
                <TableHead>Logged by</TableHead>
                <TableHead>Time</TableHead>
                <TableHead className="text-right">Cost</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((entry) => (
                <TableRow
                  key={entry.id}
                  className={cn('cursor-pointer', openId === entry.id && 'bg-muted/60')}
                  onClick={() => setOpenId(entry.id)}
                >
                  <TableCell>
                    <button
                      type="button"
                      className="flex items-center gap-3 text-left outline-none focus-visible:underline"
                      onClick={(event) => {
                        event.stopPropagation();
                        setOpenId(entry.id);
                      }}
                    >
                      <WastePhoto entryId={entry.id} alt="" className="size-10 shrink-0" />
                      <span>
                        <span className="block font-medium">
                          {entry.itemName} {quantityLabel(entry)}
                        </span>
                        <span className="block text-xs text-muted-foreground">
                          {stationLabel(entry.station)}
                        </span>
                      </span>
                    </button>
                  </TableCell>
                  <TableCell>{entry.reason.name}</TableCell>
                  <TableCell>{entry.loggedBy.name}</TableCell>
                  <TableCell className="tabular-nums">{timeLabel(entry.createdAt)}</TableCell>
                  <TableCell className="text-right tabular-nums">{rupees(entry.cost)}</TableCell>
                  <TableCell>
                    <WasteStatusBadge status={entry.status} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      {rows.length > 0 && layout === 'cards' && (
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {rows.map((entry) => (
            <WasteCard
              key={entry.id}
              entry={entry}
              onOpen={() => setOpenId(entry.id)}
              onAcknowledge={
                can(Permission.WASTE_REVIEW) && entry.status === 'NEEDS_REVIEW'
                  ? () => review.mutate({ id: entry.id, input: { action: 'ACKNOWLEDGE' } })
                  : undefined
              }
              pending={review.isPending}
            />
          ))}
        </ul>
      )}

      {entries.data && entries.data.meta.totalPages > 1 && (
        <div className="flex items-center justify-between text-sm">
          <span className="text-muted-foreground">
            Page {entries.data.meta.page} of {entries.data.meta.totalPages}
          </span>
          <div className="flex gap-2">
            <Button
              variant="outline"
              disabled={page <= 1}
              onClick={() => setPage((value) => value - 1)}
            >
              Previous
            </Button>
            <Button
              variant="outline"
              disabled={page >= entries.data.meta.totalPages}
              onClick={() => setPage((value) => value + 1)}
            >
              Next
            </Button>
          </div>
        </div>
      )}

      <EntrySheet entryId={openId} onClose={() => setOpenId(null)} />
    </div>
  );
}

function WasteCard({
  entry,
  onOpen,
  onAcknowledge,
  pending,
}: {
  entry: WasteEntry;
  onOpen: () => void;
  onAcknowledge?: () => void;
  pending: boolean;
}): ReactElement {
  return (
    <li className="overflow-hidden rounded-xl border bg-card">
      <button
        type="button"
        onClick={onOpen}
        className="block w-full text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <WastePhoto
          entryId={entry.id}
          alt={`Photo of ${entry.itemName} waste`}
          className="aspect-[4/3] w-full rounded-none"
        />
        <div className="space-y-1 p-3">
          <div className="flex items-start justify-between gap-2">
            <span className="font-medium">
              {entry.itemName} {quantityLabel(entry)}
            </span>
            <span className="font-medium tabular-nums">{rupees(entry.cost)}</span>
          </div>
          <div className="text-xs text-muted-foreground">
            {entry.reason.name} · {entry.loggedBy.name} · {timeLabel(entry.createdAt)}
          </div>
          <WasteStatusBadge status={entry.status} />
        </div>
      </button>
      {onAcknowledge && (
        <div className="px-3 pb-3">
          <Button className="h-11 w-full" disabled={pending} onClick={onAcknowledge}>
            Acknowledge
          </Button>
        </div>
      )}
    </li>
  );
}
