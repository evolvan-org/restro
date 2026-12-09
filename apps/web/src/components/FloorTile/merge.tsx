'use client';

import type { RestaurantTable, TableMergeGroup } from '@rms/api-contract';
import { formatTableLabel } from '@rms/shared';
import { cn } from 'cn';
import { Link2, Lock, Plus, Unlink, Users } from 'lucide-react';
import { type ReactElement, useState } from 'react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { useMergeTables, useUnmergeTables } from '@/services/api/requests/tables';

/** Board context a tile needs for merged groups (REST-117). */
export type TileMerge = {
  /** Board row of the group's primary: a linked tile opens the group's popover with it. */
  primary?: RestaurantTable;
  /** Every table in the same section, for Add table / Merge another table. */
  sectionTables: readonly RestaurantTable[];
};

export function groupLabel(group: TableMergeGroup): string {
  const [primary, ...linked] = group.tables.map((table) => table.tableNumber);
  return formatTableLabel(primary ?? '', linked);
}

export function groupSeats(group: TableMergeGroup): number {
  return group.tables.reduce((sum, table) => sum + table.capacity, 0);
}

/** Small "P" (primary) or link (linked table) marker beside a tile's number. */
export function MergeMarker({ primary }: { primary: boolean }): ReactElement {
  return primary ? (
    <span
      aria-hidden
      className="grid h-3.5 min-w-3.5 place-items-center rounded-[3px] bg-foreground px-0.5 text-[9px] font-bold leading-none text-background"
    >
      P
    </span>
  ) : (
    <span
      aria-hidden
      className="grid size-3.5 place-items-center rounded-[3px] border border-current text-muted-foreground"
    >
      <Link2 className="size-2.5" />
    </span>
  );
}

/** "Merged tables" list in the popover: each table with its Primary / Linked badge and seats. */
export function MergedTablesList({ group }: { group: TableMergeGroup }): ReactElement {
  return (
    <div className="py-3">
      <div className="mb-2 flex items-center justify-between text-[13px] text-muted-foreground">
        <span>Merged tables</span>
        <span className="flex items-center gap-1 font-medium text-foreground">
          <Users className="size-3.5" aria-hidden />
          {groupSeats(group)} seats
        </span>
      </div>
      <ul className="space-y-1.5">
        {group.tables.map((table) => {
          const isPrimary = table.id === group.primaryTableId;
          return (
            <li key={table.id} className="flex items-center gap-2.5">
              <span className="grid size-8 shrink-0 place-items-center rounded-md border bg-muted/50 text-xs font-semibold">
                {table.tableNumber}
              </span>
              <span className="min-w-0">
                <span className="flex items-center gap-1.5 text-sm font-medium">
                  {table.tableNumber}
                  {isPrimary ? (
                    <span className="rounded-full bg-foreground px-1.5 py-px text-[10px] font-semibold text-background">
                      Primary
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-0.5 rounded-full border px-1.5 py-px text-[10px] text-muted-foreground">
                      <Link2 className="size-2.5" aria-hidden />
                      Linked
                    </span>
                  )}
                </span>
                <span className="block text-xs text-muted-foreground">{table.capacity} seats</span>
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function candidateNote(table: RestaurantTable): { selectable: boolean; note: string } {
  if (table.mergeGroup) return { selectable: false, note: 'Merged' };
  return table.currentStatus.code === 'AVAILABLE'
    ? { selectable: true, note: 'Available' }
    : { selectable: false, note: table.currentStatus.name };
}

/**
 * Inline picker for Add table / Merge another table: Available tables in the primary's section
 * only. Merging shares the primary's order and bill with the added tables.
 */
export function MergeInlinePicker({
  primary,
  sectionTables,
  onMerged,
}: {
  primary: RestaurantTable;
  sectionTables: readonly RestaurantTable[];
  onMerged: () => void;
}): ReactElement {
  const [picked, setPicked] = useState<string[]>([]);
  const { mutateAsync: merge, isPending } = useMergeTables();
  const group = primary.mergeGroup;
  const current = group
    ? group.tables
    : [{ id: primary.id, tableNumber: primary.tableNumber, capacity: primary.capacity }];
  const currentIds = new Set(current.map((table) => table.id));
  const candidates = sectionTables
    .filter((table) => !currentIds.has(table.id))
    .sort((a, b) => a.tableNumber.localeCompare(b.tableNumber, undefined, { numeric: true }));
  const pickedTables = candidates.filter((table) => picked.includes(table.id));
  const all = [...current, ...pickedTables];
  const seats = all.reduce((sum, table) => sum + table.capacity, 0);
  const label = formatTableLabel(
    all[0]?.tableNumber ?? '',
    all.slice(1).map((table) => table.tableNumber),
  );

  const submit = async (): Promise<void> => {
    try {
      await merge({ primaryTableId: primary.id, input: { tableIds: picked } });
      toast.success(`Merged ${label}.`);
      onMerged();
    } catch {
      // The mutation hook reports API failures; keep the picker open to retry.
    }
  };

  return (
    <div className="space-y-2 rounded-lg border p-2.5">
      <div className="flex items-center justify-between gap-2 text-[13px]">
        <span className="font-medium">Merge with an available table</span>
        <span className="text-xs text-muted-foreground">{primary.section.name} only</span>
      </div>
      {candidates.length === 0 ? (
        <p className="py-2 text-xs text-muted-foreground">
          No other tables in {primary.section.name}.
        </p>
      ) : (
        <ul className="max-h-52 space-y-0.5 overflow-y-auto">
          {candidates.map((table) => {
            const { selectable, note } = candidateNote(table);
            const checked = picked.includes(table.id);
            return (
              <li key={table.id}>
                <label
                  className={cn(
                    'flex min-h-10 items-center gap-2.5 rounded-md px-2 text-sm',
                    selectable ? 'cursor-pointer hover:bg-muted/60' : 'opacity-50',
                    checked && 'bg-muted/60',
                  )}
                >
                  <Checkbox
                    checked={checked}
                    disabled={!selectable || isPending}
                    onCheckedChange={(next) =>
                      setPicked((ids) =>
                        next ? [...ids, table.id] : ids.filter((id) => id !== table.id),
                      )
                    }
                    aria-label={`Table ${table.tableNumber}, ${table.capacity} seats, ${note}`}
                  />
                  <span className="font-semibold">{table.tableNumber}</span>
                  <span className="text-xs text-muted-foreground">{table.capacity} seats</span>
                  <span
                    className={cn(
                      'ml-auto rounded-full px-1.5 py-px text-[10px] font-medium',
                      selectable
                        ? 'bg-green-100 text-green-700 dark:bg-green-400/20 dark:text-green-300'
                        : 'text-muted-foreground',
                    )}
                  >
                    {note}
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
      )}
      <div className="flex items-center justify-between gap-2 border-t pt-2 text-xs">
        <span className="min-w-0 truncate text-muted-foreground">
          {all.map((table) => `${table.tableNumber} (${table.capacity})`).join(' + ')}
        </span>
        <span className="shrink-0 font-semibold text-green-700 dark:text-green-300">
          = {seats} seats
        </span>
      </div>
      <Button
        className="h-11 w-full gap-1.5 xl:h-9"
        disabled={picked.length === 0 || isPending}
        onClick={() => void submit()}
      >
        <Link2 className="size-4" aria-hidden />
        {isPending ? 'Merging…' : picked.length === 0 ? 'Pick a table to merge' : `Merge ${label}`}
      </Button>
    </div>
  );
}

/**
 * Add table / Unmerge for an active group. Unmerge is locked while the group has an open order;
 * Add table always works.
 */
export function MergeGroupActions({
  primary,
  group,
  sectionTables,
  onDone,
}: {
  primary: RestaurantTable;
  group: TableMergeGroup;
  sectionTables: readonly RestaurantTable[];
  onDone: () => void;
}): ReactElement {
  const [adding, setAdding] = useState(false);
  const { mutateAsync: unmerge, isPending } = useUnmergeTables();
  const locked = primary.openOrderId !== null;
  const [primaryNumber, ...linked] = group.tables.map((table) => table.tableNumber);
  const linkedLabel = formatTableLabel(linked[0] ?? '', linked.slice(1));
  const seated = primary.currentStatus.code === 'OCCUPIED';

  const dissolve = async (): Promise<void> => {
    try {
      await unmerge(primary.id);
      toast.success(`Unmerged ${groupLabel(group)}.`);
      onDone();
    } catch {
      // The mutation hook reports API failures.
    }
  };

  return (
    <div className="space-y-2 py-3">
      <div className="grid grid-cols-2 gap-2">
        <Button
          variant="outline"
          className="h-11 gap-1.5 xl:h-9"
          aria-expanded={adding}
          onClick={() => setAdding((open) => !open)}
        >
          <Plus className="size-4" aria-hidden />
          Add table
        </Button>
        <Button
          variant="outline"
          className="h-11 gap-1.5 xl:h-9"
          disabled={locked || isPending}
          onClick={() => void dissolve()}
        >
          {locked ? (
            <Lock className="size-4" aria-hidden />
          ) : (
            <Unlink className="size-4" aria-hidden />
          )}
          {isPending ? 'Unmerging…' : 'Unmerge'}
        </Button>
      </div>
      {locked ? (
        <p className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
          <Lock className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          <span>
            Unmerge is locked while an order is open. Complete or settle the order first.{' '}
            <strong>Add table still works.</strong>
          </span>
        </p>
      ) : (
        <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
          <Unlink className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          {seated
            ? `Unmerging keeps the party on ${primaryNumber} and returns ${linkedLabel} to Available.`
            : `Unmerging makes ${group.tables.map((table) => table.tableNumber).join(', ')} separate tables again.`}
        </p>
      )}
      {adding && (
        <MergeInlinePicker
          primary={primary}
          sectionTables={sectionTables}
          onMerged={() => {
            setAdding(false);
            onDone();
          }}
        />
      )}
    </div>
  );
}
