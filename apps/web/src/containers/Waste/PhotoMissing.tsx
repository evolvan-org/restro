'use client';

import type { WasteEntry } from '@rms/api-contract';
import { Camera } from 'lucide-react';
import { type ReactElement, useState } from 'react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { prepareWastePhoto } from '@/lib/waste-photo';
import { useAddWastePhoto, useWasteEntries } from '@/services/api/requests/waste';

import PhotoSourceMenu, { useCanTakePicture } from './PhotoSourceMenu';
import { quantityLabel } from './waste-ui';

/** "Add photo" for an entry logged from a display without a camera (REST-151). */
export function AddWastePhotoButton({
  entryId,
  className,
}: {
  entryId: string;
  className?: string;
}): ReactElement {
  const addPhoto = useAddWastePhoto();
  const canTakePicture = useCanTakePicture();
  const [preparing, setPreparing] = useState(false);
  const busy = preparing || addPhoto.isPending;

  async function picked(file: File): Promise<void> {
    setPreparing(true);
    try {
      const photo = await prepareWastePhoto(file);
      URL.revokeObjectURL(photo.url);
      await addPhoto.mutateAsync({ id: entryId, photo: photo.blob });
    } catch (error) {
      // Upload errors are shown by the request hook; this covers a photo that can't be read.
      if (!addPhoto.isError) {
        toast.error(error instanceof Error ? error.message : 'Could not read the photo.');
      }
    } finally {
      setPreparing(false);
    }
  }

  return (
    <PhotoSourceMenu
      onFile={(file) => void picked(file)}
      trigger={
        <Button type="button" size="sm" className={className} disabled={busy}>
          <Camera aria-hidden />
          {busy ? 'Adding…' : canTakePicture ? 'Take photo' : 'Add photo'}
        </Button>
      }
    />
  );
}

/**
 * Waste logged from a kitchen or bar display without a camera, still waiting for its photo. Open to
 * everyone who logs waste, so a cook can add it from their phone; at the end of the day, entries
 * still without one go to a manager for review.
 */
export function PhotoMissingList(): ReactElement | null {
  const entries = useWasteEntries({ photoMissing: true, page: 1, pageSize: 20 });
  const rows = entries.data?.data ?? [];
  if (!rows.length) return null;
  return (
    <section
      aria-labelledby="photo-missing"
      className="space-y-2 rounded-xl border border-amber-300 bg-amber-50 p-4 dark:border-amber-800 dark:bg-amber-950/40"
    >
      <div>
        <h2 id="photo-missing" className="text-sm font-semibold">
          Photo missing · {rows.length}
        </h2>
        <p className="text-xs text-muted-foreground">
          Logged on a display without a camera. Add the photo before the end of the day, or a
          manager reviews it.
        </p>
      </div>
      <ul className="divide-y divide-amber-200 dark:divide-amber-900">
        {rows.map((entry: WasteEntry) => (
          <li key={entry.id} className="flex items-center gap-3 py-2.5">
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-medium">{entry.itemName}</div>
              <div className="truncate text-xs text-muted-foreground">
                {quantityLabel(entry)} · {entry.reason.name} · {entry.loggedBy.name}
              </div>
            </div>
            <AddWastePhotoButton entryId={entry.id} className="h-10 shrink-0" />
          </li>
        ))}
      </ul>
    </section>
  );
}
