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
  previousRange,
  rangeInput,
  rangeLabel,
  round2,
  timeSeries,
} from './shared';

const UNIT_LABELS: Record<string, string> = { G: 'g', KG: 'kg', ML: 'ml', L: 'L', UNIT: 'unit' };

export const wasteSummary = defineTool({
  name: 'wasteSummary',
  permission: Permission.WASTE_READ,
  domain: 'waste',
  description:
    'Food waste in a date range: value wasted, entries, change vs the previous period of the same length, the daily trend and the most wasted items.',
  inputSchema: z.object({ ...rangeInput }),
  async execute(ctx, input) {
    const range = checkRange(ctx, input);
    if (isRangeError(range)) return errorResult(range.error);
    const rid = ctx.actor.restaurantId;
    const previous = previousRange(range);
    const [totals, before, daily, items] = await Promise.all([
      ctx.repo.wasteTotals(rid, range),
      ctx.repo.wasteTotals(rid, previous),
      ctx.repo.wasteByDay(rid, range),
      ctx.repo.wasteByItem(rid, range),
    ]);
    const change =
      before.cost > 0 ? round2(((totals.cost - before.cost) / before.cost) * 100) : null;
    const series = timeSeries(daily, range, 'day');
    const head = items.slice(0, 10);
    const rest = items.slice(10);
    const rows: Record<string, string | number | null>[] = head.map((row) => ({
      item: row.item,
      qty: `${row.quantity} ${row.unit ? (UNIT_LABELS[row.unit] ?? row.unit) : ''}`.trim(),
      value: row.cost,
    }));
    if (rest.length) {
      rows.push({
        item: `Everything else (${rest.length})`,
        qty: null,
        value: round2(rest.reduce((sum, row) => sum + row.cost, 0)),
      });
    }
    const base = {
      title: 'Waste',
      subtitle: rangeLabel(range.from, range.to),
      interpretation: `Waste value is the cost stored on each entry when it was logged, by the entry's local day. Disputed entries are left out. "vs previous" compares with ${rangeLabel(previous.from, previous.to)}.`,
      link: links.waste,
      csvName: csvName('waste', range),
    };
    return {
      cards: [
        kpi({ ...base, id: 'wasteSummary:0' }, [
          { label: 'Wasted', value: totals.cost, unit: 'money' },
          { label: 'Entries', value: totals.entries, unit: 'count' },
          {
            label: 'vs previous period',
            value: change,
            unit: 'percent',
            hint: change === null ? 'No waste logged in the previous period' : null,
          },
        ]),
        {
          ...base,
          id: 'wasteSummary:1',
          title: series.grain === 'day' ? 'Waste per day' : 'Waste per week',
          kind: 'line',
          unit: 'money',
          points: series.points,
        },
        {
          ...base,
          id: 'wasteSummary:2',
          title: 'Most wasted items',
          kind: 'table',
          columns: [
            { key: 'item', label: 'Item', type: 'text', sortable: true },
            { key: 'qty', label: 'Qty', type: 'text', sortable: false },
            { key: 'value', label: 'Value', type: 'money', sortable: true },
          ],
          rows,
          footer: { item: 'Total', qty: null, value: totals.cost },
        },
      ],
      followUps: [],
      summary: {
        range: { from: range.from, to: range.to },
        wasted: totals.cost,
        entries: totals.entries,
        previousPeriod: { from: previous.from, to: previous.to, wasted: before.cost },
        changePct: change,
        topItems: head.map((row) => ({ label: row.item, value: row.cost })),
      },
    };
  },
});
