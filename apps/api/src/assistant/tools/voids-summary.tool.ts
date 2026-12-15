import { Permission } from '@rms/permissions';
import { z } from 'zod';

import {
  checkRange,
  csvName,
  defineTool,
  errorResult,
  isRangeError,
  kpi,
  links,
  rangeInput,
  rangeLabel,
  round2,
  top,
} from './shared';

export const voidsSummary = defineTool({
  name: 'voidsSummary',
  permission: Permission.LOSS_READ,
  domain: 'voids and loss flags',
  description:
    'Voided dishes in a date range: number of voids, items voided, their value and the reasons.',
  inputSchema: z.object({ ...rangeInput }),
  async execute(ctx, input) {
    const range = checkRange(ctx, input);
    if (isRangeError(range)) return errorResult(range.error);
    const rows = await ctx.repo.voidsByReason(ctx.actor.restaurantId, range);
    const voids = rows.reduce((sum, row) => sum + row.voids, 0);
    const items = rows.reduce((sum, row) => sum + row.items, 0);
    const value = round2(rows.reduce((sum, row) => sum + row.value, 0));
    const base = {
      title: 'Voids',
      subtitle: rangeLabel(range.from, range.to),
      interpretation: `Voids by their local time in ${ctx.timezone}. Value = voided quantity × the dish price on the order (before GST).`,
      link: links.loss,
      csvName: csvName('voids', range),
    };
    return {
      cards: [
        kpi({ ...base, id: 'voidsSummary:0' }, [
          { label: 'Voids', value: voids, unit: 'count' },
          { label: 'Items voided', value: items, unit: 'count' },
          { label: 'Value', value, unit: 'money' },
        ]),
        {
          ...base,
          id: 'voidsSummary:1',
          title: 'Voids by reason',
          kind: 'table',
          columns: [
            { key: 'reason', label: 'Reason', type: 'text', sortable: true },
            { key: 'count', label: 'Count', type: 'number', sortable: true },
            { key: 'value', label: 'Value', type: 'money', sortable: true },
          ],
          rows: rows.map((row) => ({ reason: row.reason, count: row.voids, value: row.value })),
          footer: { reason: 'Total', count: voids, value },
        },
      ],
      followUps: [],
      summary: {
        range: { from: range.from, to: range.to },
        voids,
        itemsVoided: items,
        value,
        reasons: top(rows.map((row) => ({ label: row.reason, value: row.value }))),
      },
    };
  },
});
