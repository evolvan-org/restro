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
  round2,
} from './shared';

export const itemPerformance = defineTool({
  name: 'itemPerformance',
  permission: Permission.REPORT_READ,
  domain: 'menu performance',
  description:
    'Best or worst selling dishes in a date range, by quantity sold or by net sales, optionally within one menu category.',
  inputSchema: z.object({
    ...rangeInput,
    sortBy: z.enum(['quantity', 'revenue']).default('quantity'),
    direction: z.enum(['top', 'bottom']).default('top'),
    category: z
      .string()
      .trim()
      .min(1)
      .max(60)
      .optional()
      .describe('Menu category name (partial ok)'),
    limit: z.number().int().min(1).max(20).default(10),
  }),
  async execute(ctx, input) {
    const range = checkRange(ctx, input);
    if (isRangeError(range)) return errorResult(range.error);
    const all = await ctx.repo.itemSales(ctx.actor.restaurantId, range, {
      category: input.category,
      includeUnsold: input.direction === 'bottom',
    });
    const totalRevenue = all.reduce((sum, row) => sum + row.revenue, 0);
    const metric = (row: (typeof all)[number]): number =>
      input.sortBy === 'quantity' ? row.quantity : row.revenue;
    const sorted = [...all].sort((a, b) =>
      input.direction === 'top'
        ? metric(b) - metric(a) || a.name.localeCompare(b.name)
        : metric(a) - metric(b) || a.name.localeCompare(b.name),
    );
    const rows = sorted.slice(0, input.limit);
    const title = `${input.direction === 'top' ? 'Top' : 'Bottom'} dishes by ${input.sortBy === 'quantity' ? 'quantity' : 'net sales'}`;
    const subtitle = `${rangeLabel(range.from, range.to)}${input.category ? ` · ${input.category}` : ''}`;
    const base = {
      title,
      subtitle,
      interpretation:
        'Counts dishes on paid bills in the range, minus voided quantities. Net sales = sold quantity × the price on the order (before GST and bill discounts). Share is of all dish sales in the range.' +
        (input.direction === 'bottom'
          ? ' Bottom lists include active dishes that sold nothing.'
          : ''),
      link: links.menu,
      csvName: csvName(`dishes-${input.direction}-${input.sortBy}`, range),
    };
    const share = (revenue: number): number =>
      totalRevenue > 0 ? round2((revenue / totalRevenue) * 100) : 0;
    return {
      cards: [
        {
          ...base,
          id: 'itemPerformance:0',
          kind: 'bars',
          unit: input.sortBy === 'quantity' ? 'count' : 'money',
          insight: null,
          highlightTop: input.direction === 'top' ? 3 : 0,
          bars: rows.map((row) => ({ label: row.name, value: metric(row) })),
        },
        {
          ...base,
          id: 'itemPerformance:1',
          kind: 'table',
          columns: [
            { key: 'dish', label: 'Dish', type: 'text', sortable: true },
            { key: 'category', label: 'Category', type: 'text', sortable: true },
            { key: 'qty', label: 'Qty', type: 'number', sortable: true },
            { key: 'revenue', label: 'Net sales', type: 'money', sortable: true },
            { key: 'share', label: 'Share %', type: 'number', sortable: true },
          ],
          rows: rows.map((row) => ({
            dish: row.name,
            category: row.category,
            qty: row.quantity,
            revenue: row.revenue,
            share: share(row.revenue),
          })),
          footer: null,
        },
      ],
      followUps: [],
      summary: {
        range: { from: range.from, to: range.to },
        sortBy: input.sortBy,
        direction: input.direction,
        category: input.category ?? null,
        totalDishSales: round2(totalRevenue),
        rows: rows.slice(0, 10).map((row) => ({
          label: row.name,
          quantity: row.quantity,
          revenue: row.revenue,
          sharePct: share(row.revenue),
        })),
      },
    };
  },
});
