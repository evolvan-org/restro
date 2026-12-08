import {
  TABLE_MOVE_REASON_PRESETS,
  type TableMoveOption,
  type TableMoveParty,
  type TableMoveUnavailableReason,
} from '@rms/api-contract';

export const REASON_CHIPS = [...TABLE_MOVE_REASON_PRESETS, 'Other'] as const;
export type ReasonChip = (typeof REASON_CHIPS)[number];

const time = (iso: string): string =>
  new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

export function firstName(name: string | null | undefined): string {
  return name?.split(' ')[0] ?? '';
}

export function initials(name: string): string {
  return name
    .split(' ')
    .filter(Boolean)
    .map((part) => part[0]?.toUpperCase())
    .slice(0, 2)
    .join('');
}

/** "Sharma · 4 guests" or "Sharma ×4" style party label. */
export function partyName(party: TableMoveParty): string {
  return party.guestName ?? 'Guests';
}

export function partySummary(party: TableMoveParty): string {
  const parts = [partyName(party)];
  if (party.partySize)
    parts.push(`${party.partySize} ${party.partySize === 1 ? 'guest' : 'guests'}`);
  if (party.kind === 'BOOKED' && party.reservationAt)
    parts.push(`booked ${time(party.reservationAt)}`);
  parts.push(`now ${party.fromTable.tableNumber}, ${party.fromTable.sectionName}`);
  return parts.join(' · ');
}

/** Elapsed h:mm since the party sat down. */
export function seatedFor(seatedAt: string | null, nowMs: number): string | null {
  if (!seatedAt) return null;
  const minutes = Math.max(0, Math.floor((nowMs - new Date(seatedAt).getTime()) / 60_000));
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`;
}

const REASON_LABELS: Record<TableMoveUnavailableReason, string> = {
  OCCUPIED: 'Occupied',
  NEEDS_CLEANING: 'Needs cleaning',
  NOT_AVAILABLE: 'Not available',
  BOOKING_CLASH: 'Reserved',
  TOO_SMALL: 'Too small',
  QR_SESSION_OPEN: 'In use',
};

/** Short pill text and the one-line explanation shown beside an unavailable table. */
export function unavailableCopy(
  option: TableMoveOption,
  party: TableMoveParty,
): { label: string; detail: string } {
  const reason = option.unavailableReason ?? 'NOT_AVAILABLE';
  const label = reason === 'TOO_SMALL' ? option.status.name : REASON_LABELS[reason];
  switch (reason) {
    case 'OCCUPIED':
      return { label, detail: 'Someone is seated there' };
    case 'NEEDS_CLEANING':
      return { label, detail: 'Clean it first' };
    case 'BOOKING_CLASH': {
      const clash = option.clash;
      if (!clash) return { label, detail: 'Booking clash' };
      return {
        label: clash.status === 'SEATED' ? 'Occupied' : label,
        detail: `${clash.guestName} ×${clash.partySize} at ${time(clash.reservationAt)} overlaps`,
      };
    }
    case 'TOO_SMALL':
      return {
        label,
        detail: `Seats ${option.capacity}, party is ${party.partySize ?? '?'}`,
      };
    case 'QR_SESSION_OPEN':
      return { label, detail: 'Another guest group is ordering there' };
    default:
      return { label: option.status.name, detail: 'Not available right now' };
  }
}

/** Reason text saved on the move: chip, note, or "chip · note". */
export function toReason(chip: ReasonChip | null, note: string): string | undefined {
  const trimmed = note.trim();
  const preset = chip && chip !== 'Other' ? chip : null;
  const reason = [preset, trimmed].filter(Boolean).join(' · ');
  return reason ? reason.slice(0, 255) : undefined;
}

export type SectionGroup = { id: string; name: string; tables: TableMoveOption[] };

/** Available tables grouped by dining section in section order. */
export function groupBySection(options: TableMoveOption[]): SectionGroup[] {
  const groups = new Map<string, SectionGroup & { sortOrder: number }>();
  for (const option of options) {
    const group = groups.get(option.section.id) ?? {
      id: option.section.id,
      name: option.section.name,
      sortOrder: option.section.sortOrder,
      tables: [],
    };
    group.tables.push(option);
    groups.set(option.section.id, group);
  }
  return [...groups.values()]
    .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name))
    .map(({ id, name, tables }) => ({ id, name, tables }));
}

/** Link to the moved party's order on its new table. */
export function orderHref(toTableId: string, reservationId: string | null): string {
  return `/orders/tables/${toTableId}${reservationId ? `?reservationId=${reservationId}` : ''}`;
}
