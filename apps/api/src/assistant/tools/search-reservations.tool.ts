import { Permission } from '@rms/permissions';
import { z } from 'zod';

import {
  checkRange,
  csvName,
  dayLabel,
  defineTool,
  errorResult,
  firstName,
  isRangeError,
  kpi,
  links,
  localDateTime,
  maskPhone,
  rangeInput,
  rangeLabel,
} from './shared';

const ROW_LIMIT = 200;
const STATUSES = ['BOOKED', 'SEATED', 'COMPLETED', 'CANCELLED', 'NO_SHOW'] as const;

export const searchReservations = defineTool({
  name: 'searchReservations',
  permission: Permission.RESERVATION_READ,
  domain: 'reservations and guests',
  description:
    'List reservations in a date range, either by the day they were created (booked) or by the visit date. Returns counts (bookings, covers, no-shows, cancelled) and the bookings.',
  inputSchema: z.object({
    dateField: z
      .enum(['created', 'visit'])
      .describe('"created" = when the booking was made; "visit" = the date the guest comes'),
    ...rangeInput,
    status: z.array(z.enum(STATUSES)).optional().describe('Only these statuses'),
    minPartySize: z.number().int().min(1).optional().describe('Only parties at least this big'),
  }),
  async execute(ctx, input) {
    const range = checkRange(ctx, input);
    if (isRangeError(range)) return errorResult(range.error);
    const rid = ctx.actor.restaurantId;
    const filter = {
      dateField: input.dateField,
      statuses: input.status,
      minPartySize: input.minPartySize,
    };
    const [totals, rows] = await Promise.all([
      ctx.repo.reservationTotals(rid, range, filter),
      ctx.repo.reservationRows(rid, range, filter, ROW_LIMIT),
    ]);
    const when = `${input.dateField === 'created' ? 'Created' : 'Visiting'} ${rangeLabel(range.from, range.to)}`;
    const shown =
      totals.bookings > ROW_LIMIT ? ` · showing ${ROW_LIMIT} of ${totals.bookings}` : '';
    const interpretation =
      input.dateField === 'created'
        ? `Bookings whose created date (in ${ctx.timezone}) falls in the range, whatever their visit date. Covers add up party sizes.`
        : `Bookings whose visit date (in ${ctx.timezone}) falls in the range. Covers add up party sizes.`;
    const base = {
      title: 'Reservations',
      subtitle: when,
      interpretation,
      link: links.reservations,
      csvName: csvName(`reservations-${input.dateField}`, range),
    };
    const tableRows = rows.map((row) => ({
      guest: firstName(row.guestName),
      phone: maskPhone(row.phone),
      party: row.partySize,
      visit: localDateTime(row.reservationAt, ctx.timezone),
      table: row.tableNumber ?? '—',
      status: row.status,
    }));
    return {
      cards: [
        kpi({ ...base, id: 'searchReservations:0' }, [
          { label: 'Bookings', value: totals.bookings, unit: 'count' },
          { label: 'Covers', value: totals.covers, unit: 'count' },
          { label: 'No-shows', value: totals.noShows, unit: 'count' },
          { label: 'Cancelled', value: totals.cancelled, unit: 'count' },
        ]),
        {
          ...base,
          id: 'searchReservations:1',
          subtitle: `${when}${shown}`,
          kind: 'table',
          columns: [
            { key: 'guest', label: 'Guest', type: 'text', sortable: true },
            { key: 'phone', label: 'Phone', type: 'text', sortable: false },
            { key: 'party', label: 'Party', type: 'number', sortable: true },
            { key: 'visit', label: 'Visit', type: 'datetime', sortable: true },
            { key: 'table', label: 'Table', type: 'text', sortable: true },
            { key: 'status', label: 'Status', type: 'status', sortable: true },
          ],
          rows: tableRows,
          footer: null,
        },
      ],
      followUps: ['and last month?'],
      summary: {
        dateField: input.dateField,
        range: { from: range.from, to: range.to },
        ...totals,
        firstRows: tableRows.slice(0, 10).map((row) => ({
          label: `${row.guest}, ${dayLabel(row.visit.slice(0, 10))} ${row.visit.slice(11)}`,
          value: row.party,
          status: row.status,
        })),
      },
    };
  },
});
