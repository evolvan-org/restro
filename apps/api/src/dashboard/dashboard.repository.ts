import { Injectable } from '@nestjs/common';
import { Prisma } from '@rms/db';

import { PrismaService } from '../common/database/prisma.service';
import { reconcileRestaurantTableStatuses } from '../common/database/table-lifecycle';

export type TodaySummaryRecord = {
  revenue: string;
  currency: string;
  orders: number;
  completedOrders: number;
  activeTables: number;
};

@Injectable()
export class DashboardRepository {
  constructor(private readonly prisma: PrismaService) {}

  async todaySummary(restaurantId: string): Promise<TodaySummaryRecord | null> {
    // Reconcile in its own short READ COMMITTED transaction: running this UPDATE inside the
    // REPEATABLE READ snapshot below fails with a serialization error whenever a concurrent
    // floor write touches the same table row, turning a routine poll into a 500.
    await this.prisma.$transaction((tx) => reconcileRestaurantTableStatuses(tx, restaurantId));

    return this.prisma.$transaction(
      async (tx) => {
        const rows = await tx.$queryRaw<TodaySummaryRecord[]>`
          WITH restaurant_context AS (
            SELECT
              r.id,
              r.currency,
              -- The current business day (REST-131): local time minus the cutoff, and never on or
              -- before the latest closed day, matching where new rows are stamped.
              GREATEST(
                ((CURRENT_TIMESTAMP AT TIME ZONE r.timezone)
                  - make_interval(mins => r.day_closing_cutoff_minute))::date,
                COALESCE((
                  SELECT MAX(dc.business_date) + 1 FROM day_closings dc
                  WHERE dc.restaurant_id = r.id AND dc.status = 'CLOSED'
                ), DATE '0001-01-01')
              ) AS business_date
            FROM restaurants r
            WHERE r.id = ${restaurantId}::uuid
          )
          SELECT
            COALESCE((
              SELECT SUM(b.total_amount)
              FROM bills b
              WHERE b.restaurant_id = context.id
                AND b.status = 'PAID'
                AND b.business_date = context.business_date
            ), 0)::decimal(20, 2)::text AS revenue,
            context.currency,
            (
              SELECT COUNT(*)
              FROM orders o
              WHERE o.restaurant_id = context.id
                AND o.business_date = context.business_date
            )::integer AS orders,
            (
              SELECT COUNT(*)
              FROM orders o
              WHERE o.restaurant_id = context.id
                AND o.status = 'COMPLETED'
                AND o.business_date = context.business_date
            )::integer AS "completedOrders",
            (
              SELECT COUNT(*)
              FROM restaurant_tables table_record
              JOIN table_statuses table_status
                ON table_status.id = table_record.current_status_id
                AND table_status.restaurant_id = context.id
              WHERE table_record.restaurant_id = context.id
                AND table_record.is_active = true
                AND table_status.code = 'OCCUPIED'
            )::integer AS "activeTables"
          FROM restaurant_context context
        `;

        return rows[0] ?? null;
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }
}
