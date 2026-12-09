'use client';

import { useDraggable } from '@dnd-kit/core';
import type { RestaurantTable } from '@rms/api-contract';
import { cn } from 'cn';
import { Link2 } from 'lucide-react';
import { type ComponentProps, Fragment, type ReactElement, type ReactNode } from 'react';

import FloorTile, {
  DEFAULT_STATUS_COLOR,
  type StatusColorClasses,
  type TileAssignState,
} from '@/components/FloorTile';
import { groupLabel, groupSeats, MergeMarker } from '@/components/FloorTile/merge';
import type { QrTileMarker } from '@/components/FloorTile/qr';
import { Checkbox } from '@/components/ui/checkbox';

export type TilePermissions = {
  canReserve: boolean;
  canEditReservation: boolean;
  canViewOrder: boolean;
  canStartOrder: boolean;
  canReadBill: boolean;
  canAssignCaptain: boolean;
  canTransitionStatus: boolean;
  /** REST-115: void a whole order while nothing is being prepared. */
  canVoidOrder?: boolean;
};

type FloorSectionProps = {
  name: string;
  /** Section tables after the search filter, before the status chip filter. */
  tables: RestaurantTable[];
  /** Every board table in this section (unfiltered), for merged groups and Add table. */
  sectionTables?: RestaurantTable[];
  statusFilterCode: string;
  statusFilterName: string;
  colorMap: Record<string, StatusColorClasses>;
  nowMs: number;
  statuses: readonly { id: string; code: string; name: string }[];
  permissions: TilePermissions;
  onWalkInClick: (table: RestaurantTable) => void;
  /** Optional layout overrides for the tile container and tiles; the floor board omits them. */
  /** Keeps the section heading under the floor board's sticky header while scrolling. */
  stickyHeading?: boolean;
  /** Height of the sticky bars above the board (px), so tile popups flip below them. */
  popupTopInset?: number;
  /** Table picked from the attention rail, outlined on the floor. */
  highlightedId?: string | null;
  /** QR ordering markers by table id (REST-88). */
  qrMarkers?: ReadonlyMap<string, QrTileMarker>;
  /** Assign-captains mode (REST-99): tile selection and the section select-all checkbox. */
  assign?: {
    selectedIds: ReadonlySet<string>;
    getTileState: (table: RestaurantTable) => TileAssignState;
    onSelectSection: (tableIds: string[], select: boolean) => void;
  };
};

/** Assign-mode tile, draggable onto a captain card (the board's `DndContext` handles the drop). */
function DraggableTile({
  assign,
  ...props
}: ComponentProps<typeof FloorTile> & { assign: TileAssignState }): ReactElement {
  const { setNodeRef, listeners, isDragging } = useDraggable({ id: props.table.id });
  return (
    <FloorTile {...props} assign={{ ...assign, drag: { setNodeRef, listeners, isDragging } }} />
  );
}

export default function FloorSection(props: FloorSectionProps): ReactElement | null {
  const hasFilter = props.statusFilterCode !== '';
  const visible = hasFilter
    ? props.tables.filter((table) => table.currentStatus.code === props.statusFilterCode)
    : props.tables;

  // Hide sections with no matching tables (same behaviour as before).
  if (visible.length === 0) return null;

  const freeCount = props.tables.filter((t) => t.currentStatus.code === 'AVAILABLE').length;
  const summary = hasFilter
    ? `${visible.length} ${props.statusFilterName.toLowerCase()}`
    : `${freeCount} of ${props.tables.length} free`;

  const assign = props.assign;
  const selectedCount = assign
    ? visible.filter((table) => assign.selectedIds.has(table.id)).length
    : 0;

  // Merged groups (REST-117): consecutive member tiles inside one bordered container.
  const sectionTables = props.sectionTables ?? props.tables;
  const groupIds = new Set(
    sectionTables.flatMap((table) => (table.mergeGroup ? [table.mergeGroup.primaryTableId] : [])),
  );
  const mergedCount = groupIds.size;

  const renderTile = (table: RestaurantTable): ReactElement => {
    const group = table.mergeGroup;
    const tileProps = {
      table,
      colorClasses: props.colorMap[table.currentStatus.code] ?? DEFAULT_STATUS_COLOR,
      nowMs: props.nowMs,
      statuses: props.statuses,
      onWalkInClick: props.onWalkInClick,
      className:
        props.highlightedId === table.id ? 'ring-[3px] ring-violet-600 ring-offset-2' : undefined,
      qr: props.qrMarkers?.get(table.id),
      popupTopInset: props.popupTopInset,
      merge: {
        primary: group ? sectionTables.find((row) => row.id === group.primaryTableId) : undefined,
        sectionTables,
      },
      ...props.permissions,
    };
    return assign ? (
      <DraggableTile key={table.id} {...tileProps} assign={assign.getTileState(table)} />
    ) : (
      <FloorTile key={table.id} {...tileProps} />
    );
  };

  const rendered = new Set<string>();
  const items: ReactNode[] = [];
  for (const table of visible) {
    if (rendered.has(table.id)) continue;
    const group = table.mergeGroup;
    if (!group) {
      rendered.add(table.id);
      items.push(renderTile(table));
      continue;
    }
    const members = group.tables
      .map((member) => visible.find((row) => row.id === member.id))
      .filter((row): row is RestaurantTable => row !== undefined);
    for (const member of members) rendered.add(member.id);
    items.push(
      <div
        key={`group-${group.primaryTableId}`}
        role="group"
        aria-label={`Merged ${groupLabel(group)}, ${groupSeats(group)} seats`}
        className={cn(
          'flex max-w-full flex-col gap-1.5 rounded-xl border p-1.5 pt-1',
          group.kind === 'RESERVED'
            ? 'border-blue-300 bg-blue-50/50 dark:border-blue-900 dark:bg-blue-950/20'
            : 'border-slate-300 bg-slate-50/60 dark:border-slate-700 dark:bg-slate-900/20',
        )}
      >
        <span
          className={cn(
            'inline-flex max-w-full items-center gap-1 self-start truncate rounded-full px-2 py-0.5 text-[11px] font-medium',
            group.kind === 'RESERVED'
              ? 'bg-blue-100 text-blue-800 dark:bg-blue-400/20 dark:text-blue-200'
              : 'bg-slate-200/70 text-slate-800 dark:bg-slate-700/60 dark:text-slate-100',
          )}
        >
          <Link2 className="size-3 shrink-0" aria-hidden />
          <span className="truncate">
            Merged · {groupLabel(group)} · {groupSeats(group)} seats
          </span>
        </span>
        <div className="flex flex-wrap items-center gap-2.5 xl:gap-3">
          {members.map((member, index) => (
            <Fragment key={member.id}>
              {index > 0 && (
                // Link connector between tiles; dropped on phones where tiles wrap.
                <span
                  aria-hidden
                  className="-mx-2.5 z-[1] hidden size-5 place-items-center rounded-full border bg-background text-muted-foreground sm:grid xl:-mx-3"
                >
                  <Link2 className="size-3" />
                </span>
              )}
              {renderTile(member)}
            </Fragment>
          ))}
        </div>
      </div>,
    );
  }

  return (
    <section>
      <div
        className={cn(
          'mb-2.5 flex gap-2',
          assign ? 'items-center' : 'items-baseline',
          // `--floor-stack-h` is the floor board header's height, set by the board.
          props.stickyHeading &&
            'sticky top-[calc(3.5rem+var(--floor-stack-h,0px))] z-10 mb-0 bg-background pt-2.5 pb-1',
        )}
      >
        {assign && (
          <Checkbox
            checked={selectedCount === visible.length}
            indeterminate={selectedCount > 0 && selectedCount < visible.length}
            onCheckedChange={(checked) =>
              assign.onSelectSection(
                visible.map((table) => table.id),
                checked,
              )
            }
            aria-label={`Select all tables in ${props.name}`}
          />
        )}
        <h2 className="text-xs font-semibold uppercase tracking-[.12em] text-muted-foreground">
          {props.name}
        </h2>
        <span className="text-xs text-muted-foreground">
          {summary}
          {mergedCount > 0 && ` · ${mergedCount} merged ${mergedCount === 1 ? 'group' : 'groups'}`}
        </span>
        {mergedCount > 0 && (
          <span className="ml-auto hidden items-center gap-3 text-[11px] text-muted-foreground md:flex">
            <span className="flex items-center gap-1">
              <MergeMarker primary />
              Primary
            </span>
            <span className="flex items-center gap-1">
              <MergeMarker primary={false} />
              Linked table
            </span>
          </span>
        )}
      </div>
      <div
        className={cn(
          'flex flex-wrap gap-2.5 xl:gap-3',
          // Room above the tiles so their corner badges and rings aren't hidden by the sticky heading.
          props.stickyHeading && 'pt-3',
        )}
      >
        {items}
      </div>
    </section>
  );
}
