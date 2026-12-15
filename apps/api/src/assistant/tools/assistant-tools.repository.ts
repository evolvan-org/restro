import { Injectable } from '@nestjs/common';
import { Prisma } from '@rms/db';

import { PrismaService } from '../../common/database/prisma.service';
import { type DayRange, paidBillsWhere } from './sql';

export type { DayRange } from './sql';

/**
 * Runs Chotu's queries: read-only, bounded by a 5 s statement timeout. The data sets build their
 * SQL (always scoped by the caller's restaurant, never a tool input); the re-order metrics, which
 * don't fit a grouping, live here. Money comes back as numbers in rupees.
 */
@Injectable()
export class AssistantToolsRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** Any read-only query, under the 5 s timeout. */
  query<T>(query: Prisma.Sql): Promise<T[]> {
    return this.run<T>(query);
  }

  private run<T>(query: Prisma.Sql): Promise<T[]> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SET LOCAL statement_timeout = '5s'`;
      return tx.$queryRaw<T[]>(query);
    });
  }

  // ─── Re-order metrics (dishes data set) ───────────────────────────────────

  /**
   * "Again same visit": among PAID orders with at least two KOTs that contain the dish, the share
   * where the dish was on two or more of those KOTs.
   */
  againSameVisit(
    rid: string,
    r: DayRange,
    limit: number,
  ): Promise<{ name: string; again: number; orders: number; pct: number }[]> {
    return this.run(Prisma.sql`
      WITH paid AS (
        SELECT b.order_id FROM bills b WHERE ${paidBillsWhere(rid, r)}
      ),
      lines AS (
        SELECT DISTINCT k.order_id, k.id AS kot_id, oi.menu_item_id
        FROM kots k
        JOIN paid p ON p.order_id = k.order_id
        JOIN kot_items ki ON ki.kot_id = k.id
        JOIN order_items oi ON oi.id = ki.order_item_id
        WHERE k.restaurant_id = ${rid}::uuid
          AND ki.component_menu_item_id IS NULL
          AND ki.quantity > ki.voided_quantity
      ),
      multi AS (
        SELECT order_id FROM lines GROUP BY order_id HAVING COUNT(DISTINCT kot_id) >= 2
      ),
      per_order AS (
        SELECT l.order_id, l.menu_item_id, COUNT(DISTINCT l.kot_id) AS kots
        FROM lines l JOIN multi m ON m.order_id = l.order_id
        GROUP BY l.order_id, l.menu_item_id
      )
      SELECT mi.name,
        COUNT(*) FILTER (WHERE po.kots >= 2)::int AS again,
        COUNT(*)::int AS orders,
        ROUND(COUNT(*) FILTER (WHERE po.kots >= 2)::numeric / COUNT(*) * 100, 1)::float8 AS pct
      FROM per_order po
      JOIN menu_items mi ON mi.id = po.menu_item_id
      GROUP BY mi.id, mi.name
      HAVING COUNT(*) FILTER (WHERE po.kots >= 2) > 0
      ORDER BY pct DESC, again DESC, mi.name
      LIMIT ${limit}
    `);
  }

  /**
   * "Repeat by same guest": guests who had the dish on two or more PAID orders. A guest is known
   * through the order's reservation or a QR guest on the order's session (once per order).
   */
  repeatGuests(
    rid: string,
    r: DayRange,
    limit: number,
  ): Promise<{ name: string; guests: number }[]> {
    return this.run(Prisma.sql`
      WITH paid AS (
        SELECT b.order_id FROM bills b WHERE ${paidBillsWhere(rid, r)}
      ),
      order_guests AS (
        SELECT o.id AS order_id, res.guest_id
        FROM orders o
        JOIN paid p ON p.order_id = o.id
        JOIN reservations res ON res.id = o.reservation_id
        WHERE o.restaurant_id = ${rid}::uuid
        UNION
        SELECT qs.order_id, qg.guest_id
        FROM qr_sessions qs
        JOIN paid p ON p.order_id = qs.order_id
        JOIN qr_guests qg ON qg.session_id = qs.id
        WHERE qs.restaurant_id = ${rid}::uuid
      ),
      order_dishes AS (
        SELECT DISTINCT oi.order_id, oi.menu_item_id
        FROM order_items oi
        JOIN paid p ON p.order_id = oi.order_id
        WHERE oi.status = 'ACTIVE' AND oi.quantity > oi.voided_quantity
      ),
      repeats AS (
        SELECT od.menu_item_id, og.guest_id
        FROM order_dishes od
        JOIN order_guests og ON og.order_id = od.order_id
        GROUP BY od.menu_item_id, og.guest_id
        HAVING COUNT(DISTINCT od.order_id) >= 2
      )
      SELECT mi.name, COUNT(*)::int AS guests
      FROM repeats rp
      JOIN menu_items mi ON mi.id = rp.menu_item_id
      GROUP BY mi.id, mi.name
      ORDER BY guests DESC, mi.name
      LIMIT ${limit}
    `);
  }
}
