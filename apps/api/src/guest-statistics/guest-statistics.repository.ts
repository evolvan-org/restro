import { Injectable } from '@nestjs/common';
import {
  type GuestRangeQuery,
  type GuestStatisticsQuery,
  type GuestStatisticsView,
  LAPSED_AFTER_DAYS,
  LAPSED_MIN_VISITS,
} from '@rms/api-contract';
import { Prisma } from '@rms/db';
import { resolveDateRangePreset, todayInTimeZone } from '@rms/shared';

import { type ResolvedLocalRange, resolveLocalRange } from '../common/database/local-range';
import { PrismaService } from '../common/database/prisma.service';
import { guestCreditsCtes } from './guest-credits.sql';

export type GuestListRow = {
  id: string;
  guestName: string;
  phoneNumber: string;
  spend: string;
  visits: number;
  averageBill: string | null;
  lastVisitAt: Date | null;
  noShows: number;
  cancellations: number;
};

export type GuestSummaryRecord = {
  activeGuests: number;
  newGuests: number;
  guestSpend: string;
  unlinkedSales: string;
};

export type GuestDetailRecord = {
  id: string;
  guestName: string;
  phoneNumber: string;
  timezone: string;
  currency: string;
  spend: string;
  visits: number;
  averageBill: string | null;
  firstVisitAt: Date | null;
  lastVisitAt: Date | null;
  noShows: number;
  cancellations: number;
  feedbackAverage: number | null;
  feedbackCount: number;
  favouriteDishes: Array<{ menuItemId: string; name: string; quantity: number }>;
  recentVisits: Array<{
    visitId: string;
    paidAt: Date;
    tableNumber: string | null;
    amount: string;
    isMainGuest: boolean;
  }>;
};

/** Fixed ORDER BY fragments per view. Never built from request input. */
/**
 * Fixed ORDER BY fragments per view. Never built from request input. Columns are qualified with
 * `base.` because the SELECT list aliases `spend` to text, and an unqualified name would sort by
 * that text ("992.25" before "9912.00").
 */
const ORDER_BY: Record<GuestStatisticsView, Prisma.Sql> = {
  TOP_SPENDERS: Prisma.sql`base.spend DESC, base.visits DESC, base.guest_name, base.id`,
  MOST_FREQUENT: Prisma.sql`base.visits DESC, base.spend DESC, base.guest_name, base.id`,
  LAPSED: Prisma.sql`base.life_spend DESC, base.guest_name, base.id`,
  NO_SHOWS: Prisma.sql`base.no_shows DESC, base.cancellations DESC, base.guest_name, base.id`,
};

const VIEW_FILTER: Record<GuestStatisticsView, (timezone: string) => Prisma.Sql> = {
  TOP_SPENDERS: () => Prisma.sql`spend > 0`,
  MOST_FREQUENT: () => Prisma.sql`visits > 0`,
  LAPSED: (timezone) =>
    Prisma.sql`life_visits >= ${LAPSED_MIN_VISITS}
      AND (last_visit_at AT TIME ZONE ${timezone})::date
        <= (CURRENT_TIMESTAMP AT TIME ZONE ${timezone})::date - ${LAPSED_AFTER_DAYS}::integer`,
  NO_SHOWS: () => Prisma.sql`(no_shows > 0 OR cancellations > 0)`,
};

const EPOCH = new Date('1970-01-01T00:00:00Z');
const FAR_FUTURE = new Date('9999-12-31T00:00:00Z');

function escapeLike(term: string): string {
  return term.replace(/[\\%_]/g, (char) => `\\${char}`);
}

@Injectable()
export class GuestStatisticsRepository {
  constructor(private readonly prisma: PrismaService) {}

  async list(
    restaurantId: string,
    query: GuestStatisticsQuery,
  ): Promise<{ range: ResolvedLocalRange; rows: GuestListRow[]; total: number }> {
    return this.prisma.$transaction(
      async (tx) => {
        const range = await this.resolveRange(tx, restaurantId, query);
        // Lapsed regulars are judged on lifetime figures, so the date range is ignored there.
        const startAt = query.view === 'LAPSED' ? EPOCH : range.startAt;
        const endAt = query.view === 'LAPSED' ? FAR_FUTURE : range.endAt;
        const base = this.baseQuery(restaurantId, query, range.timezone, startAt, endAt);
        const rows = await tx.$queryRaw<GuestListRow[]>`
          WITH ${base}
          SELECT id, guest_name AS "guestName", phone_number AS "phoneNumber",
            spend::decimal(20, 2)::text AS spend, visits,
            CASE WHEN main_visits > 0 THEN (spend / main_visits)::decimal(20, 2)::text END AS "averageBill",
            last_visit_at AS "lastVisitAt", no_shows AS "noShows", cancellations
          FROM base
          ORDER BY ${ORDER_BY[query.view]}
          LIMIT ${query.pageSize} OFFSET ${(query.page - 1) * query.pageSize}
        `;
        const [count] = await tx.$queryRaw<Array<{ total: number }>>`
          WITH ${base}
          SELECT COUNT(*)::integer AS total FROM base
        `;
        return { range, rows, total: count?.total ?? 0 };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }

  async summary(
    restaurantId: string,
    query: GuestRangeQuery,
  ): Promise<{ range: ResolvedLocalRange; summary: GuestSummaryRecord }> {
    return this.prisma.$transaction(
      async (tx) => {
        const range = await this.resolveRange(tx, restaurantId, query);
        const [summary] = await tx.$queryRaw<GuestSummaryRecord[]>`
          WITH ${guestCreditsCtes(restaurantId)},
          per_guest AS (
            SELECT guest_id, MIN(paid_at) AS first_paid_at,
              COUNT(*) FILTER (WHERE paid_at >= ${range.startAt} AND paid_at < ${range.endAt}) AS in_range
            FROM credits
            GROUP BY guest_id
          )
          SELECT
            (COUNT(*) FILTER (WHERE in_range > 0))::integer AS "activeGuests",
            (COUNT(*) FILTER (WHERE in_range > 0 AND first_paid_at >= ${range.startAt}))::integer AS "newGuests",
            (SELECT COALESCE(SUM(amount), 0)::decimal(20, 2)::text FROM credits
              WHERE paid_at >= ${range.startAt} AND paid_at < ${range.endAt}) AS "guestSpend",
            (SELECT COALESCE(SUM(total_amount), 0)::decimal(20, 2)::text FROM paid
              WHERE main_guest_id IS NULL
                AND paid_at >= ${range.startAt} AND paid_at < ${range.endAt}) AS "unlinkedSales"
          FROM per_guest
        `;
        if (!summary) throw new Error('Guest summary query returned no row');
        return { range, summary };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }

  async detail(restaurantId: string, guestId: string): Promise<GuestDetailRecord | null> {
    return this.prisma.$transaction(
      async (tx) => {
        const guest = await tx.guest.findFirst({
          where: { id: guestId, restaurantId },
          select: { id: true, guestName: true, phoneNumber: true },
        });
        if (!guest) return null;
        const { timezone, currency } = await tx.restaurant.findUniqueOrThrow({
          where: { id: restaurantId },
          select: { timezone: true, currency: true },
        });
        const ctes = guestCreditsCtes(restaurantId);

        const [lifetime] = await tx.$queryRaw<
          Array<{
            spend: string;
            visits: number;
            mainVisits: number;
            firstVisitAt: Date | null;
            lastVisitAt: Date | null;
          }>
        >`
          WITH ${ctes}
          SELECT COALESCE(SUM(amount), 0)::decimal(20, 2)::text AS spend,
            COUNT(DISTINCT visit_id)::integer AS visits,
            (COUNT(DISTINCT visit_id) FILTER (WHERE is_main))::integer AS "mainVisits",
            MIN(paid_at) AS "firstVisitAt", MAX(paid_at) AS "lastVisitAt"
          FROM credits WHERE guest_id = ${guestId}::uuid
        `;
        const [reservations] = await tx.$queryRaw<
          Array<{ noShows: number; cancellations: number }>
        >`
          SELECT (COUNT(*) FILTER (WHERE status = 'NO_SHOW'))::integer AS "noShows",
            (COUNT(*) FILTER (WHERE status = 'CANCELLED'))::integer AS cancellations
          FROM reservations
          WHERE restaurant_id = ${restaurantId}::uuid AND guest_id = ${guestId}::uuid
        `;
        const [feedback] = await tx.$queryRaw<Array<{ average: number | null; count: number }>>`
          SELECT AVG(rating)::float AS average, COUNT(*)::integer AS count
          FROM qr_feedback
          WHERE restaurant_id = ${restaurantId}::uuid AND guest_id = ${guestId}::uuid
        `;
        const favouriteDishes = await tx.$queryRaw<
          Array<{ menuItemId: string; name: string; quantity: number }>
        >`
          WITH ${ctes}
          SELECT oi.menu_item_id AS "menuItemId", mi.name,
            (SUM(oi.quantity - oi.voided_quantity + oi.charged_void_quantity))::integer AS quantity
          FROM (SELECT DISTINCT order_id FROM paid WHERE main_guest_id = ${guestId}::uuid) mine
          JOIN order_items oi ON oi.order_id = mine.order_id AND oi.status = 'ACTIVE'
          JOIN menu_items mi ON mi.id = oi.menu_item_id
          GROUP BY oi.menu_item_id, mi.name
          HAVING SUM(oi.quantity - oi.voided_quantity + oi.charged_void_quantity) > 0
          ORDER BY quantity DESC, mi.name, oi.menu_item_id
          LIMIT 5
        `;
        const recentVisits = await tx.$queryRaw<GuestDetailRecord['recentVisits']>`
          WITH ${ctes},
          visit_totals AS (
            SELECT p.visit_id, SUM(p.total_amount) AS table_amount, MIN(t.table_number) AS table_number
            FROM paid p
            JOIN orders o ON o.id = p.order_id
            LEFT JOIN restaurant_tables t ON t.id = o.table_id
            GROUP BY p.visit_id
          ),
          mine AS (
            SELECT visit_id, MAX(paid_at) AS paid_at, bool_or(is_main) AS is_main
            FROM credits WHERE guest_id = ${guestId}::uuid
            GROUP BY visit_id
          )
          SELECT mine.visit_id AS "visitId", mine.paid_at AS "paidAt",
            vt.table_number AS "tableNumber",
            vt.table_amount::decimal(20, 2)::text AS amount, mine.is_main AS "isMainGuest"
          FROM mine JOIN visit_totals vt ON vt.visit_id = mine.visit_id
          ORDER BY mine.paid_at DESC, mine.visit_id
          LIMIT 10
        `;

        const mainVisits = lifetime?.mainVisits ?? 0;
        const spend = lifetime?.spend ?? '0.00';
        return {
          ...guest,
          timezone,
          currency,
          spend,
          visits: lifetime?.visits ?? 0,
          averageBill:
            mainVisits > 0
              ? (Math.round((Number(spend) / mainVisits) * 100) / 100).toFixed(2)
              : null,
          firstVisitAt: lifetime?.firstVisitAt ?? null,
          lastVisitAt: lifetime?.lastVisitAt ?? null,
          noShows: reservations?.noShows ?? 0,
          cancellations: reservations?.cancellations ?? 0,
          feedbackAverage: feedback?.average ?? null,
          feedbackCount: feedback?.count ?? 0,
          favouriteDishes,
          recentVisits,
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }

  /** `base`: one row per guest with the range figures, lifetime figures and the view's filter. */
  private baseQuery(
    restaurantId: string,
    query: GuestStatisticsQuery,
    timezone: string,
    startAt: Date,
    endAt: Date,
  ): Prisma.Sql {
    const conditions = [VIEW_FILTER[query.view](timezone)];
    const search = query.search?.trim();
    if (search) {
      const phoneTerm = search.replace(/[\s-]/g, '');
      const matches = [Prisma.sql`guest_name ILIKE ${`%${escapeLike(search)}%`}`];
      if (phoneTerm) {
        matches.push(
          Prisma.sql`replace(replace(phone_number, ' ', ''), '-', '') LIKE ${`%${escapeLike(phoneTerm)}%`}`,
        );
      }
      conditions.push(Prisma.sql`(${Prisma.join(matches, ' OR ')})`);
    }
    return Prisma.sql`
      ${guestCreditsCtes(restaurantId)},
      scored AS (
        SELECT guest_id, visit_id, amount, paid_at, is_main,
          (paid_at >= ${startAt} AND paid_at < ${endAt}) AS in_range
        FROM credits
      ),
      agg AS (
        SELECT guest_id,
          COALESCE(SUM(amount) FILTER (WHERE in_range), 0) AS spend,
          COUNT(DISTINCT visit_id) FILTER (WHERE in_range) AS visits,
          COUNT(DISTINCT visit_id) FILTER (WHERE in_range AND is_main) AS main_visits,
          COALESCE(SUM(amount), 0) AS life_spend,
          COUNT(DISTINCT visit_id) AS life_visits,
          MAX(paid_at) AS last_visit_at
        FROM scored
        GROUP BY guest_id
      ),
      resv AS (
        SELECT guest_id,
          COUNT(*) FILTER (WHERE status = 'NO_SHOW') AS no_shows,
          COUNT(*) FILTER (WHERE status = 'CANCELLED') AS cancellations
        FROM reservations
        WHERE restaurant_id = ${restaurantId}::uuid
          AND reservation_at >= ${startAt} AND reservation_at < ${endAt}
        GROUP BY guest_id
      ),
      joined AS (
        SELECT g.id, g.guest_name, g.phone_number,
          COALESCE(a.spend, 0) AS spend,
          COALESCE(a.visits, 0)::integer AS visits,
          COALESCE(a.main_visits, 0)::integer AS main_visits,
          COALESCE(a.life_spend, 0) AS life_spend,
          COALESCE(a.life_visits, 0)::integer AS life_visits,
          a.last_visit_at,
          COALESCE(r.no_shows, 0)::integer AS no_shows,
          COALESCE(r.cancellations, 0)::integer AS cancellations
        FROM guests g
        LEFT JOIN agg a ON a.guest_id = g.id
        LEFT JOIN resv r ON r.guest_id = g.id
        WHERE g.restaurant_id = ${restaurantId}::uuid
      ),
      base AS (
        SELECT * FROM joined WHERE ${Prisma.join(conditions, ' AND ')}
      )`;
  }

  private async resolveRange(
    tx: Prisma.TransactionClient,
    restaurantId: string,
    query: GuestRangeQuery,
  ): Promise<ResolvedLocalRange> {
    let { from, to } = query;
    if (query.preset) {
      const { timezone } = await tx.restaurant.findUniqueOrThrow({
        where: { id: restaurantId },
        select: { timezone: true },
      });
      const resolved = resolveDateRangePreset(query.preset, todayInTimeZone(timezone));
      from = resolved?.from;
      to = resolved?.to;
    }
    return resolveLocalRange(tx, restaurantId, from, to);
  }
}
