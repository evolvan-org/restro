'use client';

import { formatRupees } from '@rms/shared';
import { Minus, Plus } from 'lucide-react';
import { type ReactElement, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Switch } from '@/containers/Waste/WasteSettings';
import { useWasteOrderItem } from '@/services/api/requests/voids';
import { useWasteOptions } from '@/services/api/requests/waste';

import { DestructiveButton, InfoBanner, VoidSurface } from './parts';
import { useWastePhoto, WastePhotoField, WasteReasonField } from './WasteFields';

type Props = {
  /**
   * ORDER: the captain's order screen; a photo is required and the units come off the bill unless
   * the guest still pays. STATION: a kitchen or bar display; the photo may follow and the captain
   * decides about the bill.
   */
  source: 'ORDER' | 'STATION';
  orderId: string;
  itemId: string;
  /** The ticket line, from a display. */
  kotItemId?: string;
  itemName: string;
  tableLabel: string;
  /** The most that can go to waste: started units, or from a display those still at the station. */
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
  const photo = useWastePhoto();
  const station = source === 'STATION';
  const [quantity, setQuantity] = useState(Math.min(1, max));
  const [reasonId, setReasonId] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [chargeGuest, setChargeGuest] = useState(false);
  const [touched, setTouched] = useState(false);

  const missing = !reasonId
    ? 'Pick what happened'
    : !station && !photo.photo
      ? 'Take a photo of the waste'
      : null;
  const busy = send.isPending || photo.busy;
  const amount = unitPrice ? formatRupees(Number(unitPrice) * quantity) : null;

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
        ...(!station && { chargeGuest }),
        photo: photo.photo?.blob ?? null,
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
          : chargeGuest
            ? `It stays on the bill${amount ? ` (${amount} plus tax)` : ''} and is logged as waste under your name.`
            : `It comes off the bill${amount ? ` (${amount} plus tax)` : ''} and is logged as waste under your name.`}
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
              {quantity} of {max} {station ? 'at the station' : 'started'}
            </span>
          </div>
        </div>
      )}

      <WasteReasonField
        reasonId={reasonId}
        onReason={setReasonId}
        note={note}
        onNote={setNote}
        disabled={busy}
      />

      {!station && (
        <div className="flex items-start justify-between gap-4 rounded-[10px] border p-3.5">
          <div className="min-w-0">
            <p className="text-sm font-semibold">Guest still pays</p>
            <p className="text-[13px] text-muted-foreground">
              {chargeGuest
                ? 'The dish stays on the bill at full price, e.g. the guest changed their mind'
                : 'The dish comes off the bill'}
            </p>
          </div>
          <Switch
            checked={chargeGuest}
            label="Guest still pays"
            disabled={busy}
            onChange={setChargeGuest}
          />
        </div>
      )}

      <WastePhotoField state={photo} optional={station} disabled={busy} />

      {touched && missing && (
        <p role="alert" className="text-sm text-destructive">
          {missing}
        </p>
      )}
    </VoidSurface>
  );
}
