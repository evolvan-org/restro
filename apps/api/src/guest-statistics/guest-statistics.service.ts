import { Injectable, NotFoundException } from '@nestjs/common';
import type {
  GuestDetail,
  GuestRangeQuery,
  GuestStatisticsQuery,
  GuestStatisticsResponse,
  GuestSummary,
} from '@rms/api-contract';
import { buildPageMeta } from '@rms/shared';

import type { Actor } from '../common/auth/authenticated-request';
import { GuestStatisticsRepository } from './guest-statistics.repository';

/** Returning guests as a share of everyone who visited, to one decimal. Null when nobody did. */
export function repeatRatePercent(activeGuests: number, returningGuests: number): number | null {
  if (activeGuests <= 0) return null;
  return Math.round((returningGuests / activeGuests) * 1000) / 10;
}

@Injectable()
export class GuestStatisticsService {
  constructor(private readonly repository: GuestStatisticsRepository) {}

  async list(actor: Actor, query: GuestStatisticsQuery): Promise<GuestStatisticsResponse> {
    const { range, rows, total } = await this.repository.list(actor.restaurantId, query);
    return {
      data: rows.map((row) => ({
        ...row,
        lastVisitAt: row.lastVisitAt?.toISOString() ?? null,
      })),
      meta: buildPageMeta(query.page, query.pageSize, total),
      currency: range.currency,
      timezone: range.timezone,
      range: { from: range.from, to: range.to },
    };
  }

  async summary(actor: Actor, query: GuestRangeQuery): Promise<GuestSummary> {
    const { range, summary } = await this.repository.summary(actor.restaurantId, query);
    const returningGuests = summary.activeGuests - summary.newGuests;
    return {
      range: { from: range.from, to: range.to },
      currency: range.currency,
      activeGuests: summary.activeGuests,
      newGuests: summary.newGuests,
      returningGuests,
      repeatRatePercent: repeatRatePercent(summary.activeGuests, returningGuests),
      guestSpend: summary.guestSpend,
      unlinkedSales: summary.unlinkedSales,
    };
  }

  async detail(actor: Actor, guestId: string): Promise<GuestDetail> {
    const guest = await this.repository.detail(actor.restaurantId, guestId);
    if (!guest) throw new NotFoundException('Guest not found');
    const { feedbackAverage, feedbackCount, firstVisitAt, lastVisitAt, recentVisits, ...rest } =
      guest;
    return {
      ...rest,
      firstVisitAt: firstVisitAt?.toISOString() ?? null,
      lastVisitAt: lastVisitAt?.toISOString() ?? null,
      feedback: {
        average: feedbackAverage === null ? null : Math.round(feedbackAverage * 10) / 10,
        count: feedbackCount,
      },
      recentVisits: recentVisits.map((visit) => ({
        ...visit,
        paidAt: visit.paidAt.toISOString(),
      })),
    };
  }
}
