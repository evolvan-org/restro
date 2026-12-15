'use client';

import { cn } from 'cn';
import type { ReactElement } from 'react';

import { Input } from '@/components/ui/input';
import { useServeTargets } from '@/services/api/requests/voids';

/** "Not on the list": served without a matching order, kept as a note only. */
export const NOT_LISTED = 'NOT_LISTED';

const STAGE: Record<string, string> = {
  PENDING: 'Waiting',
  PREPARING: 'Preparing',
  READY: 'Ready',
};

/**
 * Which other table's ticket line the voided dish went to (REST-151). Linking it puts this dish's
 * stock back, since that ticket deducts the dish itself, and tells the kitchen not to cook it again.
 */
export default function ServeTargetPicker({
  voidId,
  value,
  onChange,
  note,
  onNote,
  disabled,
}: {
  voidId: string;
  value: string | null;
  onChange: (value: string) => void;
  note: string;
  onNote: (note: string) => void;
  disabled: boolean;
}): ReactElement {
  const targets = useServeTargets(voidId, true);
  const options = targets.data ?? [];
  return (
    <fieldset className="flex flex-col gap-2" disabled={disabled}>
      <legend className="mb-1 text-sm font-semibold">Which table got it?</legend>
      {targets.isPending && <p className="text-sm text-muted-foreground">Loading tickets…</p>}
      {targets.isSuccess && options.length === 0 && (
        <p className="text-sm text-muted-foreground">
          No other open table has this dish waiting on a ticket.
        </p>
      )}
      {options.map((target) => (
        <Choice
          key={target.kotItemId}
          selected={value === target.kotItemId}
          onSelect={() => onChange(target.kotItemId)}
        >
          <span className="font-medium">Table {target.tableNumber}</span>
          <span className="text-muted-foreground">
            {' '}
            · {target.kotNumber} · {STAGE[target.status] ?? target.status}
            {target.free > 1 ? ` · ${target.free} still to cook` : ''}
          </span>
        </Choice>
      ))}
      <Choice selected={value === NOT_LISTED} onSelect={() => onChange(NOT_LISTED)}>
        <span className="font-medium">Not on the list</span>
        <span className="text-muted-foreground"> · stock stays deducted</span>
      </Choice>
      {value === NOT_LISTED && (
        <Input
          aria-label="Which table"
          className="h-11 text-[15px]"
          maxLength={255}
          placeholder="Which table, e.g. T9 (optional)"
          value={note}
          onChange={(event) => onNote(event.target.value)}
        />
      )}
    </fieldset>
  );
}

function Choice({
  selected,
  onSelect,
  children,
}: {
  selected: boolean;
  onSelect: () => void;
  children: React.ReactNode;
}): ReactElement {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      onClick={onSelect}
      className={cn(
        'flex min-h-11 items-center rounded-md border px-3 py-2 text-left text-[15px]',
        selected
          ? 'border-neutral-900 bg-neutral-100 dark:border-neutral-100 dark:bg-neutral-800'
          : 'border-border hover:bg-muted',
      )}
    >
      <span>{children}</span>
    </button>
  );
}
