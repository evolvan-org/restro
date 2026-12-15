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

export const discountsAndCancellations = defineTool({
  name: 'discountsAndCancellations',
  permission: Permission.REPORT_READ,
  domain: 'sales and billing',
  description:
    'Discounts given on paid bills and bills cancelled in a date range, with the cancellation reasons.',
  inputSchema: z.object({ ...rangeInput }),
  async execute(ctx, input) {
    const range = checkRange(ctx, input);
    if (isRangeError(range)) return errorResult(range.error);
    const rid = ctx.actor.restaurantId;
    const [discounts, reasons] = await Promise.all([
      ctx.repo.discounts(rid, range),
      ctx.repo.cancellations(rid, range),
    ]);
    const cancelled = reasons.reduce((sum, row) => sum + row.count, 0);
    const cancelledValue = round2(reasons.reduce((sum, row) => sum + row.value, 0));
    const base = {
      title: 'Discounts & cancellations',
      subtitle: rangeLabel(range.from, range.to),
      interpretation: `Discounts are on bills paid in the range. Cancelled bills are counted on the local date they were cancelled (${ctx.timezone}); their value is the subtotal before GST.`,
      link: links.billing(range),
      csvName: csvName('discounts-cancellations', range),
    };
    return {
      cards: [
        kpi({ ...base, id: 'discountsAndCancellations:0' }, [
          { label: 'Discount given', value: discounts.discount, unit: 'money' },
          { label: 'Bills discounted', value: discounts.discounted, unit: 'count' },
          { label: 'Bills cancelled', value: cancelled, unit: 'count' },
          { label: 'Cancelled value', value: cancelledValue, unit: 'money' },
        ]),
        {
          ...base,
          id: 'discountsAndCancellations:1',
          title: 'Cancellation reasons',
          kind: 'table',
          columns: [
            { key: 'reason', label: 'Reason', type: 'text', sortable: true },
            { key: 'count', label: 'Count', type: 'number', sortable: true },
          ],
          rows: reasons.map((row) => ({ reason: row.reason, count: row.count })),
          footer: { reason: 'Total', count: cancelled },
        },
      ],
      followUps: [],
      summary: {
        range: { from: range.from, to: range.to },
        ...discounts,
        billsCancelled: cancelled,
        cancelledValue,
        reasons: top(reasons.map((row) => ({ label: row.reason, value: row.count }))),
      },
    };
  },
});
