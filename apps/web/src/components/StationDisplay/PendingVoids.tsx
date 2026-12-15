'use client';

import type { ItemVoid, KotDestination } from '@rms/api-contract';
import { CircleAlert } from 'lucide-react';
import { type ReactElement, useState } from 'react';

import VoidOutcomeDialog from '@/components/VoidDialogs/VoidOutcomeDialog';
import { usePendingVoids } from '@/services/api/requests/voids';

/**
 * REST-151: dishes voided after this station started them that nobody has answered for yet,
 * including ones the captain or manager left for later. Each opens the same "What's happening to
 * the dish?" step as the void dialog; from a display the waste photo can follow.
 */
export default function PendingVoids({
  destination,
  station,
}: {
  destination: KotDestination;
  /** The display account can skip the waste photo (kot:update-status). */
  station: boolean;
}): ReactElement | null {
  const pending = usePendingVoids(destination);
  const [open, setOpen] = useState<ItemVoid | null>(null);
  const entries = pending.data ?? [];
  if (!entries.length && !open) return null;

  return (
    <section
      aria-label="Voided dishes waiting for an answer"
      className="mx-6 mt-5 flex flex-col gap-3 rounded-[14px] border border-[var(--warn-border)] bg-[var(--warn-bg)] px-5 py-4 text-[var(--warn-fg)]"
    >
      <p className="m-0 flex items-center gap-2.5 text-[17px] font-semibold">
        <CircleAlert className="size-[22px]" aria-hidden />
        {entries.length === 1
          ? 'A voided dish needs an answer: what happened to it?'
          : `${entries.length} voided dishes need an answer: what happened to them?`}
      </p>
      <ul className="m-0 flex list-none flex-wrap gap-2.5 p-0">
        {entries.map((entry) => (
          <li key={entry.id}>
            <button
              type="button"
              onClick={() => setOpen(entry)}
              className="flex min-h-12 items-center gap-2 rounded-xl border border-current bg-transparent px-4 text-left text-base font-semibold text-inherit"
            >
              <span>
                {entry.quantity} × {entry.itemName}
              </span>
              <span className="text-sm font-normal opacity-80">
                Table {entry.tableNumber}
                {entry.kotNumber ? ` · ${entry.kotNumber}` : ''}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {open && (
        <VoidOutcomeDialog
          key={open.id}
          voids={[open]}
          source={station ? 'STATION' : 'ORDER'}
          laterLabel="Not now"
          laterHint="It stays on this display until someone answers."
          onClose={() => setOpen(null)}
        />
      )}
    </section>
  );
}
