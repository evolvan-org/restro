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
  timeSeries,
  top,
  WEEKDAYS,
} from './shared';

const STATUS_ORDER = ['BOOKED', 'SEATED', 'COMPLETED', 'CANCELLED', 'NO_SHOW'];

export const reservationStats = defineTool({
  name: 'reservationStats',
  permission: Permission.RESERVATION_READ,
  domain: 'reservations and guests',
  description:
    'Reservation statistics by visit date: bookings, covers, no-show rate and average party size, grouped by day, weekday, service period or status.',
  inputSchema: z.object({
    ...rangeInput,
    groupBy: z.enum(['day', 'weekday', 'servicePeriod', 'status']),
  }),
  async execute(ctx, input) {
    const range = checkRange(ctx, input);
    if (isRangeError(range)) return errorResult(range.error);
    const rid = ctx.actor.restaurantId;
    const [totals, groups] = await Promise.all([
      ctx.repo.reservationTotals(rid, range, { dateField: 'visit' }),
      ctx.repo.reservationGroups(rid, range, input.groupBy),
    ]);
    const held = totals.bookings - totals.cancelled;
    const noShowRate = held > 0 ? round2((totals.noShows / held) * 100) : null;
    const avgParty = totals.bookings > 0 ? round2(totals.covers / totals.bookings) : null;
    const base = {
      title: 'Reservation stats',
      subtitle: `Visiting ${rangeLabel(range.from, range.to)}`,
      interpretation: `By visit date in ${ctx.timezone}. No-show rate = no-shows ÷ bookings that weren't cancelled. Service period = the period whose hours contain the booking time ("Other" if none).`,
      link: links.reservations,
      csvName: csvName(`reservation-stats-${input.groupBy}`, range),
    };
    let chart;
    let rows: { label: string; value: number }[];
    if (input.groupBy === 'day') {
      const series = timeSeries(
        groups.map((g) => ({ key: g.key, value: g.bookings })),
        range,
        'day',
      );
      rows = series.points;
      chart = {
        ...base,
        id: 'reservationStats:1',
        title: series.grain === 'day' ? 'Bookings per day' : 'Bookings per week',
        kind: 'line' as const,
        unit: 'count' as const,
        points: series.points,
      };
    } else {
      rows =
        input.groupBy === 'weekday'
          ? WEEKDAYS.map((label, i) => ({
              label,
              value: groups.find((g) => g.key === String(i + 1))?.bookings ?? 0,
            }))
          : input.groupBy === 'status'
            ? [...groups]
                .sort((a, b) => STATUS_ORDER.indexOf(a.key) - STATUS_ORDER.indexOf(b.key))
                .map((g) => ({ label: g.key, value: g.bookings }))
            : [...groups]
                .sort((a, b) => b.bookings - a.bookings)
                .map((g) => ({ label: g.key, value: g.bookings }));
      chart = {
        ...base,
        id: 'reservationStats:1',
        title: `Bookings by ${input.groupBy === 'servicePeriod' ? 'service period' : input.groupBy}`,
        kind: 'bars' as const,
        unit: 'count' as const,
        insight: null,
        highlightTop: input.groupBy === 'status' ? 0 : 1,
        bars: rows.slice(0, 30),
      };
    }
    return {
      cards: [
        kpi({ ...base, id: 'reservationStats:0' }, [
          { label: 'Bookings', value: totals.bookings, unit: 'count' },
          { label: 'Covers', value: totals.covers, unit: 'count' },
          { label: 'No-show rate', value: noShowRate, unit: 'percent' },
          { label: 'Avg party', value: avgParty, unit: 'count' },
        ]),
        chart,
      ],
      followUps: [],
      summary: {
        range: { from: range.from, to: range.to },
        ...totals,
        noShowRatePct: noShowRate,
        avgParty,
        groupBy: input.groupBy,
        groups: top(rows),
      },
    };
  },
});
