'use client';

import { Permission } from '@rms/permissions';
import { ChevronLeft } from 'lucide-react';
import { useRouter } from 'next/navigation';
import type { ReactElement } from 'react';

import { Button } from '@/components/ui/button';
import usePermissionGuard from '@/hooks/auth/usePermissionGuard';
import usePermissions from '@/hooks/auth/usePermissions';
import { useWasteEntry } from '@/services/api/requests/waste';

import EntryDetail from './EntryDetail';

/** Phone review screen (opened from the push) and a staff member's own entry. */
export default function EntryPage({ id }: { id: string }): ReactElement | null {
  const allowed = usePermissionGuard([
    Permission.WASTE_LOG,
    Permission.WASTE_READ,
    Permission.WASTE_REVIEW,
  ]);
  const router = useRouter();
  const { can } = usePermissions();
  const entry = useWasteEntry(allowed ? id : null);
  if (!allowed) return null;
  const back = can(Permission.WASTE_REVIEW) ? '/waste/review' : '/waste';
  return (
    <div className="mx-auto w-full max-w-md">
      <div className="flex h-14 items-center gap-1 border-b px-1.5">
        <Button variant="ghost" size="icon-lg" aria-label="Back" onClick={() => router.push(back)}>
          <ChevronLeft className="size-5" aria-hidden />
        </Button>
        <div>
          <h1 className="text-base font-semibold">Review</h1>
          {entry.data?.station && (
            <p className="text-xs text-muted-foreground">
              Waste · {entry.data.station === 'BAR' ? 'Bar' : 'Kitchen'}
            </p>
          )}
        </div>
      </div>
      <div className="p-4">
        {entry.isLoading && <p className="text-sm text-muted-foreground">Loading…</p>}
        {entry.isError && (
          <p className="text-sm text-destructive">This waste entry could not be found.</p>
        )}
        {entry.data && <EntryDetail entry={entry.data} />}
      </div>
    </div>
  );
}
