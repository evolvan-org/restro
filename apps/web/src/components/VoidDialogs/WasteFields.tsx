'use client';

import { cn } from 'cn';
import { Camera, Check, X } from 'lucide-react';
import { type ReactElement, useEffect, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import PhotoSourceMenu, { useCanTakePicture } from '@/containers/Waste/PhotoSourceMenu';
import { prepareWastePhoto } from '@/lib/waste-photo';
import { useWasteOptions } from '@/services/api/requests/waste';

export type WastePhoto = { blob: Blob; url: string };

/** The proof photo: picked, shrunk for upload, and its preview URL released when replaced. */
export function useWastePhoto(): {
  photo: WastePhoto | null;
  busy: boolean;
  error: string | null;
  pick: (file: File) => Promise<void>;
  clear: () => void;
} {
  const [photo, setPhoto] = useState<WastePhoto | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => () => (photo ? URL.revokeObjectURL(photo.url) : undefined), [photo]);
  return {
    photo,
    busy,
    error,
    pick: async (file) => {
      setBusy(true);
      setError(null);
      try {
        setPhoto(await prepareWastePhoto(file));
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : 'Could not read the photo.');
      } finally {
        setBusy(false);
      }
    },
    clear: () => setPhoto(null),
  };
}

/** Waste reasons as chips, plus an optional details field. */
export function WasteReasonField({
  reasonId,
  onReason,
  note,
  onNote,
  disabled,
}: {
  reasonId: string | null;
  onReason: (id: string) => void;
  note: string;
  onNote: (note: string) => void;
  disabled: boolean;
}): ReactElement {
  const options = useWasteOptions();
  const reasons = (options.data?.reasons ?? []).filter((reason) => reason.isActive);
  return (
    <fieldset className="flex flex-col gap-2" disabled={disabled}>
      <legend className="mb-2 text-sm font-semibold">
        What happened <span className="text-red-700">*</span>
      </legend>
      {options.isPending && <p className="text-sm text-muted-foreground">Loading reasons…</p>}
      <div className="flex flex-wrap gap-2">
        {reasons.map((reason) => {
          const pressed = reason.id === reasonId;
          return (
            <button
              key={reason.id}
              type="button"
              aria-pressed={pressed}
              onClick={() => onReason(reason.id)}
              className={cn(
                'inline-flex h-11 items-center gap-1.5 rounded-full border px-4 text-[15px] font-medium whitespace-nowrap',
                pressed
                  ? 'border-neutral-900 bg-neutral-900 text-neutral-50 dark:border-neutral-100 dark:bg-neutral-100 dark:text-neutral-900'
                  : 'border-neutral-300 bg-background hover:bg-muted dark:border-neutral-700',
              )}
            >
              {pressed && <Check className="size-3.5" strokeWidth={2.5} aria-hidden />}
              {reason.name}
            </button>
          );
        })}
      </div>
      <Input
        aria-label="Details"
        className="h-11 text-[15px]"
        maxLength={500}
        placeholder="Add details (optional)"
        value={note}
        onChange={(event) => onNote(event.target.value)}
      />
    </fieldset>
  );
}

/** Take or upload the proof photo. `optional`: a display without a camera adds it later. */
export function WastePhotoField({
  state,
  optional,
  disabled,
}: {
  state: ReturnType<typeof useWastePhoto>;
  optional: boolean;
  disabled: boolean;
}): ReactElement {
  const canTakePicture = useCanTakePicture();
  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm font-semibold">
        Photo {!optional && <span className="text-red-700">*</span>}
      </p>
      {state.photo ? (
        <div className="flex items-center gap-3">
          {/* eslint-disable-next-line @next/next/no-img-element -- local object URL */}
          <img
            src={state.photo.url}
            alt="Waste photo"
            className="size-16 rounded-md object-cover"
          />
          <Button
            type="button"
            variant="outline"
            className="h-11"
            disabled={disabled}
            onClick={state.clear}
          >
            <X aria-hidden /> Remove
          </Button>
        </div>
      ) : (
        <PhotoSourceMenu
          align="start"
          onFile={(file) => void state.pick(file)}
          trigger={
            <Button type="button" variant="outline" className="h-11 w-fit" disabled={disabled}>
              <Camera aria-hidden />
              {state.busy ? 'Preparing photo…' : canTakePicture ? 'Take a photo' : 'Upload a photo'}
            </Button>
          }
        />
      )}
      {optional && !state.photo && (
        <p className="text-[13px] text-muted-foreground">
          No camera here? Save it now and add the photo from a phone under Waste → Photo missing
          before the end of the day, or a manager reviews it.
        </p>
      )}
      {state.error && (
        <p role="alert" className="text-sm text-destructive">
          {state.error}
        </p>
      )}
    </div>
  );
}
