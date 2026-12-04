'use client';

import { stockCountLabel, type StockCountSummary } from '@rms/api-contract';
import { Permission } from '@rms/permissions';
import { ArrowLeft, ClipboardCheck, EyeOff } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type ReactElement, useId, useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button, buttonVariants } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import usePermissionGuard from '@/hooks/auth/usePermissionGuard';
import usePermissions from '@/hooks/auth/usePermissions';
import { useStartStockCount, useStockCounts } from '@/services/api/requests/stockCounts';

import { StatusBadge, when } from './count-ui';

/** Inventory → Stock count: start a count (one open at a time) and see past counts. */
export default function StockCounts(): ReactElement | null {
  const allowed = usePermissionGuard([Permission.STOCK_COUNT_WRITE]);
  const [page, setPage] = useState(1);
  const counts = useStockCounts(page, allowed);

  if (!allowed) return null;
  const rows = counts.data?.data ?? [];
  const open = rows.find((count) => count.status === 'DRAFT');
  const meta = counts.data?.meta;

  return (
    <div className="mx-auto w-full max-w-4xl space-y-5 px-4 py-6 sm:px-6">
      <div className="space-y-1">
        <Link
          href="/inventory"
          className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="size-4" aria-hidden />
          Inventory
        </Link>
        <h1 className="font-heading text-2xl font-semibold tracking-tight">Stock count</h1>
        <p className="text-sm text-muted-foreground">
          Count what is on the shelves, submit, then apply the counts to stock.
        </p>
      </div>

      {/* Newest first, so the one open count is always on page 1. */}
      {counts.isSuccess && page === 1 && (open ? <OpenCount count={open} /> : <StartCount />)}

      <section aria-labelledby="past-counts" className="rounded-xl border bg-card">
        <h2 id="past-counts" className="border-b px-4 py-3 text-sm font-semibold">
          Counts
        </h2>
        {counts.isPending && <p className="px-4 py-6 text-sm text-muted-foreground">Loading…</p>}
        {counts.isError && (
          <p className="px-4 py-6 text-sm text-destructive">Could not load the counts.</p>
        )}
        {counts.isSuccess && rows.length === 0 && (
          <p className="px-4 py-6 text-sm text-muted-foreground">No counts yet.</p>
        )}
        <ul className="divide-y">
          {rows.map((count) => (
            <li key={count.id}>
              <Link
                href={`/inventory/stock-count/${count.id}`}
                className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 hover:bg-muted/50"
              >
                <span className="font-medium tabular-nums">{stockCountLabel(count.number)}</span>
                <StatusBadge count={count} />
                {count.spot && <Badge variant="outline">Spot</Badge>}
                <span className="text-sm text-muted-foreground">
                  {count.countedItems} counted · started by {count.startedBy.name},{' '}
                  {when(count.startedAt)}
                </span>
              </Link>
            </li>
          ))}
        </ul>
        {meta && meta.totalPages > 1 && (
          <div className="flex items-center justify-between border-t px-4 py-2 text-sm">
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
      </section>
    </div>
  );
}

function OpenCount({ count }: { count: StockCountSummary }): ReactElement {
  return (
    <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary/40 bg-primary/5 p-4">
      <div>
        <p className="font-medium">{stockCountLabel(count.number)} is open</p>
        <p className="text-sm text-muted-foreground">
          {count.countedItems} counted so far · started by {count.startedBy.name}
        </p>
      </div>
      <Link href={`/inventory/stock-count/${count.id}`} className={buttonVariants({ size: 'lg' })}>
        <ClipboardCheck aria-hidden />
        Continue counting
      </Link>
    </section>
  );
}

function StartCount(): ReactElement {
  const router = useRouter();
  const { can } = usePermissions();
  const start = useStartStockCount();
  const canOpen = can(Permission.LOSS_READ);
  const [blind, setBlind] = useState(true);
  const [note, setNote] = useState('');
  const noteId = useId();

  return (
    <form
      className="space-y-4 rounded-xl border bg-card p-4"
      onSubmit={(event) => {
        event.preventDefault();
        start.mutate(
          { ...(canOpen && { blind }), ...(note.trim() && { note: note.trim() }) },
          { onSuccess: (sheet) => router.push(`/inventory/stock-count/${sheet.id}`) },
        );
      }}
    >
      <div>
        <h2 className="font-medium">Start a count</h2>
        <p className="text-sm text-muted-foreground">
          Every active ingredient with opening stock goes on the sheet, grouped by storage area.
        </p>
      </div>
      <div className="space-y-1.5">
        <label htmlFor={noteId} className="text-sm font-medium">
          Note (optional)
        </label>
        <Input
          id={noteId}
          value={note}
          maxLength={500}
          placeholder="Month-end count"
          onChange={(event) => setNote(event.target.value)}
        />
      </div>
      {canOpen && (
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="mt-0.5"
            checked={blind}
            onChange={(event) => setBlind(event.target.checked)}
          />
          <span>
            <span className="inline-flex items-center gap-1 font-medium">
              <EyeOff className="size-3.5" aria-hidden />
              Blind count
            </span>
            <span className="block text-muted-foreground">
              Counters don&apos;t see the expected quantity, so they count what is really there.
            </span>
          </span>
        </label>
      )}
      <Button type="submit" size="lg" disabled={start.isPending}>
        <ClipboardCheck aria-hidden />
        {start.isPending ? 'Starting…' : 'Start count'}
      </Button>
    </form>
  );
}
