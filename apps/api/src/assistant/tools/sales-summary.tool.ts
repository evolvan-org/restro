import type { AssistantCard } from '@rms/api-contract';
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
  NET_SALES_NOTE,
  rangeInput,
  rangeLabel,
  round2,
  timeSeries,
  top,
  WEEKDAYS,
} from './shared';

export const salesSummary = defineTool({
  name: 'salesSummary',
  permission: Permission.REPORT_READ,
  domain: 'sales and billing',
  description:
    'Sales (revenue) for a date range: net sales, sales incl. GST, number of paid bills and average bill, grouped by day, week, month, weekday, hour or service period.',
  inputSchema: z.object({
    ...rangeInput,
    groupBy: z.enum(['day', 'week', 'month', 'weekday', 'hour', 'servicePeriod']),
  }),
  async execute(ctx, input) {
    const range = checkRange(ctx, input);
    if (isRangeError(range)) return errorResult(range.error);
    const rid = ctx.actor.restaurantId;
    const totals = await ctx.repo.salesTotals(rid, range);
    const avg = totals.bills > 0 ? round2(totals.net / totals.bills) : null;
    const base = {
      title: 'Sales',
      subtitle: rangeLabel(range.from, range.to),
      interpretation: `${NET_SALES_NOTE} Avg bill = net sales ÷ paid bills. Days are calendar days in ${ctx.timezone}.`,
      link: links.billing(range),
      csvName: csvName(`sales-${input.groupBy}`, range),
    };
    let chart: AssistantCard;
    let rows: { label: string; value: number }[];
    if (input.groupBy === 'day' || input.groupBy === 'week' || input.groupBy === 'month') {
      const series = timeSeries(await ctx.repo.salesByDay(rid, range), range, input.groupBy);
      rows = series.points;
      chart = {
        ...base,
        id: 'salesSummary:1',
        title: `Net sales per ${series.grain}`,
        kind: 'line',
        unit: 'money',
        points: series.points,
      };
    } else {
      const groups = await ctx.repo.salesGroups(rid, range, input.groupBy);
      const value = (key: string): number => groups.find((g) => g.key === key)?.value ?? 0;
      rows =
        input.groupBy === 'weekday'
          ? WEEKDAYS.map((label, i) => ({ label, value: value(String(i + 1)) }))
          : input.groupBy === 'hour'
            ? groups
                .map((g) => Number(g.key))
                .sort((a, b) => a - b)
                .map((hour) => ({
                  label: `${String(hour).padStart(2, '0')}:00`,
                  value: value(String(hour)),
                }))
            : [...groups]
                .sort((a, b) => b.value - a.value)
                .map((g) => ({ label: g.key, value: g.value }));
      chart = {
        ...base,
        id: 'salesSummary:1',
        title: `Net sales by ${input.groupBy === 'servicePeriod' ? 'service period' : input.groupBy}`,
        kind: 'bars',
        unit: 'money',
        insight: null,
        highlightTop: 1,
        bars: rows.slice(0, 30),
      };
    }
    return {
      cards: [
        kpi({ ...base, id: 'salesSummary:0' }, [
          { label: 'Net sales', value: totals.net, unit: 'money', hint: 'Before GST' },
          { label: 'Incl. GST', value: totals.gross, unit: 'money' },
          { label: 'Bills', value: totals.bills, unit: 'count' },
          { label: 'Avg bill', value: avg, unit: 'money' },
        ]),
        chart,
      ],
      followUps: ['and last month?'],
      summary: {
        range: { from: range.from, to: range.to },
        netSales: totals.net,
        inclGst: totals.gross,
        bills: totals.bills,
        avgBill: avg,
        groupBy: input.groupBy,
        groups: top([...rows].sort((a, b) => b.value - a.value)),
      },
    };
  },
});
