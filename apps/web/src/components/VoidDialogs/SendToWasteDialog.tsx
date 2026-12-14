'use client';

import { formatRupees } from '@rms/shared';
import { cn } from 'cn';
import { Camera, Check, Minus, Plus, X } from 'lucide-react';
import { type ReactElement, useEffect, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import PhotoSourceMenu, { useCanTakePicture } from '@/containers/Waste/PhotoSourceMenu';
import { prepareWastePhoto } from '@/lib/waste-photo';
import { useWasteOrderItem } from '@/services/api/requests/voids';
import { useWasteOptions } from '@/services/api/requests/waste';

import { DestructiveButton, InfoBanner, VoidSurface } from './parts';

type Props = {
  /**
   * ORDER: the captain's order screen; a photo is required and the units come off the bill.
   * STATION: a kitchen or bar display; the photo may follow and the captain decides about the bill.
   */
  source: 'ORDER' | 'STATION';
  orderId: string;
  itemId: string;
  /** The ticket line, from a display. */
  kotItemId?: string;
  itemName: string;
  tableLabel: string;
  /** Units the kitchen has started (the most that can go to waste). */
  max: number;
  /** Price of one unit, for the bill line on the order screen. */
  unitPrice?: string;
  onClose: () => void;
};

/** Send a started dish to waste (REST-151): quantity, waste reason and the proof photo. */
export default function SendToWasteDialog({
  source,
  orderId,
  itemId,
  kotItemId,
  itemName,
  tableLabel,
  max,
  unitPrice,
  onClose,
}: Props): ReactElement {
  const options = useWasteOptions();
  const send = useWasteOrderItem();
  const canTakePicture = useCanTakePicture();
  const station = source === 'STATION';
  const [quantity, setQuantity] = useState(Math.min(1, max));
  const [reasonId, setReasonId] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [photo, setPhoto] = useState<{ blob: Blob; url: string } | null>(null);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);
  useEffect(() => () => (photo ? URL.revokeObjectURL(photo.url) : undefined), [photo]);

  const reasons = (options.data?.reasons ?? []).filter((reason) => reason.isActive);
  const missing = !reasonId
    ? 'Pick what happened'
    : !station && !photo
      ? 'Take a photo of the waste'
      : null;
  const busy = send.isPending || photoBusy;

  async function picked(file: File): Promise<void> {
    setPhotoBusy(true);
    setPhotoError(null);
    try {
      setPhoto(await prepareWastePhoto(file));
    } catch (error) {
      setPhotoError(error instanceof Error ? error.message : 'Could not read the photo.');
    } finally {
      setPhotoBusy(false);
    }
  }

  async function submit(): Promise<void> {
    setTouched(true);
    if (missing || !reasonId) return;
    try {
      await send.mutateAsync({
        orderId,
        itemId,
        source,
        ...(kotItemId && { kotItemId }),
        quantity,
        wasteReasonId: reasonId,
        ...(note.trim() && { note: note.trim() }),
        photo: photo?.blob ?? null,
      });
      onClose();
    } catch {
      // The request hook reports the error and refreshes the order.
    }
  }

  const name = `${quantity} × ${itemName}`;
  return (
    <VoidSurface
      title={`Send to waste · Table ${tableLabel}`}
      subtitle={itemName}
      busy={busy}
      onClose={onClose}
      footer={
        <>
          <Button
            type="button"
            variant="outline"
            className="h-12 px-4 text-[15px]"
            disabled={busy}
            onClick={onClose}
          >
            Cancel
          </Button>
          <DestructiveButton disabled={busy || options.isPending} onClick={() => void submit()}>
            {send.isPending ? 'Sending…' : `Waste ${name}`}
          </DestructiveButton>
        </>
      }
    >
      <InfoBanner tone="warning">
        {station
          ? 'It comes off this ticket and the captain is told, to remake it or take it off the bill.'
          : unitPrice
            ? `It comes off the bill (${formatRupees(Number(unitPrice) * quantity)} plus tax) and is logged as waste under your name.`
            : 'It comes off the bill and is logged as waste under your name.'}
      </InfoBanner>

      {max > 1 && (
        <div className="flex flex-col gap-2">
          <p className="text-sm font-semibold" id="waste-quantity">
            How many
          </p>
          <div className="flex items-center gap-3" role="group" aria-labelledby="waste-quantity">
            <Button
              type="button"
              variant="outline"
              size="icon"
              className="size-11"
              aria-label="One fewer"
              disabled={quantity <= 1 || busy}
              onClick={() => setQuantity((value) => Math.max(1, value - 1))}
            >
              <Minus className="size-4" aria-hidden />
            </Button>
            <output className="w-10 text-center text-xl font-bold tabular-nums" aria-live="polite">
              {quantity}
            </output>
            <Button
              type="button"
              variant="outline"
              size="icon"
              className="size-11"
              aria-label="One more"
              disabled={quantity >= max || busy}
              onClick={() => setQuantity((value) => Math.min(max, value + 1))}
            >
              <Plus className="size-4" aria-hidden />
            </Button>
            <span className="text-sm text-muted-foreground">
              {quantity} of {max} started
            </span>
          </div>
        </div>
      )}

      <fieldset className="flex flex-col gap-2" disabled={busy}>
        <legend className="mb-2 text-sm font-semibold">
          What happened <span className="text-red-700">*</span>
        </legend>
        <div className="flex flex-wrap gap-2">
          {reasons.map((reason) => {
            const pressed = reason.id === reasonId;
            return (
              <button
                key={reason.id}
                type="button"
                aria-pressed={pressed}
                onClick={() => setReasonId(reason.id)}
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
          onChange={(event) => setNote(event.target.value)}
        />
      </fieldset>

      <div className="flex flex-col gap-2">
        <p className="text-sm font-semibold">
          Photo {!station && <span className="text-red-700">*</span>}
        </p>
        {photo ? (
          <div className="flex items-center gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element -- local object URL */}
            <img src={photo.url} alt="Waste photo" className="size-16 rounded-md object-cover" />
            <Button
              type="button"
              variant="outline"
              className="h-11"
              disabled={busy}
              onClick={() => setPhoto(null)}
            >
              <X aria-hidden /> Remove
            </Button>
          </div>
        ) : (
          <PhotoSourceMenu
            align="start"
            onFile={(file) => void picked(file)}
            trigger={
              <Button type="button" variant="outline" className="h-11 w-fit" disabled={busy}>
                <Camera aria-hidden />
                {photoBusy
                  ? 'Preparing photo…'
                  : canTakePicture
                    ? 'Take a photo'
                    : 'Upload a photo'}
              </Button>
            }
          />
        )}
        {station && !photo && (
          <p className="text-[13px] text-muted-foreground">
            No camera here? Save it now and add the photo from a phone under Waste → Photo missing
            before the end of the day, or a manager reviews it.
          </p>
        )}
        {photoError && (
          <p role="alert" className="text-sm text-destructive">
            {photoError}
          </p>
        )}
      </div>

      {touched && missing && (
        <p role="alert" className="text-sm text-destructive">
          {missing}
        </p>
      )}
    </VoidSurface>
  );
}
