'use client';

import { allowedVoidActions, type ItemVoid, type ResolveVoidAction } from '@rms/api-contract';
import { cn } from 'cn';
import { Flame, RotateCcw, ShoppingBag, Utensils } from 'lucide-react';
import { type ReactElement, type ReactNode, useEffect, useState } from 'react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { getApiErrorMessage } from '@/lib/api-error';
import { useResolveVoid, useWasteVoid } from '@/services/api/requests/voids';

import { InfoBanner, VoidSurface } from './parts';
import ServeTargetPicker, { NOT_LISTED } from './ServeTargetPicker';
import { useWastePhoto, WastePhotoField, WasteReasonField } from './WasteFields';

type Choice = ResolveVoidAction | 'WASTE';

const DONE: Record<Choice, string> = {
  SERVED_ELSEWHERE: 'Marked as served to another table',
  GIVEN_TO_GUEST: 'Marked as given to the guest',
  RETURN_TO_STOCK: 'Stock put back',
  WASTE: 'Logged as waste',
};

/**
 * "What's happening to the dish?" for dishes voided after cooking started (REST-151): asked in the
 * void dialog straight after the void, and on the kitchen / bar display for any left for later.
 * ORDER needs a photo to log waste; STATION (a display) may add it later.
 */
export default function VoidOutcomeDialog({
  voids,
  source,
  laterLabel,
  laterHint,
  onClose,
}: {
  voids: ItemVoid[];
  source: 'ORDER' | 'STATION';
  laterLabel: string;
  laterHint: string;
  onClose: () => void;
}): ReactElement | null {
  const [done, setDone] = useState<string[]>([]);
  const entry = voids.find((candidate) => !done.includes(candidate.id));
  const resolve = useResolveVoid();
  const wasteVoid = useWasteVoid();
  const photo = useWastePhoto();
  const [choice, setChoice] = useState<Choice | null>(null);
  const [note, setNote] = useState('');
  const [servedTo, setServedTo] = useState<string | null>(null);
  const [wasteReasonId, setWasteReasonId] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const busy = resolve.isPending || wasteVoid.isPending || photo.busy;
  // Every dish answered: nothing left to ask.
  useEffect(() => {
    if (!entry) onClose();
  }, [entry, onClose]);

  if (!entry) return null;
  const allowed = allowedVoidActions(entry);
  const cooked = entry.kotStatusAtVoid === 'READY' || entry.kotStatusAtVoid === 'COMPLETED';

  function pick(next: Choice): void {
    setChoice(next);
    setNote('');
    setServedTo(null);
    setProblem(null);
  }

  async function confirm(): Promise<void> {
    if (!entry || !choice) return;
    setProblem(null);
    try {
      if (choice === 'WASTE') {
        if (!wasteReasonId) return setProblem('Pick what happened');
        if (source === 'ORDER' && !photo.photo) return setProblem('Take a photo of the waste');
        await wasteVoid.mutateAsync({
          id: entry.id,
          source,
          wasteReasonId,
          ...(note.trim() && { note: note.trim() }),
          photo: photo.photo?.blob ?? null,
        });
      } else {
        if (choice === 'SERVED_ELSEWHERE' && !servedTo)
          return setProblem('Pick which table got it');
        const linked = choice === 'SERVED_ELSEWHERE' && servedTo !== NOT_LISTED ? servedTo : null;
        await resolve.mutateAsync({
          id: entry.id,
          action: choice,
          ...(note.trim() && { note: note.trim() }),
          ...(linked && { servedToKotItemId: linked }),
        });
      }
      toast.success(DONE[choice]);
      setDone((ids) => [...ids, entry.id]);
      setChoice(null);
      setNote('');
      setServedTo(null);
      setWasteReasonId(null);
      photo.clear();
    } catch (error) {
      // 409: a teammate answered first; the pending list refreshes on its own.
      setProblem(getApiErrorMessage(error, 'Could not save. Try again.'));
    }
  }

  return (
    <VoidSurface
      title="What's happening to the dish?"
      subtitle={`${entry.quantity} × ${entry.itemName} · Table ${entry.tableNumber}${entry.kotNumber ? ` · ${entry.kotNumber}` : ''}`}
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
            {laterLabel}
          </Button>
          <Button
            type="button"
            className="h-12 px-5 text-[15px]"
            disabled={busy || !choice}
            onClick={() => void confirm()}
          >
            {busy ? 'Saving…' : 'Confirm'}
          </Button>
        </>
      }
    >
      <InfoBanner>
        {cooked ? 'It was already cooked' : 'The kitchen had started it'}
        {entry.chargedToGuest ? ' · the guest still pays for it' : ''}. {laterHint}
      </InfoBanner>

      <div role="radiogroup" aria-label="What happened to the dish" className="flex flex-col gap-2">
        {allowed.includes('SERVED_ELSEWHERE') && (
          <OutcomeOption
            icon={<Utensils className="size-5" aria-hidden />}
            title="Served to another table"
            body="Pick the table's ticket so the dish is counted once"
            selected={choice === 'SERVED_ELSEWHERE'}
            onSelect={() => pick('SERVED_ELSEWHERE')}
          >
            <ServeTargetPicker
              voidId={entry.id}
              value={servedTo}
              onChange={setServedTo}
              note={note}
              onNote={setNote}
              disabled={busy}
            />
          </OutcomeOption>
        )}
        {allowed.includes('GIVEN_TO_GUEST') && (
          <OutcomeOption
            icon={<ShoppingBag className="size-5" aria-hidden />}
            title="Given to the guest"
            body="They paid and took it, e.g. packed to go"
            selected={choice === 'GIVEN_TO_GUEST'}
            onSelect={() => pick('GIVEN_TO_GUEST')}
          />
        )}
        {allowed.includes('RETURN_TO_STOCK') && (
          <OutcomeOption
            icon={<RotateCcw className="size-5" aria-hidden />}
            title={cooked ? 'Unopened, put stock back' : 'Not cooked yet, put stock back'}
            body={
              cooked ? 'The sealed bottle or can goes back' : 'The ingredients go back to stock'
            }
            selected={choice === 'RETURN_TO_STOCK'}
            onSelect={() => pick('RETURN_TO_STOCK')}
          />
        )}
        <OutcomeOption
          icon={<Flame className="size-5" aria-hidden />}
          title="Waste it"
          body={source === 'ORDER' ? 'Logged as waste with a photo' : 'Logged as waste'}
          selected={choice === 'WASTE'}
          onSelect={() => pick('WASTE')}
        >
          <WasteReasonField
            reasonId={wasteReasonId}
            onReason={setWasteReasonId}
            note={note}
            onNote={setNote}
            disabled={busy}
          />
          <WastePhotoField state={photo} optional={source === 'STATION'} disabled={busy} />
        </OutcomeOption>
      </div>

      {problem && (
        <p role="alert" className="text-sm text-destructive">
          {problem}
        </p>
      )}
    </VoidSurface>
  );
}

function OutcomeOption({
  icon,
  title,
  body,
  selected,
  onSelect,
  children,
}: {
  icon: ReactNode;
  title: string;
  body: string;
  selected: boolean;
  onSelect: () => void;
  children?: ReactNode;
}): ReactElement {
  return (
    <div
      className={cn(
        'flex flex-col gap-3 rounded-[10px] border px-3.5 py-3',
        selected
          ? 'border-neutral-900 bg-neutral-50 ring-1 ring-neutral-900 dark:border-neutral-100 dark:bg-neutral-900 dark:ring-neutral-100'
          : 'border-neutral-300 dark:border-neutral-700',
      )}
    >
      <button
        type="button"
        role="radio"
        aria-checked={selected}
        onClick={onSelect}
        className="flex min-h-11 w-full items-center gap-3 text-left"
      >
        <span
          className={cn(
            'grid size-10 shrink-0 place-items-center rounded-lg',
            selected
              ? 'bg-neutral-900 text-neutral-50 dark:bg-neutral-100 dark:text-neutral-900'
              : 'bg-muted',
          )}
        >
          {icon}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-semibold">{title}</span>
          <span className="block text-[13px] text-muted-foreground">{body}</span>
        </span>
      </button>
      {selected && children && <div className="flex flex-col gap-3">{children}</div>}
    </div>
  );
}
