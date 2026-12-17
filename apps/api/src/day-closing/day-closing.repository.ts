import { Injectable } from '@nestjs/common';
import type { DayClosingAttention, DayClosingBlockers, DayClosingTotals } from '@rms/api-contract';
import { Prisma } from '@rms/db';
import { Permission } from '@rms/permissions';

import { toDateOnly } from '../common/database/business-day';
import { lockRestaurantPayments } from '../common/database/order-lifecycle';
import { PrismaService } from '../common/database/prisma.service';

export type DayClosingDb = Prisma.TransactionClient;

const rowInclude = {
  closedBy: { select: { id: true, name: true } },
  reopenedBy: { select: { id: true, name: true } },
} satisfies Prisma.DayClosingInclude;

export type DayClosingRow = Prisma.DayClosingGetPayload<{ include: typeof rowInclude }>;

export type RestaurantDayContext = {
  name: string;
  timezone: string;
  currency: string;
  cutoffMinute: number;
  varianceAlert: Prisma.Decimal;
  whatsAppSummaryEnabled: boolean;
};

/** What the attention queries can answer on their own; the service adds the rest. */
export type AttentionCounts = Pick<
  DayClosingAttention,
  'lossFlags' | 'openLossCases' | 'wasteNeedsReview' | 'openFoodIncidents'
>;

export type ClosedDayData = {
  restaurantId: string;
  businessDate: string;
  openedAt: Date;
  closedAt: Date;
  closedByUserId: string;
  expectedTotals: DayClosingTotals;
  attention: DayClosingAttention;
  expectedCash: string;
  countedCash: string;
  cashVariance: string;
  notes: string | null;
  forceClosed: boolean;
  overrideReason: string | null;
  carriedOrders: number;
  carriedBills: number;
};

export type WhatsAppRecipient = { userId: string; name: string; phone: string };

type MethodRow = { method: string; amount: string; payments: number };
type BillTotalsRow = {
  paidCount: number;
  paidSubtotal: string;
  paidDiscount: string;
  paidGst: string;
  paidTotal: string;
  cancelledCount: number;
  cancelledTotal: string;
};

const LOSS_KINDS = [
  'VOID_AFTER_COOKING',
  'REPEATED_VOIDS',
  'BILL_CANCELLED_AFTER_COOKING',
  'LARGE_DISCOUNT',
] as const;

function money(value: Prisma.Decimal | string | number): string {
  return new Prisma.Decimal(value).toFixed(2);
}

@Injectable()
export class DayClosingRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** A consistent snapshot for the read-only screens. */
  read<T>(run: (db: DayClosingDb) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(run, {
      isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
    });
  }

  /** Serialises with settlements: closing and reopening hold the restaurant's payments lock. */
  locked<T>(restaurantId: string, run: (db: DayClosingDb) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(
      async (tx) => {
        await lockRestaurantPayments(tx, restaurantId);
        return run(tx);
      },
      { timeout: 15_000 },
    );
  }

  async restaurant(db: DayClosingDb, restaurantId: string): Promise<RestaurantDayContext | null> {
    const restaurant = await db.restaurant.findUnique({
      where: { id: restaurantId },
      select: {
        name: true,
        timezone: true,
        currency: true,
        dayClosingCutoffMinute: true,
        dayClosingVarianceAlert: true,
        waDayClosingSummaryEnabled: true,
      },
    });
    if (!restaurant) return null;
    return {
      name: restaurant.name,
      timezone: restaurant.timezone,
      currency: restaurant.currency,
      cutoffMinute: restaurant.dayClosingCutoffMinute,
      varianceAlert: restaurant.dayClosingVarianceAlert,
      whatsAppSummaryEnabled: restaurant.waDayClosingSummaryEnabled,
    };
  }

  findByDate(db: DayClosingDb, restaurantId: string, date: string): Promise<DayClosingRow | null> {
    return db.dayClosing.findUnique({
      where: { restaurantId_businessDate: { restaurantId, businessDate: toDateOnly(date) } },
      include: rowInclude,
    });
  }

  findById(db: DayClosingDb, restaurantId: string, id: string): Promise<DayClosingRow | null> {
    return db.dayClosing.findFirst({ where: { id, restaurantId }, include: rowInclude });
  }

  list(db: DayClosingDb, restaurantId: string, take: number): Promise<DayClosingRow[]> {
    return db.dayClosing.findMany({
      where: { restaurantId },
      include: rowInclude,
      orderBy: { businessDate: 'desc' },
      take,
    });
  }

  async latestClosedDate(db: DayClosingDb, restaurantId: string): Promise<string | null> {
    const latest = await db.dayClosing.findFirst({
      where: { restaurantId, status: 'CLOSED' },
      orderBy: { businessDate: 'desc' },
      select: { businessDate: true },
    });
    return latest ? latest.businessDate.toISOString().slice(0, 10) : null;
  }

  /** Money taken per method (split tenders per leg, tips included), bill totals and tips. */
  async totals(db: DayClosingDb, restaurantId: string, date: string): Promise<DayClosingTotals> {
    const methods = await db.$queryRaw<MethodRow[]>`
      WITH legs AS (
        SELECT p.id,
          COALESCE(t.method, p.payment_method::text) AS method,
          COALESCE(t.amount::numeric, p.amount) AS amount
        FROM payments p
        JOIN bills b ON b.id = p.bill_id
        LEFT JOIN LATERAL jsonb_to_recordset(
          CASE WHEN jsonb_typeof(p.tenders) = 'array' THEN p.tenders ELSE '[]'::jsonb END
        ) AS t(method text, amount text) ON true
        WHERE b.restaurant_id = ${restaurantId}::uuid
          AND p.business_date = ${date}::date
          AND p.status = 'COMPLETED'
      )
      SELECT method, SUM(amount)::decimal(20, 2)::text AS amount, COUNT(DISTINCT id)::integer AS payments
      FROM legs
      GROUP BY method
    `;
    const [bills] = await db.$queryRaw<BillTotalsRow[]>`
      SELECT
        (COUNT(*) FILTER (WHERE b.status = 'PAID'))::integer AS "paidCount",
        COALESCE(SUM(b.subtotal) FILTER (WHERE b.status = 'PAID'), 0)::decimal(20, 2)::text AS "paidSubtotal",
        COALESCE(SUM(b.discount_amount) FILTER (WHERE b.status = 'PAID'), 0)::decimal(20, 2)::text AS "paidDiscount",
        COALESCE(SUM(b.gst_amount) FILTER (WHERE b.status = 'PAID'), 0)::decimal(20, 2)::text AS "paidGst",
        COALESCE(SUM(b.total_amount) FILTER (WHERE b.status = 'PAID'), 0)::decimal(20, 2)::text AS "paidTotal",
        (COUNT(*) FILTER (WHERE b.status = 'CANCELLED'))::integer AS "cancelledCount",
        COALESCE(SUM(b.total_amount) FILTER (WHERE b.status = 'CANCELLED'), 0)::decimal(20, 2)::text AS "cancelledTotal"
      FROM bills b
      WHERE b.restaurant_id = ${restaurantId}::uuid AND b.business_date = ${date}::date
    `;
    const [tips] = await db.$queryRaw<{ tips: string; payments: number }[]>`
      SELECT COALESCE(SUM(p.tip_amount), 0)::decimal(20, 2)::text AS tips,
        COUNT(*)::integer AS payments
      FROM payments p
      JOIN bills b ON b.id = p.bill_id
      WHERE b.restaurant_id = ${restaurantId}::uuid
        AND p.business_date = ${date}::date
        AND p.status = 'COMPLETED'
    `;
    const byMethod = new Map(methods.map((row) => [row.method, row.amount]));
    const subtotal = new Prisma.Decimal(bills?.paidSubtotal ?? '0');
    const discount = new Prisma.Decimal(bills?.paidDiscount ?? '0');
    return {
      bills: {
        paidCount: bills?.paidCount ?? 0,
        cancelledCount: bills?.cancelledCount ?? 0,
        cancelledTotal: money(bills?.cancelledTotal ?? '0'),
        subtotal: money(subtotal),
        discount: money(discount),
        taxableValue: money(subtotal.minus(discount)),
        gst: money(bills?.paidGst ?? '0'),
        total: money(bills?.paidTotal ?? '0'),
      },
      tips: money(tips?.tips ?? '0'),
      methods: {
        CASH: money(byMethod.get('CASH') ?? '0'),
        CARD: money(byMethod.get('CARD') ?? '0'),
        UPI: money(byMethod.get('UPI') ?? '0'),
      },
      payments: tips?.payments ?? 0,
    };
  }

  /** Open orders and unpaid bills still on `date` or earlier: they stop the day from closing. */
  async blockers(
    db: DayClosingDb,
    restaurantId: string,
    date: string,
  ): Promise<DayClosingBlockers> {
    const orders = await db.$queryRaw<
      { id: string; tableNumber: string; status: string; openedAt: Date }[]
    >`
      SELECT o.id, t.table_number AS "tableNumber", o.status::text AS status, o.opened_at AS "openedAt"
      FROM orders o
      JOIN restaurant_tables t ON t.id = o.table_id
      WHERE o.restaurant_id = ${restaurantId}::uuid
        AND o.status IN ('OPEN', 'SUBMITTED')
        AND o.deleted_at IS NULL
        AND o.business_date <= ${date}::date
      ORDER BY o.opened_at, o.id
    `;
    const bills = await db.$queryRaw<
      { id: string; billNumber: string; tableNumber: string; totalAmount: string }[]
    >`
      SELECT b.id, b.bill_number AS "billNumber", t.table_number AS "tableNumber",
        b.total_amount::decimal(20, 2)::text AS "totalAmount"
      FROM bills b
      JOIN orders o ON o.id = b.order_id
      JOIN restaurant_tables t ON t.id = o.table_id
      WHERE b.restaurant_id = ${restaurantId}::uuid
        AND b.status = 'OPEN'
        AND b.business_date <= ${date}::date
      ORDER BY b.generated_at, b.id
    `;
    return {
      openOrders: orders.map((order) => ({ ...order, openedAt: order.openedAt.toISOString() })),
      openBills: bills,
    };
  }

  /** Earlier days with bills or payments that were never closed (latest 31, oldest first). */
  async earlierUnclosed(db: DayClosingDb, restaurantId: string, date: string): Promise<string[]> {
    const rows = await db.$queryRaw<{ day: Date }[]>`
      SELECT day FROM (
        SELECT DISTINCT d.day
        FROM (
          SELECT b.business_date AS day FROM bills b
          WHERE b.restaurant_id = ${restaurantId}::uuid AND b.business_date < ${date}::date
          UNION
          SELECT p.business_date AS day FROM payments p
          JOIN bills b ON b.id = p.bill_id
          WHERE b.restaurant_id = ${restaurantId}::uuid AND p.business_date < ${date}::date
        ) d
        WHERE NOT EXISTS (
          SELECT 1 FROM day_closings dc
          WHERE dc.restaurant_id = ${restaurantId}::uuid
            AND dc.business_date = d.day AND dc.status = 'CLOSED'
        )
        ORDER BY d.day DESC
        LIMIT 31
      ) recent
      ORDER BY day
    `;
    return rows.map((row) => row.day.toISOString().slice(0, 10));
  }

  /** Flags raised inside the day's window, and what is still outstanding right now. */
  async attention(
    db: DayClosingDb,
    restaurantId: string,
    window: { startsAt: Date; endsAt: Date },
  ): Promise<AttentionCounts> {
    const [flags, openLossCases, wasteNeedsReview, openFoodIncidents] = await Promise.all([
      db.lossFlag.groupBy({
        by: ['kind'],
        where: { restaurantId, occurredAt: { gte: window.startsAt, lt: window.endsAt } },
        _count: { _all: true },
      }),
      db.lossCase.count({ where: { restaurantId, status: { in: ['OPEN', 'UNDER_REVIEW'] } } }),
      db.wasteEntry.count({ where: { restaurantId, status: 'NEEDS_REVIEW' } }),
      db.foodIncident.count({ where: { restaurantId, status: 'OPEN' } }),
    ]);
    const byKind = Object.fromEntries(LOSS_KINDS.map((kind) => [kind, 0])) as Record<
      (typeof LOSS_KINDS)[number],
      number
    >;
    for (const flag of flags) byKind[flag.kind] = flag._count._all;
    return {
      lossFlags: { total: Object.values(byKind).reduce((sum, n) => sum + n, 0), byKind },
      openLossCases,
      wasteNeedsReview,
      openFoodIncidents,
    };
  }

  /** Moves everything still open on `fromDate` or earlier to `toDate`; returns what moved. */
  async carryForward(
    db: DayClosingDb,
    restaurantId: string,
    fromDate: string,
    toDate: string,
  ): Promise<{ orders: number; bills: number }> {
    const orders = await db.$executeRaw`
      UPDATE orders SET business_date = ${toDate}::date
      WHERE restaurant_id = ${restaurantId}::uuid
        AND status IN ('OPEN', 'SUBMITTED') AND deleted_at IS NULL
        AND business_date <= ${fromDate}::date
    `;
    const bills = await db.$executeRaw`
      UPDATE bills SET business_date = ${toDate}::date
      WHERE restaurant_id = ${restaurantId}::uuid
        AND status = 'OPEN' AND business_date <= ${fromDate}::date
    `;
    return { orders, bills };
  }

  /** Creates the closing, or closes it again after a reopen. */
  upsertClosed(db: DayClosingDb, data: ClosedDayData): Promise<DayClosingRow> {
    const businessDate = toDateOnly(data.businessDate);
    const fields = {
      status: 'CLOSED' as const,
      openedAt: data.openedAt,
      closedAt: data.closedAt,
      closedByUserId: data.closedByUserId,
      lockedAt: data.closedAt,
      expectedTotals: data.expectedTotals as unknown as Prisma.InputJsonValue,
      attention: data.attention as unknown as Prisma.InputJsonValue,
      expectedCash: data.expectedCash,
      countedCash: data.countedCash,
      cashVariance: data.cashVariance,
      notes: data.notes,
      forceClosed: data.forceClosed,
      overrideReason: data.overrideReason,
      carriedOrders: data.carriedOrders,
      carriedBills: data.carriedBills,
      legacy: false,
    };
    return db.dayClosing.upsert({
      where: {
        restaurantId_businessDate: { restaurantId: data.restaurantId, businessDate },
      },
      create: { restaurantId: data.restaurantId, businessDate, ...fields },
      update: fields,
      include: rowInclude,
    });
  }

  markReopened(
    db: DayClosingDb,
    id: string,
    data: { reopenedAt: Date; reopenedByUserId: string; reopenReason: string },
  ): Promise<DayClosingRow> {
    return db.dayClosing.update({
      where: { id },
      data: { ...data, status: 'OPEN', lockedAt: null },
      include: rowInclude,
    });
  }

  async addEvent(
    db: DayClosingDb,
    event: {
      restaurantId: string;
      dayClosingId: string;
      kind: 'CLOSED' | 'FORCE_CLOSED' | 'REOPENED';
      actorId: string;
      reason: string | null;
      data: Prisma.InputJsonObject;
    },
  ): Promise<void> {
    await db.dayClosingEvent.create({ data: event });
  }

  /**
   * Active owners and managers who verified their WhatsApp number and opted in: the Owner role, or
   * a role holding `day-closing:manage`.
   */
  async whatsAppRecipients(restaurantId: string): Promise<WhatsAppRecipient[]> {
    const users = await this.prisma.user.findMany({
      where: {
        restaurantId,
        status: 'ACTIVE',
        waOptIn: true,
        waPhoneVerifiedAt: { not: null },
        waPhone: { not: null },
        role: {
          OR: [
            { isOwner: true },
            { permissions: { some: { permissionKey: Permission.DAY_CLOSING_MANAGE } } },
          ],
        },
      },
      select: { id: true, name: true, waPhone: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    return users.flatMap((user) =>
      user.waPhone ? [{ userId: user.id, name: user.name, phone: user.waPhone }] : [],
    );
  }
}
