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
} from './shared';

const METHOD_LABELS: Record<string, string> = { CASH: 'Cash', CARD: 'Card', UPI: 'UPI' };

export const paymentBreakdown = defineTool({
  name: 'paymentBreakdown',
  permission: Permission.REPORT_READ,
  domain: 'sales and billing',
  description:
    'Money collected in a date range split by payment method (cash, card, UPI), plus tips.',
  inputSchema: z.object({ ...rangeInput }),
  async execute(ctx, input) {
    const range = checkRange(ctx, input);
    if (isRangeError(range)) return errorResult(range.error);
    const rows = await ctx.repo.paymentsByMethod(ctx.actor.restaurantId, range);
    const collected = round2(rows.reduce((sum, row) => sum + row.amount, 0));
    const tips = round2(rows.reduce((sum, row) => sum + row.tips, 0));
    const bars = rows.map((row) => ({
      label: METHOD_LABELS[row.method] ?? row.method,
      value: row.amount,
    }));
    const base = {
      title: 'Payments',
      subtitle: rangeLabel(range.from, range.to),
      interpretation: `Completed payments by the local date they were taken in ${ctx.timezone}. Collected includes GST; tips are shown separately.`,
      link: links.billing(range),
      csvName: csvName('payments', range),
    };
    return {
      cards: [
        kpi({ ...base, id: 'paymentBreakdown:0' }, [
          { label: 'Collected', value: collected, unit: 'money' },
          { label: 'Tips', value: tips, unit: 'money' },
        ]),
        {
          ...base,
          id: 'paymentBreakdown:1',
          title: 'By payment method',
          kind: 'bars',
          unit: 'money',
          insight: null,
          highlightTop: 1,
          bars,
        },
      ],
      followUps: [],
      summary: { range: { from: range.from, to: range.to }, collected, tips, methods: bars },
    };
  },
});
