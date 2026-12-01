'use client';

import { cn } from 'cn';
import type { ReactElement } from 'react';

import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import useMediaQuery from '@/hooks/useMediaQuery';
import { useWasteEntry } from '@/services/api/requests/waste';

import EntryDetail from './EntryDetail';

/**
 * One waste entry opened from a list: a side pane on tablet and PC, a bottom sheet on phones.
 * The same detail (photo, deductions, Acknowledge / Dispute) everywhere it opens.
 */
export default function EntrySheet({
  entryId,
  onClose,
}: {
  entryId: string | null;
  onClose: () => void;
}): ReactElement {
  const wide = useMediaQuery('(min-width: 768px)');
  const entry = useWasteEntry(entryId);
  return (
    <Sheet open={entryId !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent
        side={wide ? 'right' : 'bottom'}
        className={cn(
          'overflow-y-auto',
          wide ? 'w-full sm:max-w-md' : 'max-h-[90dvh] rounded-t-2xl',
        )}
      >
        {!wide && (
          <div
            className="mx-auto mt-2 h-1.5 w-10 shrink-0 rounded-full bg-neutral-300"
            aria-hidden
          />
        )}
        <SheetHeader className={cn(!wide && 'pt-0')}>
          <SheetTitle>Waste entry</SheetTitle>
          <SheetDescription className="sr-only">
            Photo, stock deducted and review of this waste entry
          </SheetDescription>
        </SheetHeader>
        <div className="px-4 pb-6">
          {entry.data ? (
            <EntryDetail entry={entry.data} />
          ) : entry.isError ? (
            <p className="text-sm text-destructive">This waste entry could not be found.</p>
          ) : (
            <p className="text-sm text-muted-foreground">Loading…</p>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
