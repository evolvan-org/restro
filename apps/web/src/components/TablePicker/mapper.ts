import type { Reservation, RestaurantTable } from '@rms/api-contract';
import { formatTableLabel, hasOverlap, RESERVATION_DURATION_MINUTES } from '@rms/shared';

export type PickerTable = Pick<
  RestaurantTable,
  'id' | 'tableNumber' | 'capacity' | 'section' | 'currentStatus' | 'mergeGroup'
>;
type TableSummary = Pick<PickerTable, 'id' | 'tableNumber' | 'capacity'>;

/** Primary table (holds the order) plus the tables merged with it (REST-117). */
export type TableSelection = { tableId: string; secondaryTableIds: string[] };

/** Whether a table can be picked, and the short note under its number. */
export type ChipAvailability = { selectable: boolean; note: string };

export const EMPTY_SELECTION: TableSelection = { tableId: '', secondaryTableIds: [] };

export function selectedTableIds(selection: TableSelection): string[] {
  return selection.tableId ? [selection.tableId, ...selection.secondaryTableIds] : [];
}

export function groupTablesBySection(
  tables: readonly PickerTable[],
): { id: string; name: string; tables: PickerTable[] }[] {
  const sections = new Map<string, { id: string; name: string; tables: PickerTable[] }>();
  for (const table of tables) {
    const section = sections.get(table.section.id) ?? { ...table.section, tables: [] };
    section.tables.push(table);
    sections.set(table.section.id, section);
  }
  return [...sections.values()].map((section) => ({
    ...section,
    tables: [...section.tables].sort((a, b) =>
      a.tableNumber.localeCompare(b.tableNumber, undefined, { numeric: true }),
    ),
  }));
}

/** Picking the primary of a "Merge only" group brings its linked tables along. */
function startSelection(table: PickerTable): TableSelection {
  const group = table.mergeGroup;
  if (group?.kind === 'ACTIVE' && group.primaryTableId === table.id) {
    return { tableId: table.id, secondaryTableIds: group.tables.slice(1).map((t) => t.id) };
  }
  return { tableId: table.id, secondaryTableIds: [] };
}

export function toggleTable(
  selection: TableSelection,
  table: PickerTable,
  combine: boolean,
): TableSelection {
  const ids = selectedTableIds(selection);
  if (ids.includes(table.id)) {
    if (!combine) return EMPTY_SELECTION;
    const rest = ids.filter((id) => id !== table.id);
    return { tableId: rest[0] ?? '', secondaryTableIds: rest.slice(1) };
  }
  if (!combine || ids.length === 0) return startSelection(table);
  return { ...selection, secondaryTableIds: [...selection.secondaryTableIds, table.id] };
}

export function makePrimary(selection: TableSelection, tableId: string): TableSelection {
  const ids = selectedTableIds(selection);
  if (!ids.includes(tableId)) return selection;
  return { tableId, secondaryTableIds: ids.filter((id) => id !== tableId) };
}

export function seatSummary(
  ids: readonly string[],
  tables: readonly TableSummary[],
  partySize: number,
): { seats: number; fits: boolean; shortBy: number; spare: number; label: string } {
  const picked = ids
    .map((id) => tables.find((table) => table.id === id))
    .filter((table): table is TableSummary => table !== undefined);
  const seats = picked.reduce((sum, table) => sum + table.capacity, 0);
  return {
    seats,
    fits: seats >= partySize,
    shortBy: Math.max(0, partySize - seats),
    spare: Math.max(0, seats - partySize),
    label: `${picked.map((table) => `${table.tableNumber} (${table.capacity})`).join(' + ')} = ${seats} seats`,
  };
}

export function selectionLabel(ids: readonly string[], tables: readonly TableSummary[]): string {
  const numbers = ids.map((id) => tables.find((table) => table.id === id)?.tableNumber ?? '');
  return formatTableLabel(numbers[0] ?? '', numbers.slice(1));
}

/** Seat now: the table must be Available and not linked to another table's group. */
export function walkInAvailability(table: PickerTable): ChipAvailability {
  const group = table.mergeGroup;
  if (group?.kind === 'ACTIVE' && group.primaryTableId !== table.id) {
    const primary = group.tables[0]?.tableNumber ?? '';
    return { selectable: false, note: `Linked · ${primary}` };
  }
  return table.currentStatus.code === 'AVAILABLE'
    ? { selectable: true, note: 'Available' }
    : { selectable: false, note: table.currentStatus.name };
}

function formatTime(date: Date): string {
  return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

/**
 * Free for a booking at `at`: no other active booking holds the table within the 90-minute hold.
 * `reservations` should cover `at` ± 90 minutes.
 */
export function slotAvailability(
  table: PickerTable,
  reservations: readonly Reservation[],
  at: Date,
  excludeReservationId?: string,
): ChipAvailability {
  const clash = reservations.find(
    (reservation) =>
      reservation.id !== excludeReservationId &&
      (reservation.status === 'BOOKED' || reservation.status === 'SEATED') &&
      (reservation.tableId === table.id ||
        reservation.secondaryTables.some((secondary) => secondary.id === table.id)) &&
      hasOverlap(at, new Date(reservation.reservationAt)),
  );
  if (clash) {
    return {
      selectable: false,
      note: `${clash.guest.guestName} ${formatTime(new Date(clash.reservationAt))} · overlaps`,
    };
  }
  const freeUntil = new Date(at.getTime() + RESERVATION_DURATION_MINUTES * 60_000);
  return { selectable: true, note: `Free to ${formatTime(freeUntil)}` };
}

/** `at` ± the hold, for loading the bookings that could clash with a slot. */
export function slotWindow(at: Date): { from: string; to: string } {
  const holdMs = RESERVATION_DURATION_MINUTES * 60_000;
  return {
    from: new Date(at.getTime() - holdMs).toISOString(),
    to: new Date(at.getTime() + holdMs).toISOString(),
  };
}
