import { Permission } from '@rms/permissions';
import { z } from 'zod';

import {
  checkRange,
  csvName,
  defineTool,
  errorResult,
  isRangeError,
  links,
  rangeInput,
  rangeLabel,
} from './shared';

export const reorderInsights = defineTool({
  name: 'reorderInsights',
  permission: Permission.REPORT_READ,
  domain: 'menu performance',
  description:
    'Which dishes get re-ordered: top sellers, dishes ordered again in the same visit (a later round), and dishes the same guest ordered on 2+ visits.',
  inputSchema: z.object({
    ...rangeInput,
    limit: z.number().int().min(1).max(10).default(8),
  }),
  async execute(ctx, input) {
    const range = checkRange(ctx, input);
    if (isRangeError(range)) return errorResult(range.error);
    const rid = ctx.actor.restaurantId;
    const [sales, again, repeat] = await Promise.all([
      ctx.repo.itemSales(rid, range, { includeUnsold: false }),
      ctx.repo.againSameVisit(rid, range, input.limit),
      ctx.repo.repeatGuests(rid, range, input.limit),
    ]);
    const topSellers = [...sales]
      .sort((a, b) => b.quantity - a.quantity || a.name.localeCompare(b.name))
      .slice(0, input.limit)
      .map((row) => ({ label: row.name, value: row.quantity }));
    const againBars = again.map((row) => ({ label: row.name, value: row.pct }));
    const repeatBars = repeat.map((row) => ({ label: row.name, value: row.guests }));
    return {
      cards: [
        {
          id: 'reorderInsights:0',
          kind: 'tabs',
          title: 'Re-ordered dishes',
          subtitle: rangeLabel(range.from, range.to),
          interpretation:
            'Top sellers = quantity sold on paid bills (minus voids). Again same visit = of paid visits with 2+ kitchen tickets that had the dish, the share where it was on 2 or more tickets (one ticket with quantity 2 doesn’t count). Repeat by same guest = guests who had it on 2+ paid visits.',
          link: links.menu,
          csvName: csvName('reordered-dishes', range),
          tabs: [
            {
              label: 'Top sellers',
              hint: 'Units sold',
              note: null,
              unit: 'count',
              bars: topSellers,
            },
            {
              label: 'Again same visit',
              hint: 'Share of multi-round visits with a repeat order',
              note: null,
              unit: 'percent',
              bars: againBars,
            },
            {
              label: 'Repeat by same guest',
              hint: 'Guests who ordered it on 2+ visits',
              note: "Only reservation & QR guests are identifiable, so anonymous walk-ins aren't counted.",
              unit: 'count',
              bars: repeatBars,
            },
          ],
        },
      ],
      followUps: [],
      summary: {
        range: { from: range.from, to: range.to },
        topSellers,
        againSameVisitPct: again.map((row) => ({
          label: row.name,
          value: row.pct,
          visits: row.orders,
        })),
        repeatGuests: repeatBars,
      },
    };
  },
});
