'use client';

import {
  type Announcements,
  type CollisionDetection,
  DndContext,
  type DragEndEvent,
  DragOverlay,
  type DragStartEvent,
  MouseSensor,
  pointerWithin,
  rectIntersection,
  TouchSensor,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import { snapCenterToCursor } from '@dnd-kit/modifiers';
import type { RestaurantTable } from '@rms/api-contract';
import { Permission } from '@rms/permissions';
import { MAX_PAGE_SIZE } from '@rms/shared';
import { cn } from 'cn';
import {
  type CSSProperties,
  type ReactElement,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { useForm, useWatch } from 'react-hook-form';

import { buildStatusColorMap, type TileAssignState } from '@/components/FloorTile';
import { compareUrgency, getTableAttention } from '@/components/FloorTile/attention';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import usePermissions from '@/hooks/auth/usePermissions';
import useDebouncedValue from '@/hooks/useDebouncedValue';
import { getApiErrorMessage } from '@/lib/api-error';
import { useReservations } from '@/services/api/requests/reservations';
import { useFloorBoardThresholds } from '@/services/api/requests/restaurant-settings';
import { useCaptainOptions, useTableBoard, useTableOptions } from '@/services/api/requests/tables';
import { useShowWalkInFormSidePane } from '@/store/hooks/sidepane';

import AssignInfoBar from './AssignInfoBar';
import AttentionRail, { type AttentionEntry } from './AttentionRail';
import { buildCaptainCards, CaptainDock, type CaptainDropData, CaptainRail } from './CaptainRail';
import {
  FloorEmpty,
  FloorError,
  FloorLoading,
  FloorNoMatch,
  ReconnectingBanner,
} from './FloorBoardStates';
import FloorHeader from './FloorHeader';
import FloorMeta from './FloorMeta';
import FloorSection, { type TilePermissions } from './FloorSection';
import { type FloorBoardFilters, getFloorBoardFilterDefaults } from './mapper';
import QrFloorBanner, {
  getQrTablesWithoutCaptain,
  QR_NO_CAPTAIN_MESSAGE_ID,
  useQrTileMarkers,
} from './QrFloorBanner';
import { searchTables } from './search';
import SectionTabs from './SectionTabs';
import SelectionBar, { DragPill, MergeDockStrip } from './SelectionBar';
import StatusFilterChips from './StatusFilterChips';
import TakeoverDialog from './TakeoverDialog';
import useCaptainAssignment from './useCaptainAssignment';

const TIMER_TICK_MS = 60_000;
const UP_NEXT_WINDOW_MS = 2 * 60 * 60 * 1000;
const STALE_AFTER_MS = 60_000;
const SEARCH_DEBOUNCE_MS = 250;
const NO_TABLES: RestaurantTable[] = [];

// Drag onto a captain card: a click (mouse) or quick tap (touch) still selects; a touch drag needs
// a short press so swiping still scrolls the floor.
const MOUSE_ACTIVATION = { activationConstraint: { distance: 5 } };
const TOUCH_ACTIVATION = { activationConstraint: { delay: 200, tolerance: 5 } };

// A captain counts as the target only while the pointer or finger is over it.
const collisionDetection: CollisionDetection = (args) => {
  const within = pointerWithin(args);
  return within.length > 0 ? within : rectIntersection(args);
};

function dropTargetName(data: unknown): string {
  const target = (data as CaptainDropData | undefined)?.target;
  return target ? target.name : 'No captain';
}

function formatAgo(ms: number): string {
  if (ms < 10_000) return 'updated just now';
  if (ms < STALE_AFTER_MS) return `updated ${Math.round(ms / 1000)}s ago`;
  return `updated ${Math.round(ms / 60_000)} min ago`;
}

export default function FloorBoard(): ReactElement | null {
  const { can, isLoading: permissionsLoading } = usePermissions();
  const canRead = can(Permission.FLOOR_READ);
  const canReadReservations = can(Permission.RESERVATION_READ);
  const permissions: TilePermissions = {
    canReserve: can(Permission.RESERVATION_WRITE),
    canEditReservation: can(Permission.RESERVATION_WRITE),
    canViewOrder: can(Permission.ORDER_READ),
    canStartOrder: can(Permission.ORDER_WRITE),
    canReadBill: can(Permission.BILL_READ),
    canAssignCaptain: can(Permission.TABLE_ASSIGN_CAPTAIN),
    canTransitionStatus: can(Permission.TABLE_UPDATE_STATUS),
    canVoidOrder: can(Permission.ORDER_VOID),
  };
  // Captain-eligible callers get a board scoped to their own tables, so bulk assignment (and its
  // per-captain counts) is offered only to staff who see the whole floor.
  const canAssignCaptains = permissions.canAssignCaptain && !can(Permission.TABLE_BE_CAPTAIN);
  // Select mode (REST-117): merging needs status rights; assigning captains keeps its own gate.
  const canSelectTables = canAssignCaptains || permissions.canTransitionStatus;

  const { control, register, setValue, reset } = useForm<FloorBoardFilters>({
    defaultValues: getFloorBoardFilterDefaults(),
  });
  const sectionId = useWatch({ control, name: 'sectionId' });
  const statusCode = useWatch({ control, name: 'statusCode' });
  const search = useWatch({ control, name: 'search' });
  const noCaptain = useWatch({ control, name: 'noCaptain' });
  const debouncedSearch = useDebouncedValue(search, SEARCH_DEBOUNCE_MS);
  const [railOpen, setRailOpen] = useState(false);
  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  // Height of the sticky floor header, so section headings stick just below it.
  const [stackHeight, setStackHeight] = useState(0);
  const measureStack = useCallback((node: HTMLDivElement | null) => {
    if (!node) return;
    const observer = new ResizeObserver(() => setStackHeight(node.offsetHeight));
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const thresholds = useFloorBoardThresholds();

  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), TIMER_TICK_MS);
    return () => clearInterval(timer);
  }, []);

  const options = useTableOptions(canRead);
  // One complete snapshot keeps local filters, chip counts, and covers consistent.
  const tables = useTableBoard(canRead);
  const qr = useQrTileMarkers(canRead);
  const rows = tables.data?.data ?? NO_TABLES;
  const assignment = useCaptainAssignment(rows);
  const captains = useCaptainOptions(assignment.active && canAssignCaptains);
  const sensors = useSensors(
    useSensor(MouseSensor, MOUSE_ACTIVATION),
    useSensor(TouchSensor, TOUCH_ACTIVATION),
  );

  useEffect(() => {
    if (!tables.isFetching) setNowMs(Date.now());
  }, [tables.isFetching]);

  // "Up next" window; bucket to the minute so the query key is stable between ticks. `live` keeps a
  // guest who is late but inside the restaurant's grace listed until they are seated or marked a
  // no-show (REST-143/144), without the client knowing the grace setting.
  const minuteBucket = Math.floor(nowMs / 60_000);
  const upNextTo = useMemo(
    () => new Date(minuteBucket * 60_000 + UP_NEXT_WINDOW_MS).toISOString(),
    [minuteBucket],
  );
  const upcoming = useReservations(
    {
      page: 1,
      pageSize: MAX_PAGE_SIZE,
      status: 'BOOKED',
      sortDirection: 'asc',
      live: true,
      to: upNextTo,
    },
    canRead && canReadReservations,
  );

  const showWalkInForm = useShowWalkInFormSidePane();

  if (permissionsLoading) return null;
  // Embedded in the dashboard (visible to every `dashboard:read` role), so show an in-pane notice
  // instead of redirecting users who lack `floor:read`.
  if (!canRead) {
    return (
      <p className="px-6 py-10 text-center text-sm text-muted-foreground xl:px-8">
        You don&apos;t have access to the live floor board.
      </p>
    );
  }

  const sections = options.data?.sections ?? [];
  const statuses = options.data?.statuses ?? [];
  const colorMap = buildStatusColorMap(statuses);
  const hasFilters = Boolean(sectionId || statusCode || search.trim());

  // Derived, unfiltered-list metrics.
  const counts: Record<string, number> = {};
  for (const status of statuses) {
    counts[status.code] = rows.filter((t) => t.currentStatus.code === status.code).length;
  }
  // Only seated parties count as covers, never a booking that is still on its way.
  const occupiedCovers = rows
    .filter((t) => t.currentStatus.code === 'OCCUPIED' && t.activeReservation?.status === 'SEATED')
    .reduce((sum, t) => sum + (t.activeReservation?.partySize ?? 0), 0);
  const totalCapacity = rows.reduce((sum, t) => sum + t.capacity, 0);

  const sectionsWithCounts = sections
    .map((s) => ({
      id: s.id,
      name: s.name,
      count: rows.filter((t) => t.section.id === s.id).length,
    }))
    .filter((s) => s.count > 0);

  const assignMode = assignment.active;
  // A drag is in progress: everything but the captains list fades out.
  const isDragging = assignMode && assignment.dragCount > 0;
  const tableNumbers = new Map(rows.map((table) => [table.id, table.tableNumber]));
  const qrTablesWithoutCaptain = getQrTablesWithoutCaptain(qr.data, tableNumbers);
  const unassignedCount = rows.filter((t) => t.captainUserId === null).length;
  const searched = searchTables(rows, debouncedSearch);
  const afterCaptain =
    assignMode && noCaptain ? searched.filter((t) => t.captainUserId === null) : searched;
  const afterSection = sectionId
    ? afterCaptain.filter((t) => t.section.id === sectionId)
    : afterCaptain;
  const afterStatus = statusCode
    ? afterSection.filter((t) => t.currentStatus.code === statusCode)
    : afterSection;
  const visibleCount = afterStatus.length;
  const renderedSections = sectionsWithCounts.filter((s) => !sectionId || s.id === sectionId);
  // Render order (section by section), for shift-click ranges.
  const orderedVisibleIds = renderedSections.flatMap((s) =>
    afterStatus.filter((t) => t.section.id === s.id).map((t) => t.id),
  );

  const statusName = statuses.find((s) => s.code === statusCode)?.name ?? '';
  const sectionName = sections.find((s) => s.id === sectionId)?.name ?? '';

  // Attention + up-next feeds for the rail.
  const attention: AttentionEntry[] = rows
    .map((table) => {
      const level = getTableAttention(table, nowMs, thresholds);
      return level ? { table, level } : null;
    })
    .filter((entry): entry is AttentionEntry => entry !== null)
    .sort(compareUrgency);
  const upNext = [...(upcoming.data?.data ?? [])].sort(
    (a, b) => new Date(a.reservationAt).getTime() - new Date(b.reservationAt).getTime(),
  );

  const age = tables.dataUpdatedAt ? nowMs - tables.dataUpdatedAt : 0;
  const isReconnecting =
    (tables.isError && rows.length > 0) || (tables.dataUpdatedAt > 0 && age > STALE_AFTER_MS);

  const onSeatWalkIn = (): void => {
    showWalkInForm();
  };

  /** Seat a party on one table, or on a whole merged group (primary first). */
  const seatOn = (table: RestaurantTable): void => {
    const group = table.mergeGroup;
    if (group?.kind === 'ACTIVE') {
      showWalkInForm(group.tables);
      return;
    }
    showWalkInForm({ id: table.id, tableNumber: table.tableNumber, capacity: table.capacity });
  };

  /** "Merge & seat": guest intake with the selection preselected, then leave select mode. */
  const mergeAndSeat = (selected: RestaurantTable[]): void => {
    showWalkInForm(
      selected.map((table) => ({
        id: table.id,
        tableNumber: table.tableNumber,
        capacity: table.capacity,
      })),
    );
    assignment.exit();
    setValue('noCaptain', false);
  };

  const clearFilters = (): void => {
    reset(getFloorBoardFilterDefaults());
  };

  const clearSearch = (): void => {
    setValue('search', '');
  };

  const activeQuery = debouncedSearch.trim();

  const noMatchMessage = [
    statusName && `${statusName}`,
    'tables',
    assignMode && noCaptain && 'without a captain',
    sectionName && `in ${sectionName}`,
    activeQuery && `matching “${activeQuery}”`,
  ]
    .filter(Boolean)
    .join(' ');

  const locateTable = (tableId: string): void => {
    const next = highlightedId === tableId ? null : tableId;
    setHighlightedId(next);
    setRailOpen(false);
    if (next) {
      document
        .querySelector(`[data-table-id="${next}"]`)
        ?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
  };

  const rail = (
    <AttentionRail
      attention={attention}
      upNext={upNext}
      upNextTotal={upcoming.data?.meta.total ?? 0}
      nowMs={nowMs}
      canViewOrder={permissions.canViewOrder}
      canStartOrder={permissions.canStartOrder}
      canTransitionStatus={permissions.canTransitionStatus}
      canEditReservation={permissions.canEditReservation}
      canReadReservations={canReadReservations}
      highlightedId={highlightedId}
      onLocate={locateTable}
    />
  );

  const captainCards =
    assignMode && canAssignCaptains ? buildCaptainCards(rows, captains.data ?? []) : [];
  const focusCaptainName =
    captainCards.find((card) => card.target && card.target.id === assignment.focusCaptainId)?.target
      ?.name ?? null;

  const toggleAssignMode = (): void => {
    if (!assignMode) {
      assignment.enter();
      return;
    }
    assignment.exit();
    setValue('noCaptain', false);
  };

  const getTileState = (table: RestaurantTable): TileAssignState => ({
    selected: assignment.selectedIds.has(table.id),
    conflict: assignment.conflictIds.has(table.id),
    dimmed: assignment.focusCaptainId !== null && table.captainUserId !== assignment.focusCaptainId,
    onToggle: (event) => assignment.toggle(table.id, event.shiftKey, orderedVisibleIds),
  });

  /** Tables a drag from `tableId` carries: the selection, or just that table if unselected. */
  const dragSize = (tableId: string): number =>
    assignment.selectedIds.has(tableId) ? assignment.selectedIds.size : 1;
  const tablesLabel = (count: number): string => `${count} ${count === 1 ? 'table' : 'tables'}`;

  const onDragStart = ({ active, activatorEvent }: DragStartEvent): void => {
    assignment.startDrag(String(active.id));
    // Light haptic tick on touch (Android; iOS has no web vibration API).
    if ('touches' in activatorEvent) navigator.vibrate?.(10);
  };
  const onDragEnd = ({ over }: DragEndEvent): void => {
    assignment.endDrag();
    const drop = over?.data.current as CaptainDropData | undefined;
    if (drop) assignment.assign(drop.target);
  };
  // Screen-reader feedback (the defaults read out raw ids).
  const announcements: Announcements = {
    onDragStart: ({ active }) => `Picked up ${tablesLabel(dragSize(String(active.id)))}.`,
    onDragOver: ({ over }) =>
      over ? `Over ${dropTargetName(over.data.current)}. Release to assign.` : undefined,
    onDragEnd: ({ over }) =>
      over ? `Dropped on ${dropTargetName(over.data.current)}.` : 'Dropped. No captain changed.',
    onDragCancel: () => 'Drag cancelled. No captain changed.',
  };

  const renderBody = (): ReactElement => {
    if (tables.isError && rows.length === 0) {
      return (
        <FloorError
          message={getApiErrorMessage(tables.error, 'Unable to load the floor board.')}
          onRetry={() => void tables.refetch()}
        />
      );
    }
    if (tables.isPending) return <FloorLoading />;
    if (rows.length === 0) return <FloorEmpty />;
    if (visibleCount === 0) {
      return activeQuery ? (
        <FloorNoMatch
          title={`No tables match “${activeQuery}”`}
          message={sectionId || statusCode ? `No ${noMatchMessage} right now.` : undefined}
          clearLabel="Clear search"
          onClear={clearSearch}
        />
      ) : (
        <FloorNoMatch message={`No ${noMatchMessage} right now.`} onClear={clearFilters} />
      );
    }
    return (
      <div className="space-y-4">
        {renderedSections.map((s) => (
          <FloorSection
            key={s.id}
            name={s.name}
            tables={afterCaptain.filter((t) => t.section.id === s.id)}
            sectionTables={rows.filter((t) => t.section.id === s.id)}
            statusFilterCode={statusCode}
            statusFilterName={statusName}
            colorMap={colorMap}
            nowMs={nowMs}
            statuses={statuses}
            permissions={permissions}
            qrMarkers={qr.markers}
            stickyHeading
            // App header (h-14, 56px) plus the sticky floor header above the board.
            popupTopInset={56 + stackHeight}
            highlightedId={assignMode ? null : highlightedId}
            assign={
              assignMode
                ? {
                    selectedIds: assignment.selectedIds,
                    getTileState,
                    onSelectSection: assignment.selectMany,
                  }
                : undefined
            }
            onWalkInClick={seatOn}
          />
        ))}
        <p className="hidden text-sm text-muted-foreground xl:block">
          Showing {visibleCount} of {rows.length} tables
        </p>
        {activeQuery && (
          <p className="text-sm text-muted-foreground xl:hidden" aria-live="polite">
            {visibleCount} {visibleCount === 1 ? 'table' : 'tables'}
          </p>
        )}
      </div>
    );
  };

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={collisionDetection}
      accessibility={{ announcements }}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onDragCancel={assignment.endDrag}
    >
      <div className="flex" style={{ '--floor-stack-h': `${stackHeight}px` } as CSSProperties}>
        <div className="flex min-w-0 flex-1 flex-col">
          {/* Sticky under the app header: sections, search, actions and status filters. */}
          <div
            ref={measureStack}
            className="sticky top-14 z-20 shrink-0 border-b bg-background shadow-[0_10px_14px_-12px_rgb(0_0_0/0.22)]"
          >
            <FloorHeader
              sectionTabs={
                sectionsWithCounts.length > 0 && (
                  <SectionTabs
                    sections={sectionsWithCounts}
                    total={rows.length}
                    activeSectionId={sectionId}
                    onChange={(id) => setValue('sectionId', id)}
                  />
                )
              }
              searchField={register('search')}
              hasSearch={Boolean(search)}
              onClearSearch={clearSearch}
              onSeatWalkIn={onSeatWalkIn}
              canReserve={permissions.canReserve}
              attentionCount={attention.length}
              onOpenAttention={() => setRailOpen(true)}
              canSelectTables={canSelectTables}
              assignMode={assignMode}
              onToggleAssignMode={toggleAssignMode}
              highlightAssign={qrTablesWithoutCaptain.length > 0}
              highlightDescriptionId={QR_NO_CAPTAIN_MESSAGE_ID}
            />
            {statuses.length > 0 && (
              <StatusFilterChips
                statuses={statuses}
                colorMap={colorMap}
                counts={counts}
                total={rows.length}
                activeCode={statusCode}
                onChange={(code) => {
                  setValue('statusCode', code);
                  setValue('noCaptain', false);
                }}
                onClear={() => {
                  setValue('statusCode', '');
                  setValue('noCaptain', false);
                }}
                noCaptain={
                  assignMode
                    ? {
                        count: unassignedCount,
                        active: noCaptain,
                        onToggle: () => {
                          setValue('noCaptain', !noCaptain);
                          setValue('statusCode', '');
                        },
                      }
                    : undefined
                }
              >
                <FloorMeta
                  updatedLabel={formatAgo(age)}
                  isReconnecting={isReconnecting}
                  coversLabel={`${occupiedCovers}/${totalCapacity}`}
                  qrEnabled={Boolean(qr.data?.enabled)}
                />
              </StatusFilterChips>
            )}
          </div>
          <div className="flex-1 px-4 pt-3.5 pb-[18px] sm:px-6 xl:px-8">
            {assignMode && canAssignCaptains && rows.length > 0 && (
              <AssignInfoBar
                assignment={assignment}
                focusCaptainName={focusCaptainName}
                visibleUnassignedIds={afterStatus
                  .filter((t) => t.captainUserId === null)
                  .map((t) => t.id)}
              />
            )}
            {isReconnecting && rows.length > 0 && (
              <ReconnectingBanner
                lastUpdatedLabel={`Last ${formatAgo(age)}.`}
                onRefresh={() => void tables.refetch()}
                isRefreshing={tables.isFetching}
              />
            )}
            {rows.length > 0 && (
              <QrFloorBanner
                data={qr.data}
                tableNumbers={tableNumbers}
                onAssign={canAssignCaptains && !assignMode ? toggleAssignMode : undefined}
              />
            )}
            {renderBody()}
            {assignMode && (
              <SelectionBar
                cards={captainCards}
                assignment={assignment}
                canAssignCaptains={canAssignCaptains}
                canMerge={permissions.canTransitionStatus && permissions.canReserve}
                onMergeAndSeat={mergeAndSeat}
                hasDock={canAssignCaptains}
              />
            )}
          </div>
          {assignMode && canAssignCaptains && (
            <CaptainDock
              cards={captainCards}
              totalSeats={totalCapacity}
              assignment={assignment}
              raised={isDragging}
              extra={
                permissions.canTransitionStatus &&
                permissions.canReserve && (
                  <MergeDockStrip assignment={assignment} onMergeAndSeat={mergeAndSeat} />
                )
              }
            />
          )}
        </div>

        <aside
          data-tour="floor-attention"
          className={cn(
            // Sticky under the app header, full height; its lists scroll on their own.
            // Stops above the bottom nav where it shows (lg up to 80rem, and touch tablets).
            'sticky top-14 z-10 hidden h-[calc(100svh_-_3.5rem_-_var(--mobile-bottom-bar-height,0px))] w-[300px] shrink-0 flex-col self-start border-l bg-muted/40 lg:flex xl:w-[320px]',
            // Ends the lists above the floating "Getting started" button, so it covers nothing.
            '[body:has(#getting-started)_&]:pb-16',
            // Above the drag backdrop; opaque so the faded page doesn't show through.
            isDragging && 'z-50 dark:bg-primary',
          )}
        >
          {assignMode && canAssignCaptains ? (
            <CaptainRail
              cards={captainCards}
              totalSeats={totalCapacity}
              assignment={assignment}
              isLoading={captains.isPending}
              attentionCount={attention.length}
              activity={rail}
            />
          ) : (
            rail
          )}
        </aside>

        {/* Smaller screens: the rail remains reachable even when no table needs attention. */}
        <Sheet open={railOpen} onOpenChange={setRailOpen}>
          <SheetContent side="right" className="w-[320px] gap-0 bg-muted/40">
            <SheetHeader className="border-b">
              <SheetTitle>Floor activity</SheetTitle>
            </SheetHeader>
            {rail}
          </SheetContent>
        </Sheet>

        {isDragging && (
          // Fades the page while dragging so only the captains list (the drop zone) stands out.
          // Pointer events pass through, so drops outside the rail are still rejected.
          <div
            aria-hidden
            className="pointer-events-none fixed inset-0 z-40 bg-background/80 backdrop-blur-[2px] animate-in fade-in-0 duration-150"
          />
        )}

        {assignMode && (
          <>
            <TakeoverDialog assignment={assignment} />
            {/* Above the drag backdrop (z-40) and the raised rail/dock (z-50). */}
            <DragOverlay modifiers={[snapCenterToCursor]} dropAnimation={null} zIndex={60}>
              {isDragging ? <DragPill count={assignment.dragCount} /> : null}
            </DragOverlay>
          </>
        )}
      </div>
    </DndContext>
  );
}
