import { Prisma } from '@rms/db';
import { Permission } from '@rms/permissions';
import { z } from 'zod';

import { type Dataset, type DatasetInput, defineDataset, type Fact } from '../dataset';
import {
  csvName,
  firstName,
  kpi,
  links,
  localDateTime,
  maskPhone,
  rangeLabel,
  type ToolResult,
} from '../shared';
import { escapeLike, inList, inRange, NAMES } from '../sql';

const STATUSES = ['BOOKED', 'SEATED', 'COMPLETED', 'CANCELLED', 'NO_SHOW'] as const;
const STATUS_LABELS: Record<string, string> = {
  BOOKED: 'Booked',
  SEATED: 'Seated',
  COMPLETED: 'Completed',
  CANCELLED: 'Cancelled',
  NO_SHOW: 'No-show',
};
const LIST_ROWS = 200;

const column = (input: DatasetInput): string =>
  input.dateField === 'created' ? 'r.created_at' : 'r.reservation_at';

const bookings: Fact = {
  from: () => Prisma.sql`reservations r
    JOIN guests g ON g.id = r.guest_id AND g.restaurant_id = r.restaurant_id
    LEFT JOIN restaurant_tables t ON t.id = r.table_id
    LEFT JOIN dining_sections s ON s.id = t.section_id
    LEFT JOIN users bb ON bb.id = r.created_by_user_id`,
  where: (rid, range, input) =>
    Prisma.sql`r.restaurant_id = ${rid}::uuid AND ${inRange(column(input), range!)}`,
  time: (input) => ({ column: column(input), kind: 'instant' }),
  restaurantColumn: 'r.restaurant_id',
  dimensions: ['status', 'partySize', 'table', 'section', 'bookedBy'],
  filters: ['status', 'minPartySize', 'table', 'section', 'guest'],
  timeNote: (tz, input) =>
    input.dateField === 'created'
      ? `Bookings by the local time they were made (${tz}), not the visit date.`
      : `Bookings by the local visit date and time (${tz}).`,
  measures: {
    bookings: { label: 'Bookings', unit: 'count', additive: true, sql: Prisma.sql`COUNT(*)` },
    covers: {
      label: 'Covers',
      unit: 'count',
      additive: true,
      sql: Prisma.sql`COALESCE(SUM(r.party_size), 0)`,
      note: 'Covers = party sizes booked.',
    },
    noShows: {
      label: 'No-shows',
      unit: 'count',
      additive: true,
      sql: Prisma.sql`COUNT(*) FILTER (WHERE r.status = 'NO_SHOW')`,
    },
    cancelled: {
      label: 'Cancelled',
      unit: 'count',
      additive: true,
      sql: Prisma.sql`COUNT(*) FILTER (WHERE r.status = 'CANCELLED')`,
    },
    noShowRate: {
      label: 'No-show rate',
      unit: 'percent',
      additive: false,
      sql: Prisma.sql`COUNT(*) FILTER (WHERE r.status = 'NO_SHOW')::numeric * 100
        / NULLIF(COUNT(*) FILTER (WHERE r.status IN ('COMPLETED', 'SEATED', 'NO_SHOW')), 0)`,
      note: 'No-show rate = no-shows ÷ bookings that were due and not cancelled (completed, seated or no-show).',
    },
    avgParty: {
      label: 'Avg party',
      unit: 'count',
      additive: false,
      sql: Prisma.sql`AVG(r.party_size)`,
    },
  },
};

type Args = Parameters<NonNullable<Dataset['list']>>;

async function list(...[ctx, range, input, filters, helpers]: Args): Promise<ToolResult> {
  const r = range!;
  const order = Prisma.raw(`${column(input)} ${input.sort === 'bottom' ? 'ASC' : 'DESC'}`);
  const rows = await ctx.repo.query<{
    guestName: string;
    phone: string;
    partySize: number;
    reservationAt: Date;
    createdAt: Date;
    tableNumber: string | null;
    status: string;
  }>(Prisma.sql`
    SELECT g.guest_name AS "guestName", g.phone_number AS phone, r.party_size AS "partySize",
      r.reservation_at AS "reservationAt", r.created_at AS "createdAt",
      t.table_number AS "tableNumber", r.status::text AS status
    FROM ${bookings.from(ctx.actor.restaurantId)}
    WHERE ${helpers.whereFor(bookings, r)}
    ORDER BY ${order}
    LIMIT ${LIST_ROWS}`);
  const tableRows = rows.map((row) => ({
    guest: firstName(row.guestName),
    phone: maskPhone(row.phone),
    party: row.partySize,
    when: localDateTime(row.reservationAt, ctx.timezone),
    booked: localDateTime(row.createdAt, ctx.timezone),
    table: row.tableNumber ?? '—',
    status: STATUS_LABELS[row.status] ?? row.status,
  }));
  const applied = Object.entries(filters.applied)
    .map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(', ') : String(v)}`)
    .join('; ');
  const base = {
    title: 'Reservations',
    subtitle: [rangeLabel(r.from, r.to), applied].filter(Boolean).join(' · '),
    interpretation: `${bookings.timeNote(ctx.timezone, input)} Guests show by first name with a masked phone number.`,
    link: links.reservations,
    csvName: csvName('reservations-list', r),
  };
  return {
    cards: [
      kpi({ ...base, id: 'reservations:0' }, [
        { label: 'Bookings', value: rows.length, unit: 'count' },
        { label: 'Covers', value: rows.reduce((s, row) => s + row.partySize, 0), unit: 'count' },
      ]),
      {
        ...base,
        id: 'reservations:list',
        subtitle: `${base.subtitle}${rows.length === LIST_ROWS ? ` · ${LIST_ROWS} shown` : ''}`,
        kind: 'table',
        columns: [
          { key: 'guest', label: 'Guest', type: 'text', sortable: true },
          { key: 'phone', label: 'Phone', type: 'text', sortable: false },
          { key: 'party', label: 'Party', type: 'number', sortable: true },
          { key: 'when', label: 'Visit', type: 'datetime', sortable: true },
          { key: 'booked', label: 'Booked on', type: 'datetime', sortable: true },
          { key: 'table', label: 'Table', type: 'text', sortable: true },
          { key: 'status', label: 'Status', type: 'status', sortable: true },
        ],
        rows: tableRows,
        footer: null,
      },
    ],
    followUps: [],
    summary: {
      dataset: 'reservations',
      mode: 'list',
      dateField: input.dateField ?? 'visit',
      range: { from: r.from, to: r.to },
      ...(Object.keys(filters.applied).length ? { filters: filters.applied } : {}),
      bookings: rows.length,
      rows: tableRows.slice(0, 10).map((row) => ({
        label: row.guest,
        party: row.party,
        visit: row.when,
        status: row.status,
      })),
    },
  };
}

/** Guests ranked by bookings in the range, with their visits and spend (first names, masked phones). */
async function byGuest(...[ctx, range, input, filters, helpers]: Args): Promise<ToolResult | null> {
  if (input.groupBy !== 'guest' || !range) return null;
  const r = range;
  const rid = ctx.actor.restaurantId;
  const direction = Prisma.raw(input.sort === 'bottom' ? 'ASC' : 'DESC');
  const rows = await ctx.repo.query<{
    guestName: string;
    phone: string;
    bookings: number;
    covers: number;
    visits: number;
    lastVisit: Date | null;
    spend: number;
  }>(Prisma.sql`
    WITH booked AS (
      SELECT r.id, r.guest_id, r.party_size, r.status, r.reservation_at
      FROM ${bookings.from(rid)}
      WHERE ${helpers.whereFor(bookings, r)}
    ),
    spend AS (
      SELECT bk.guest_id, SUM(b.subtotal - b.discount_amount) AS spend
      FROM booked bk
      JOIN orders o ON o.reservation_id = bk.id AND o.restaurant_id = ${rid}::uuid
      JOIN bills b ON b.order_id = o.id AND b.restaurant_id = o.restaurant_id AND b.status = 'PAID'
      GROUP BY bk.guest_id
    )
    SELECT g.guest_name AS "guestName", g.phone_number AS phone,
      COUNT(*)::int AS bookings, SUM(bk.party_size)::int AS covers,
      COUNT(*) FILTER (WHERE bk.status IN ('COMPLETED', 'SEATED'))::int AS visits,
      MAX(bk.reservation_at) FILTER (WHERE bk.status IN ('COMPLETED', 'SEATED')) AS "lastVisit",
      ROUND(COALESCE(MAX(sp.spend), 0), 2)::float8 AS spend
    FROM booked bk
    JOIN guests g ON g.id = bk.guest_id
    LEFT JOIN spend sp ON sp.guest_id = bk.guest_id
    GROUP BY g.id, g.guest_name, g.phone_number
    ORDER BY bookings ${direction}, spend ${direction}, g.guest_name
    LIMIT ${input.limit}`);
  const tableRows = rows.map((row) => ({
    guest: firstName(row.guestName),
    phone: maskPhone(row.phone),
    bookings: row.bookings,
    visits: row.visits,
    lastVisit: row.lastVisit ? localDateTime(row.lastVisit, ctx.timezone) : null,
    spend: row.spend,
  }));
  return {
    cards: [
      {
        id: 'reservations:guests',
        kind: 'table',
        title: 'Guests',
        subtitle: `${rangeLabel(r.from, r.to)} · ${rows.length} guest${rows.length === 1 ? '' : 's'}`,
        interpretation: `${bookings.timeNote(ctx.timezone, input)} Visits = completed or seated bookings. Spend = net sales (before GST) of paid bills on those bookings’ orders. Walk-ins without a booking aren’t linked to a guest.`,
        link: links.reservations,
        csvName: csvName('reservations-guests', r),
        columns: [
          { key: 'guest', label: 'Guest', type: 'text', sortable: true },
          { key: 'phone', label: 'Phone', type: 'text', sortable: false },
          { key: 'bookings', label: 'Bookings', type: 'number', sortable: true },
          { key: 'visits', label: 'Visits', type: 'number', sortable: true },
          { key: 'lastVisit', label: 'Last visit', type: 'datetime', sortable: true },
          { key: 'spend', label: 'Spend', type: 'money', sortable: true },
        ],
        rows: tableRows,
        footer: null,
      },
    ],
    followUps: [],
    summary: {
      dataset: 'reservations',
      groupBy: 'guest',
      range: { from: r.from, to: r.to },
      ...(Object.keys(filters.applied).length ? { filters: filters.applied } : {}),
      guests: tableRows.slice(0, 10).map((row) => ({
        label: row.guest,
        bookings: row.bookings,
        visits: row.visits,
        lastVisit: row.lastVisit,
        spend: row.spend,
      })),
    },
  };
}

export const reservations = defineDataset({
  name: 'reservations',
  title: 'Reservations',
  permission: Permission.RESERVATION_READ,
  domain: 'reservations and guests',
  description:
    'Bookings: count, covers, no-shows, cancelled, no-show rate, avg party. By visit date (default) or the date the booking was made (dateField "created"). Group by status, party size, table, section, who booked, guest (first name, masked phone, visits, spend) or time. Filter by a guest’s name or last 4+ phone digits. Use mode "list" for individual bookings.',
  link: () => links.reservations,
  facts: [bookings],
  defaultMeasures: ['bookings', 'covers'],
  extraInput: {
    dateField: z
      .enum(['visit', 'created'])
      .default('visit')
      .describe('visit = when the guest comes; created = when the booking was made'),
  },
  dimensions: {
    status: {
      label: 'Status',
      key: Prisma.sql`r.status::text`,
      labels: STATUS_LABELS,
      order: 'fixed',
      fixedOrder: STATUSES,
    },
    partySize: { label: 'Party size', key: Prisma.sql`r.party_size::text`, order: 'numeric' },
    table: { label: 'Table', key: Prisma.sql`t.table_number`, nullLabel: 'No table' },
    section: { label: 'Section', key: Prisma.sql`s.name`, nullLabel: 'No section' },
    bookedBy: { label: 'Booked by', key: Prisma.sql`bb.name`, nullLabel: 'Unknown' },
    // Handled by byGuest: never grouped (or sent to the model) by full name.
    guest: { label: 'Guest', key: Prisma.sql`NULL` },
  },
  filters: {
    status: {
      kind: 'values',
      describe: 'Booking statuses',
      values: STATUSES,
      condition: (values) => Prisma.sql`r.status::text IN (${Prisma.join(values)})`,
    },
    minPartySize: {
      kind: 'number',
      describe: 'Smallest party size to include',
      min: 1,
      condition: (value) => Prisma.sql`r.party_size >= ${value}`,
    },
    table: {
      kind: 'name',
      describe: 'Table number',
      candidates: NAMES.tables,
      condition: inList(Prisma.sql`t.table_number`),
    },
    section: {
      kind: 'name',
      describe: 'Dining section',
      candidates: NAMES.sections,
      condition: inList(Prisma.sql`s.name`),
    },
    guest: {
      kind: 'text',
      describe: 'Part of the guest’s name, or the last 4+ digits of their phone',
      condition: (value) => {
        const digits = value.replace(/\D/g, '');
        return !/[a-z]/i.test(value) && digits.length >= 4
          ? Prisma.sql`regexp_replace(g.phone_number, '\\D', '', 'g') LIKE ${`%${digits}`}`
          : Prisma.sql`g.guest_name ILIKE ${`%${escapeLike(value)}%`}`;
      },
    },
  },
  custom: byGuest,
  list,
  followUps: ['and last month?'],
});
