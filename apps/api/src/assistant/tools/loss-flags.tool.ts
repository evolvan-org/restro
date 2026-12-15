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

const KIND_LABELS: Record<string, string> = {
  VOID_AFTER_COOKING: 'Void after cooking',
  REPEATED_VOIDS: 'Repeated voids',
  BILL_CANCELLED_AFTER_COOKING: 'Bill cancelled after cooking',
  LARGE_DISCOUNT: 'Large discount',
};
const STATUS_LABELS: Record<string, string> = { NEW: 'New', SEEN: 'Seen', DISMISSED: 'Dismissed' };

export const lossFlags = defineTool({
  name: 'lossFlags',
  permission: Permission.LOSS_READ,
  domain: 'voids and loss flags',
  description:
    'Loss Detective live flags in a date range (voids after cooking, repeated voids, bills cancelled after cooking, large discounts).',
  inputSchema: z.object({
    ...rangeInput,
    status: z.array(z.enum(['NEW', 'SEEN', 'DISMISSED'])).optional(),
  }),
  async execute(ctx, input) {
    const range = checkRange(ctx, input);
    if (isRangeError(range)) return errorResult(range.error);
    const rows = await ctx.repo.lossFlags(ctx.actor.restaurantId, range, input.status);
    const byKind = new Map<string, number>();
    rows.forEach((row) => byKind.set(row.kind, (byKind.get(row.kind) ?? 0) + 1));
    return {
      cards: [
        {
          id: 'lossFlags:0',
          kind: 'table',
          title: 'Loss flags',
          subtitle: `${rangeLabel(range.from, range.to)} · ${rows.length} flag${rows.length === 1 ? '' : 's'}${rows.length === 100 ? ' (newest 100)' : ''}`,
          interpretation: `Live flags raised by Loss Detective, by their local day in ${ctx.timezone}.`,
          link: links.loss,
          csvName: csvName('loss-flags', range),
          columns: [
            { key: 'day', label: 'Day', type: 'text', sortable: true },
            { key: 'kind', label: 'Kind', type: 'text', sortable: true },
            { key: 'title', label: 'Title', type: 'text', sortable: false },
            { key: 'status', label: 'Status', type: 'status', sortable: true },
          ],
          rows: rows.map((row) => ({
            day: row.day,
            kind: KIND_LABELS[row.kind] ?? row.kind,
            title: row.title,
            status: STATUS_LABELS[row.status] ?? row.status,
          })),
          footer: null,
        },
      ],
      followUps: [],
      summary: {
        range: { from: range.from, to: range.to },
        flags: rows.length,
        byKind: [...byKind].map(([kind, count]) => ({
          label: KIND_LABELS[kind] ?? kind,
          value: count,
        })),
        newest: rows
          .slice(0, 10)
          .map((row) => ({ label: row.title, day: row.day, status: row.status })),
      },
    };
  },
});
