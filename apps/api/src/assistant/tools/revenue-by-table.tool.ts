import { Permission } from '@rms/permissions';
import { z } from 'zod';

import {
  checkRange,
  csvName,
  defineTool,
  errorResult,
  isRangeError,
  links,
  NET_SALES_NOTE,
  rangeInput,
  rangeLabel,
  round2,
  top,
} from './shared';

export const revenueByTable = defineTool({
  name: 'revenueByTable',
  permission: Permission.REPORT_READ,
  domain: 'sales and billing',
  description:
    'Net sales per table or per dining section for a date range, highest first, with the top one’s share of revenue and covers.',
  inputSchema: z.object({
    ...rangeInput,
    groupBy: z.enum(['table', 'section']).default('table'),
  }),
  async execute(ctx, input) {
    const range = checkRange(ctx, input);
    if (isRangeError(range)) return errorResult(range.error);
    const rows = await ctx.repo.revenueByTable(ctx.actor.restaurantId, range, input.groupBy);
    // Table numbers repeat across sections; name the section only where it's needed.
    const counts = new Map<string, number>();
    rows.forEach((row) => counts.set(row.label, (counts.get(row.label) ?? 0) + 1));
    const bars = rows.map((row) => ({
      label:
        input.groupBy === 'table' && (counts.get(row.label) ?? 0) > 1
          ? `${row.label} (${row.section})`
          : row.label,
      value: row.net,
    }));
    const leader = rows[0];
    const insight =
      leader && leader.net > 0
        ? `${bars[0]?.label} brought ${Math.round(leader.netShare)}% of revenue from ${Math.round(leader.coverShare)}% of covers`
        : null;
    const total = round2(rows.reduce((sum, row) => sum + row.net, 0));
    return {
      cards: [
        {
          id: 'revenueByTable:0',
          kind: 'bars',
          title: input.groupBy === 'table' ? 'Revenue by table' : 'Revenue by section',
          subtitle: rangeLabel(range.from, range.to),
          interpretation: `${NET_SALES_NOTE} Each bill counts for the table its order ended on (after any table moves). Covers use the order’s guest count, else the booking’s party size.`,
          link: links.billing(range),
          csvName: csvName(`revenue-by-${input.groupBy}`, range),
          unit: 'money',
          insight,
          highlightTop: 1,
          bars,
        },
      ],
      followUps: ['and last month?'],
      summary: {
        range: { from: range.from, to: range.to },
        groupBy: input.groupBy,
        totalNetSales: total,
        insight,
        rows: top(bars),
      },
    };
  },
});
