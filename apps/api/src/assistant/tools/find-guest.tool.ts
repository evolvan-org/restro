import { Permission } from '@rms/permissions';
import { z } from 'zod';

import { defineTool, firstName, links, localDateTime, maskPhone } from './shared';

export const findGuest = defineTool({
  name: 'findGuest',
  permission: Permission.RESERVATION_READ,
  domain: 'reservations and guests',
  description:
    "Find guests by part of their name, or by the last 4+ digits of their phone number. Returns each guest's visits, last visit and total spend.",
  inputSchema: z.object({
    query: z
      .string()
      .trim()
      .min(2)
      .max(60)
      .describe('A name fragment, or at least 4 digits matched as the end of the phone number'),
  }),
  async execute(ctx, input) {
    const digits = input.query.replace(/\D/g, '');
    const byPhone = !/[a-z]/i.test(input.query) && digits.length >= 4;
    const rows = await ctx.repo.findGuests(
      ctx.actor.restaurantId,
      byPhone ? { phoneSuffix: digits } : { name: input.query },
    );
    const tableRows = rows.map((row) => ({
      guest: firstName(row.guestName),
      phone: maskPhone(row.phone),
      visits: row.visits,
      lastVisit: row.lastVisit ? localDateTime(row.lastVisit, ctx.timezone) : null,
      spend: row.spend,
    }));
    return {
      cards: [
        {
          id: 'findGuest:0',
          kind: 'table',
          title: 'Guests',
          subtitle: `${rows.length} match${rows.length === 1 ? '' : 'es'} for "${byPhone ? `…${digits}` : input.query}"`,
          interpretation:
            'Visits count completed or seated reservations. Spend adds net sales (before GST) of paid bills on orders linked to their reservations or QR sessions. Walk-ins without a booking or QR session aren’t linked to a guest.',
          link: links.reservations,
          csvName: `chotu-guests-${(byPhone ? digits : input.query).replace(/[^a-z0-9]+/gi, '-').toLowerCase()}`,
          columns: [
            { key: 'guest', label: 'Guest', type: 'text', sortable: true },
            { key: 'phone', label: 'Phone', type: 'text', sortable: false },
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
        matches: rows.length,
        guests: tableRows.slice(0, 10).map((row) => ({
          label: row.guest,
          visits: row.visits,
          lastVisit: row.lastVisit,
          spend: row.spend,
        })),
      },
    };
  },
});
