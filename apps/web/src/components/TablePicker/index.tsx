'use client';

import { cn } from 'cn';
import { Check, CircleAlert, Info, TriangleAlert, Users } from 'lucide-react';
import type { ReactElement } from 'react';

import { Switch } from '@/containers/Waste/WasteSettings';

import {
  type ChipAvailability,
  groupTablesBySection,
  makePrimary,
  type PickerTable,
  seatSummary,
  selectedTableIds,
  type TableSelection,
  toggleTable,
} from './mapper';

/** Pips past this many collapse into a count, so a banquet party doesn't fill the pane. */
const MAX_PIPS = 30;

type TablePickerProps = {
  tables: readonly PickerTable[];
  value: TableSelection;
  onChange: (value: TableSelection) => void;
  combine: boolean;
  onCombineChange: (combine: boolean) => void;
  partySize: number;
  availability: (table: PickerTable) => ChipAvailability;
  disabled?: boolean;
  /** Shown instead of the chips, e.g. until a booking time is chosen. */
  placeholder?: string;
  /** Section lock wording once the first table is picked. */
  lockedLabel?: (primaryNumber: string) => string;
  error?: string;
};

/**
 * Pick one table, or combine several in one section (REST-117). Shows each table's availability,
 * the combined seats against the party, and which table is primary (holds the order and bill).
 */
export default function TablePicker(props: TablePickerProps): ReactElement {
  const { tables, value, combine, partySize, disabled } = props;
  const ids = selectedTableIds(value);
  const primary = tables.find((table) => table.id === value.tableId);
  const sections = groupTablesBySection(tables);
  const summary = seatSummary(ids, tables, partySize);
  const party = Math.max(1, partySize || 1);
  const noSingleFit =
    !combine &&
    ids.length === 0 &&
    tables.length > 0 &&
    !tables.some((table) => props.availability(table).selectable && table.capacity >= party);

  const setCombine = (next: boolean): void => {
    props.onCombineChange(next);
    if (!next && value.secondaryTableIds.length > 0) {
      props.onChange({ tableId: value.tableId, secondaryTableIds: [] });
    }
  };

  const pick = (table: PickerTable): void => {
    const next = toggleTable(value, table, combine);
    if (next.secondaryTableIds.length > 0 && !combine) props.onCombineChange(true);
    props.onChange(next);
  };

  const sectionHint = (sectionId: string): string => {
    if (!combine) return 'Pick one';
    if (!primary) return 'Any section';
    if (primary.section.id !== sectionId) return 'Different section';
    return props.lockedLabel ? props.lockedLabel(primary.tableNumber) : 'Same section only';
  };

  return (
    <div className="space-y-3">
      <div className="flex min-h-11 items-center justify-between gap-3">
        <span className="text-sm">Combine multiple tables</span>
        <Switch
          checked={combine}
          onChange={setCombine}
          label="Combine multiple tables"
          disabled={disabled}
        />
      </div>

      {props.placeholder ? (
        <p className="flex items-start gap-2 rounded-lg border border-dashed px-3 py-3 text-sm text-muted-foreground">
          <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
          {props.placeholder}
        </p>
      ) : (
        sections.map((section) => (
          <fieldset key={section.id} className="min-w-0" disabled={disabled}>
            <div className="mb-1.5 flex items-baseline justify-between gap-2">
              <legend className="text-[11px] font-semibold uppercase tracking-[.12em] text-muted-foreground">
                {section.name}
              </legend>
              <span className="text-[11px] text-muted-foreground">{sectionHint(section.id)}</span>
            </div>
            <div className="grid grid-cols-3 gap-2 min-[420px]:grid-cols-4">
              {section.tables.map((table) => {
                const selected = ids.includes(table.id);
                const isPrimary = table.id === value.tableId;
                const otherSection =
                  combine && primary !== undefined && primary.section.id !== table.section.id;
                const availability = props.availability(table);
                const selectable = selected || (availability.selectable && !otherSection);
                const note = isPrimary
                  ? ids.length > 1
                    ? 'Primary'
                    : 'Selected'
                  : selected
                    ? 'Selected'
                    : otherSection
                      ? 'Other section'
                      : availability.note;
                return (
                  <button
                    key={table.id}
                    type="button"
                    aria-pressed={selected}
                    aria-label={`Table ${table.tableNumber}, ${table.capacity} seats, ${note}`}
                    disabled={!selectable}
                    onClick={() => pick(table)}
                    className={cn(
                      'relative flex min-h-14 min-w-0 flex-col justify-between rounded-lg border px-2 py-1.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50',
                      selected
                        ? 'border-foreground bg-background ring-1 ring-foreground'
                        : selectable
                          ? 'border-green-200 bg-green-50 hover:border-green-400 dark:border-green-900 dark:bg-green-950/30'
                          : 'cursor-not-allowed border-border bg-muted/40 text-muted-foreground opacity-70',
                    )}
                  >
                    {selected && (
                      <span
                        aria-hidden
                        className="absolute -right-1.5 -top-1.5 grid size-4 place-items-center rounded-full bg-foreground text-background"
                      >
                        <Check className="size-2.5" strokeWidth={3} />
                      </span>
                    )}
                    <span className="flex items-center justify-between gap-1">
                      <span className="truncate text-sm font-bold">{table.tableNumber}</span>
                      <span className="flex shrink-0 items-center gap-0.5 text-[11px] text-muted-foreground">
                        <Users className="size-3" aria-hidden />
                        {table.capacity}
                      </span>
                    </span>
                    <span
                      className={cn(
                        'truncate text-[10px] leading-tight',
                        selected
                          ? 'font-semibold'
                          : selectable
                            ? 'text-green-700 dark:text-green-300'
                            : 'text-muted-foreground',
                      )}
                    >
                      {note}
                    </span>
                  </button>
                );
              })}
            </div>
          </fieldset>
        ))
      )}

      {!props.placeholder && combine && ids.length === 0 && (
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Info className="size-3.5 shrink-0" aria-hidden />
          Pick a first table. The rest must be in the same section.
        </p>
      )}
      {noSingleFit && !props.placeholder && (
        <p className="flex items-center gap-1.5 text-xs text-destructive">
          <CircleAlert className="size-3.5 shrink-0" aria-hidden />
          No single table seats {party}. Turn on Combine multiple tables.
        </p>
      )}

      {ids.length > 0 && (combine || ids.length > 1) && (
        <div
          aria-live="polite"
          className={cn(
            'space-y-2 rounded-lg border px-3 py-2.5',
            summary.fits
              ? 'border-green-200 bg-green-50 dark:border-green-900 dark:bg-green-950/30'
              : 'border-amber-200 bg-amber-50 dark:border-amber-900 dark:bg-amber-950/30',
          )}
        >
          <p className="text-xs font-semibold">Selected: {summary.label}</p>
          <div className="flex flex-wrap gap-1" aria-hidden>
            {Array.from({ length: Math.min(Math.max(summary.seats, party), MAX_PIPS) }, (_, i) => (
              <span
                key={i}
                className={cn(
                  'size-2.5 rounded-full',
                  i < Math.min(summary.seats, party)
                    ? 'bg-foreground'
                    : 'border border-muted-foreground/50',
                )}
              />
            ))}
            {Math.max(summary.seats, party) > MAX_PIPS && (
              <span className="text-[10px] text-muted-foreground">
                +{Math.max(summary.seats, party) - MAX_PIPS}
              </span>
            )}
          </div>
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
            {summary.fits ? (
              <>
                <span className="inline-flex items-center gap-1 rounded-full bg-green-100 px-2 py-0.5 font-medium text-green-800 dark:bg-green-400/20 dark:text-green-200">
                  <Check className="size-3" aria-hidden />
                  Fits party of {party}
                </span>
                <span className="text-muted-foreground">
                  {summary.spare} spare {summary.spare === 1 ? 'seat' : 'seats'}
                </span>
              </>
            ) : (
              <>
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 font-medium text-amber-800 dark:bg-amber-400/20 dark:text-amber-200">
                  <TriangleAlert className="size-3" aria-hidden />
                  {summary.shortBy} short for party of {party}
                </span>
                <span className="text-muted-foreground">Add a table to seat everyone</span>
              </>
            )}
          </p>
        </div>
      )}

      {ids.length > 1 && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs text-muted-foreground">Primary table (holds the order)</span>
          <div role="radiogroup" aria-label="Primary table" className="flex flex-wrap gap-1">
            {ids.map((id) => {
              const table = tables.find((candidate) => candidate.id === id);
              const active = id === value.tableId;
              return (
                <button
                  key={id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  disabled={disabled}
                  onClick={() => props.onChange(makePrimary(value, id))}
                  className={cn(
                    'min-h-9 min-w-9 rounded-md border px-2 text-xs font-semibold',
                    active
                      ? 'border-foreground bg-foreground text-background'
                      : 'bg-background text-foreground hover:bg-muted',
                  )}
                >
                  {table?.tableNumber ?? '—'}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {props.error && <p className="text-sm text-destructive">{props.error}</p>}
    </div>
  );
}
