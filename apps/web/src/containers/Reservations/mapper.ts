import type { Reservation, ReservationStatus, RestaurantTable } from '@rms/api-contract';

import { tableOrderHref } from '@/lib/table-order';

export type ReservationTab = 'upcoming' | 'seated' | 'done' | 'all';

export const RESERVATION_TABS: { value: ReservationTab; label: string }[] = [
  { value: 'upcoming', label: 'Upcoming' },
  { value: 'seated', label: 'Seated' },
  { value: 'done', label: 'Done' },
  { value: 'all', label: 'All' },
];

const DONE_STATUSES: readonly ReservationStatus[] = ['COMPLETED', 'CANCELLED', 'NO_SHOW'];

/** Bookings start a new list group every 30 minutes. */
const SLOT_MINUTES = 30;

export function inTab(reservation: Reservation, tab: ReservationTab): boolean {
  switch (tab) {
    case 'upcoming':
      return reservation.status === 'BOOKED';
    case 'seated':
      return reservation.status === 'SEATED';
    case 'done':
      return DONE_STATUSES.includes(reservation.status);
    case 'all':
      return true;
  }
}

export function tabCounts(reservations: readonly Reservation[]): Record<ReservationTab, number> {
  return {
    upcoming: reservations.filter((r) => inTab(r, 'upcoming')).length,
    seated: reservations.filter((r) => inTab(r, 'seated')).length,
    done: reservations.filter((r) => inTab(r, 'done')).length,
    all: reservations.length,
  };
}

/** REST-144: past its time but still BOOKED (the server marks a no-show once the grace ends). */
export function isLate(reservation: Reservation, nowMs: number): boolean {
  return reservation.status === 'BOOKED' && new Date(reservation.reservationAt).getTime() < nowMs;
}

export function minutesLate(reservation: Reservation, nowMs: number): number {
  return Math.max(0, Math.floor((nowMs - new Date(reservation.reservationAt).getTime()) / 60_000));
}

export function isSameLocalDay(iso: string, nowMs: number): boolean {
  return new Date(iso).toDateString() === new Date(nowMs).toDateString();
}

/** Matches guest name (any case) or phone digits (spaces and symbols ignored). */
export function matchesSearch(reservation: Reservation, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  if (reservation.guest.guestName.toLowerCase().includes(q)) return true;
  const digits = q.replace(/\D/g, '');
  return digits.length > 0 && reservation.guest.phoneNumber.replace(/\D/g, '').includes(digits);
}

export type ReservationGroup = {
  key: string;
  label: string;
  /** The amber "Needs attention · running late" box. */
  attention: boolean;
  reservations: Reservation[];
};

function slotLabel(minutesOfDay: number): string {
  const date = new Date(2000, 0, 1, Math.floor(minutesOfDay / 60), minutesOfDay % 60);
  return date.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }).toUpperCase();
}

/**
 * Upcoming: late bookings first, then one group per 30-minute slot. Done: completed, then cancelled
 * and no-shows. Seated and All: one group. `reservations` must already be filtered to the tab.
 */
export function groupReservations(
  reservations: readonly Reservation[],
  tab: ReservationTab,
  nowMs: number,
): ReservationGroup[] {
  const sorted = [...reservations].sort(
    (a, b) => new Date(a.reservationAt).getTime() - new Date(b.reservationAt).getTime(),
  );
  if (sorted.length === 0) return [];

  if (tab === 'upcoming') {
    const groups: ReservationGroup[] = [];
    const late = sorted.filter((r) => isLate(r, nowMs));
    if (late.length > 0) {
      groups.push({
        key: 'late',
        label: 'Needs attention · running late',
        attention: true,
        reservations: late,
      });
    }
    const slots = new Map<number, Reservation[]>();
    for (const reservation of sorted) {
      if (isLate(reservation, nowMs)) continue;
      const at = new Date(reservation.reservationAt);
      const minutes = at.getHours() * 60 + at.getMinutes();
      const slot = Math.floor(minutes / SLOT_MINUTES) * SLOT_MINUTES;
      slots.set(slot, [...(slots.get(slot) ?? []), reservation]);
    }
    for (const [slot, rows] of slots) {
      groups.push({
        key: `slot-${slot}`,
        label: slotLabel(slot),
        attention: false,
        reservations: rows,
      });
    }
    return groups;
  }

  if (tab === 'done') {
    const completed = sorted.filter((r) => r.status === 'COMPLETED');
    const closed = sorted.filter((r) => r.status !== 'COMPLETED');
    return [
      ...(completed.length
        ? [{ key: 'completed', label: 'Completed', attention: false, reservations: completed }]
        : []),
      ...(closed.length
        ? [{ key: 'closed', label: 'Cancelled & no-show', attention: false, reservations: closed }]
        : []),
    ];
  }

  return [
    {
      key: tab,
      label: tab === 'seated' ? 'Seated now' : 'All reservations',
      attention: false,
      reservations: sorted,
    },
  ];
}

export type ReservationStats = {
  covers: number;
  toArrive: number;
  late: number;
  seatedGuests: number;
  seatedTables: number;
  freeTables: number | null;
  totalTables: number | null;
};

/** `tables`: active tables, or null when the actor can't read the floor. */
export function reservationStats(
  reservations: readonly Reservation[],
  tables: readonly Pick<RestaurantTable, 'currentStatus'>[] | null,
  nowMs: number,
): ReservationStats {
  const seated = reservations.filter((r) => r.status === 'SEATED');
  return {
    covers: reservations
      .filter((r) => r.status === 'BOOKED' || r.status === 'SEATED' || r.status === 'COMPLETED')
      .reduce((sum, r) => sum + r.partySize, 0),
    toArrive: reservations.filter((r) => r.status === 'BOOKED').length,
    late: reservations.filter((r) => isLate(r, nowMs)).length,
    seatedGuests: seated.reduce((sum, r) => sum + r.partySize, 0),
    seatedTables: seated.reduce(
      (sum, r) => sum + (r.tableId ? 1 + r.secondaryTables.length : 0),
      0,
    ),
    freeTables: tables ? tables.filter((t) => t.currentStatus.code === 'AVAILABLE').length : null,
    totalTables: tables ? tables.length : null,
  };
}

export type ReservationAbilities = {
  canWrite: boolean;
  canAssign: boolean;
  canMove: boolean;
  canReadBill: boolean;
  canStartOrder: boolean;
};

export type PrimaryAction =
  | { kind: 'assign'; label: string }
  | { kind: 'seat'; label: string; href: string; urgent: boolean }
  | { kind: 'bill'; label: string; href: string };

/** The one row action, following the flow: Assign table → Seat (Seat now when late) → View bill. */
export function primaryAction(
  reservation: Reservation,
  abilities: ReservationAbilities,
  nowMs: number,
): PrimaryAction | null {
  if (reservation.status === 'BOOKED') {
    if (!reservation.tableId) {
      return abilities.canAssign ? { kind: 'assign', label: 'Assign table' } : null;
    }
    // Opening the order seats the booking at once, so only offer it on the booking's own day.
    if (!abilities.canStartOrder || !isSameLocalDay(reservation.reservationAt, nowMs)) return null;
    const late = isLate(reservation, nowMs);
    return {
      kind: 'seat',
      label: late ? 'Seat now' : 'Seat',
      // Opening the table's order seats the booking (orders service: seatAndOccupy).
      href: tableOrderHref(reservation.tableId, { reservationId: reservation.id, start: true }),
      urgent: late,
    };
  }
  if (abilities.canReadBill && reservation.billSummary) {
    return { kind: 'bill', label: 'View bill', href: `/billing/${reservation.billSummary.id}` };
  }
  return null;
}

/** Which table action the actor gets: REST-118 move for a seated party, else (re)assign. */
export function tableAction(
  reservation: Reservation,
  abilities: ReservationAbilities,
): 'move' | 'assign' | null {
  if (reservation.status !== 'BOOKED' && reservation.status !== 'SEATED') return null;
  if (abilities.canMove && reservation.tableId) return 'move';
  return abilities.canAssign ? 'assign' : null;
}

export function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => word[0]?.toUpperCase() ?? '')
    .join('')
    .slice(0, 2);
}

/** Local-day window for the list query, `offset` days from today. */
export function dayWindow(offset: number, nowMs: number): { from: string; to: string; date: Date } {
  const start = new Date(nowMs);
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() + offset);
  const end = new Date(start);
  end.setDate(end.getDate() + 1);
  end.setMilliseconds(-1);
  return { from: start.toISOString(), to: end.toISOString(), date: start };
}

export function dayLabel(offset: number, date: Date): string {
  const label = date.toLocaleDateString('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  });
  if (offset === 0) return `Today · ${label}`;
  if (offset === 1) return `Tomorrow · ${label}`;
  if (offset === -1) return `Yesterday · ${label}`;
  return label;
}

export type StatusBadge = { label: string; className: string };

export function statusBadge(reservation: Reservation, nowMs: number): StatusBadge {
  if (isLate(reservation, nowMs)) {
    return {
      label: `Late ${minutesLate(reservation, nowMs)}m`,
      className: 'bg-amber-100 text-amber-800 dark:bg-amber-400/20 dark:text-amber-300',
    };
  }
  switch (reservation.status) {
    case 'BOOKED':
      return {
        label: 'Booked',
        className: 'bg-blue-100 text-blue-800 dark:bg-blue-400/20 dark:text-blue-300',
      };
    case 'SEATED':
      return { label: 'Seated', className: 'bg-green-600 text-white' };
    case 'COMPLETED':
      return { label: 'Completed', className: 'bg-secondary text-secondary-foreground' };
    case 'CANCELLED':
      return { label: 'Cancelled', className: 'bg-destructive/10 text-destructive' };
    case 'NO_SHOW':
      return { label: 'No-show', className: 'bg-destructive/10 text-destructive' };
  }
}
