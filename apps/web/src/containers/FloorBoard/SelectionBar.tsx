'use client';

import type { RestaurantTable } from '@rms/api-contract';
import { formatTableLabel } from '@rms/shared';
import { cn } from 'cn';
import { ChevronDown, Link2, TriangleAlert } from 'lucide-react';
import type { ReactElement } from 'react';
import { toast } from 'sonner';

import { CaptainAvatar } from '@/components/FloorTile';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useMergeTables } from '@/services/api/requests/tables';

import type { CaptainCardData } from './CaptainRail';
import type { CaptainAssignment } from './useCaptainAssignment';

function plural(count: number): string {
  return `${count} ${count === 1 ? 'table' : 'tables'}`;
}

export type MergeState = {
  ready: boolean;
  /** Why the selection can't be merged, shown under the bar. */
  reason: string | null;
  /** One-tap fix for a cross-section selection: keep only this section's tables. */
  keepSection?: { id: string; name: string };
};

/** REST-117: 2+ Available, unmerged tables in one section can be merged. */
export function getMergeState(selected: readonly RestaurantTable[]): MergeState {
  const [first] = selected;
  if (!first || selected.length < 2) return { ready: false, reason: null };
  const otherSection = selected.find((table) => table.section.id !== first.section.id);
  if (otherSection) {
    return {
      ready: false,
      reason: `${first.tableNumber} is in ${first.section.name}, ${otherSection.tableNumber} is in ${otherSection.section.name}. Tables can only be merged within one section.`,
      keepSection: first.section,
    };
  }
  const merged = selected.find((table) => table.mergeGroup);
  if (merged?.mergeGroup) {
    const others = merged.mergeGroup.tables
      .filter((member) => member.id !== merged.id)
      .map((member) => member.tableNumber)
      .join(', ');
    return {
      ready: false,
      reason: `${merged.tableNumber} is already merged with ${others}. Open the group and use Add table instead.`,
    };
  }
  const busy = selected.find((table) => table.currentStatus.code !== 'AVAILABLE');
  if (busy) {
    return {
      ready: false,
      reason: `${busy.tableNumber} is ${busy.currentStatus.name}. Merge needs every table Available. To extend a seated party, open ${busy.tableNumber} and use Add table.`,
    };
  }
  return { ready: true, reason: null };
}

type MergeControlsProps = {
  assignment: CaptainAssignment;
  /** Opens guest intake with the selection preselected (primary first). */
  onMergeAndSeat: (tables: RestaurantTable[]) => void;
};

/**
 * "Merge & seat" split button (chevron offers "Merge only") plus the inline reason when the
 * selection can't be merged. Shared by the floating bar (lg+) and the small-screen dock.
 */
export function useMergeControls({ assignment, onMergeAndSeat }: MergeControlsProps): {
  button: ReactElement;
  reason: ReactElement | null;
} {
  const { mutateAsync: merge, isPending } = useMergeTables();
  const selected = assignment.selected;
  const state = getMergeState(selected);
  const [primary, ...rest] = selected;
  const label = formatTableLabel(
    primary?.tableNumber ?? '',
    rest.map((table) => table.tableNumber),
  );
  const disabled = !state.ready || isPending;

  const mergeOnly = async (): Promise<void> => {
    if (!primary) return;
    try {
      await merge({ primaryTableId: primary.id, input: { tableIds: rest.map((t) => t.id) } });
      toast.success(`Merged ${label}. Both stay Available for the arriving party.`);
      assignment.clear();
    } catch {
      // The mutation hook reports API failures.
    }
  };

  const button = (
    <div className="flex shrink-0">
      <Button
        size="sm"
        className="h-11 gap-1.5 rounded-r-none lg:h-9"
        disabled={disabled}
        onClick={() => onMergeAndSeat([...selected])}
      >
        <Link2 className="size-4" aria-hidden />
        Merge &amp; seat
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              size="sm"
              className="h-11 rounded-l-none border-l border-primary-foreground/20 px-2 lg:h-9"
              disabled={disabled}
              aria-label="More merge options"
            />
          }
        >
          <ChevronDown aria-hidden />
        </DropdownMenuTrigger>
        <DropdownMenuContent side="top" align="start" className="w-64">
          <DropdownMenuItem
            nativeButton
            render={<button type="button" />}
            className="w-full flex-col items-start gap-0.5"
            onClick={() => onMergeAndSeat([...selected])}
          >
            <span className="font-medium">Merge &amp; seat</span>
            <span className="text-xs text-muted-foreground">
              Link {label}, then seat a walk-in or booking on the group.
            </span>
          </DropdownMenuItem>
          <DropdownMenuItem
            nativeButton
            render={<button type="button" />}
            className="w-full flex-col items-start gap-0.5"
            onClick={() => void mergeOnly()}
          >
            <span className="font-medium">Merge only</span>
            <span className="text-xs text-muted-foreground">
              Link and keep them Available, e.g. to prepare for an arriving party.
            </span>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );

  const keepSection = state.keepSection;
  const reason = state.reason ? (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
      <span className="flex min-w-0 flex-1 items-start gap-1.5">
        <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
        <span>{state.reason}</span>
      </span>
      {keepSection && (
        <Button
          size="sm"
          variant="outline"
          className="h-9 border-amber-300 bg-background text-amber-900 lg:h-7 dark:text-amber-100"
          onClick={() =>
            assignment.selectMany(
              selected.filter((table) => table.section.id !== keepSection.id).map((t) => t.id),
              false,
            )
          }
        >
          Keep {keepSection.name} only
        </Button>
      )}
    </div>
  ) : null;

  return { button, reason };
}

type SelectionBarProps = {
  cards: readonly CaptainCardData[];
  assignment: CaptainAssignment;
  canAssignCaptains: boolean;
  canMerge: boolean;
  onMergeAndSeat: (tables: RestaurantTable[]) => void;
  /** Below lg the captain dock carries the selection; the bar then shows only from lg up. */
  hasDock: boolean;
};

/**
 * Floating bar for the current selection: merge (REST-117) and assign actions, the click and
 * keyboard route for every drag action.
 */
export default function SelectionBar(props: SelectionBarProps): ReactElement | null {
  const { cards, assignment } = props;
  const count = assignment.selected.length;
  const merge = useMergeControls({ assignment, onMergeAndSeat: props.onMergeAndSeat });
  if (count === 0) return null;

  const captains = cards.flatMap(({ target, tables, readOnly }) =>
    target && !readOnly ? [{ target, tables }] : [],
  );
  const seats = assignment.selected.reduce((sum, table) => sum + table.capacity, 0);

  return (
    <div
      className={cn(
        'pointer-events-none sticky z-30 mt-4 justify-center',
        props.hasDock
          ? 'bottom-4 hidden lg:flex'
          : 'bottom-[calc(var(--mobile-bottom-bar-height,0px)+1rem)] flex',
      )}
    >
      <div
        role="region"
        aria-label="Selected tables"
        className="pointer-events-auto w-full max-w-3xl overflow-hidden rounded-xl border bg-popover text-sm text-popover-foreground shadow-lg lg:w-auto"
      >
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2.5">
          <span className="flex min-w-0 flex-1 items-baseline gap-2 lg:flex-initial">
            <span className="shrink-0 font-semibold" aria-live="polite">
              {plural(count)} selected
            </span>
            <span className="min-w-0 max-w-[240px] truncate text-muted-foreground">
              {assignment.selected.map((table) => table.tableNumber).join(', ')} · {seats} seats
            </span>
          </span>
          <div className="flex flex-wrap items-center gap-2">
            {props.canMerge && merge.button}
            {props.canAssignCaptains && (
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <Button
                      size="sm"
                      variant={props.canMerge ? 'outline' : 'default'}
                      className="h-11 shrink-0 lg:h-9"
                      disabled={assignment.isPending}
                    />
                  }
                >
                  Assign to…
                  <ChevronDown aria-hidden />
                </DropdownMenuTrigger>
                <DropdownMenuContent side="top" align="end" className="w-64">
                  {captains.map(({ target, tables }) => (
                    <DropdownMenuItem
                      key={target.id}
                      nativeButton
                      render={<button type="button" />}
                      className="w-full"
                      onClick={() => assignment.assign(target)}
                    >
                      <CaptainAvatar
                        name={target.name}
                        className="size-6 bg-muted text-[10px] text-foreground dark:bg-muted dark:text-foreground"
                      />
                      <span className="min-w-0 flex-1 truncate text-left">{target.name}</span>
                      <span className="text-xs text-muted-foreground">{plural(tables)}</span>
                    </DropdownMenuItem>
                  ))}
                  {captains.length > 0 && <DropdownMenuSeparator />}
                  <DropdownMenuItem
                    nativeButton
                    render={<button type="button" />}
                    className="w-full"
                    onClick={() => assignment.assign(null)}
                  >
                    <span
                      aria-hidden
                      className="size-6 shrink-0 rounded-full border-2 border-dashed border-amber-500"
                    />
                    <span className="flex-1 text-left">No captain</span>
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            <Button
              size="sm"
              variant="ghost"
              className="h-11 shrink-0 lg:h-9"
              onClick={assignment.clear}
            >
              Clear
              <kbd className="hidden rounded border px-1 text-[10px] text-muted-foreground lg:inline">
                Esc
              </kbd>
            </Button>
          </div>
        </div>
        {props.canMerge && merge.reason}
      </div>
    </div>
  );
}

/** Small screens: the merge actions inside the captain dock, under its selection summary. */
export function MergeDockStrip(props: MergeControlsProps): ReactElement | null {
  const merge = useMergeControls(props);
  if (props.assignment.selected.length === 0) return null;
  return (
    <div className="-mx-4 mb-2">
      <div className="px-4 pb-2">{merge.button}</div>
      {merge.reason}
    </div>
  );
}

/** "N tables" pill under the pointer or finger while dragging tiles (rendered in `DragOverlay`). */
export function DragPill({ count }: { count: number }): ReactElement {
  return (
    <div
      aria-hidden
      className="pointer-events-none w-max rounded-full bg-primary px-3 py-1.5 text-sm font-semibold text-primary-foreground shadow-lg"
    >
      {plural(Math.max(count, 1))}
    </div>
  );
}
