import { Permission } from '@rms/permissions';
import { z } from 'zod';

import { defineTool, links } from './shared';

const UNIT_LABELS: Record<string, string> = { G: 'g', ML: 'ml', UNIT: 'unit' };

export const stockLevels = defineTool({
  name: 'stockLevels',
  permission: Permission.STOCK_READ,
  domain: 'stock levels',
  description:
    'Current stock of active ingredients: everything or only items at/below their reorder level, optionally filtered by name.',
  inputSchema: z.object({
    filter: z.enum(['low', 'all']).default('low'),
    search: z.string().trim().min(1).max(60).optional().describe('Ingredient name (partial ok)'),
  }),
  async execute(ctx, input) {
    const rows = await ctx.repo.stockLevels(ctx.actor.restaurantId, {
      lowOnly: input.filter === 'low',
      search: input.search,
    });
    const low = rows.filter((row) => row.low);
    const today = ctx.today;
    return {
      cards: [
        {
          id: 'stockLevels:0',
          kind: 'table',
          title: input.filter === 'low' ? 'Low stock' : 'Stock levels',
          subtitle: `As of now${input.search ? ` · "${input.search}"` : ''} · ${rows.length} item${rows.length === 1 ? '' : 's'}`,
          interpretation:
            'Current stock of active ingredients. Low = at or below the reorder level, for items that have a reorder level set.',
          link: links.inventory,
          csvName: `chotu-stock-${input.filter}-${today}`,
          columns: [
            { key: 'item', label: 'Item', type: 'text', sortable: true },
            { key: 'stock', label: 'In stock', type: 'number', sortable: true },
            { key: 'unit', label: 'Unit', type: 'text', sortable: false },
            { key: 'reorder', label: 'Reorder level', type: 'number', sortable: true },
            { key: 'status', label: 'Status', type: 'status', sortable: true },
          ],
          rows: rows.map((row) => ({
            item: row.name,
            stock: row.stock,
            unit: row.unit ? (UNIT_LABELS[row.unit] ?? row.unit) : '—',
            reorder: row.reorderLevel,
            status: row.low ? 'Low' : 'OK',
          })),
          footer: null,
        },
      ],
      followUps: [],
      summary: {
        filter: input.filter,
        items: rows.length,
        lowItems: low.length,
        low: low.slice(0, 10).map((row) => ({
          label: row.name,
          value: row.stock,
          unit: row.unit,
          reorderLevel: row.reorderLevel,
        })),
      },
    };
  },
});
