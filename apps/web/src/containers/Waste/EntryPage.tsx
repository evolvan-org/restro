'use client';

import { Permission } from '@rms/permissions';
import { useRouter } from 'next/navigation';
import type { ReactElement } from 'react';

import { PageHeader } from '@/components/PageHeader';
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
      <PageHeader
        title="Review"
        back={{ label: 'Back', onClick: () => router.push(back) }}
        meta={entry.data?.station && `Waste · ${entry.data.station === 'BAR' ? 'Bar' : 'Kitchen'}`}
      />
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
