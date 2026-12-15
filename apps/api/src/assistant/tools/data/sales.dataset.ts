import { Prisma } from '@rms/db';
import { Permission } from '@rms/permissions';

import { defineDataset, type Fact } from '../dataset';
import { links } from '../shared';
import { inRange, ORDER_JOINS, paidBillsWhere } from '../sql';
import { ORDER_DIMENSIONS, ORDER_FILTERS } from './common';

const NET = Prisma.sql`(b.subtotal - b.discount_amount)`;
const METHOD_LABELS: Record<string, string> = { CASH: 'Cash', CARD: 'Card', UPI: 'UPI' };
const ORDER_ONLY = ['table', 'section', 'staff'] as const;

const paidBills: Fact = {
  from: () => Prisma.sql`bills b
    JOIN orders o ON o.id = b.order_id AND o.restaurant_id = b.restaurant_id
    LEFT JOIN reservations res ON res.id = o.reservation_id
    ${ORDER_JOINS}`,
  where: (rid, range) => paidBillsWhere(rid, range!),
  time: () => ({ column: 'b.paid_at', kind: 'instant' }),
  restaurantColumn: 'b.restaurant_id',
  dimensions: ORDER_ONLY,
  filters: ORDER_ONLY,
  timeNote: (tz) => `Paid bills by the local time they were paid (${tz}).`,
  measures: {
    netSales: {
      label: 'Net sales',
      unit: 'money',
      additive: true,
      sql: Prisma.sql`COALESCE(SUM(${NET}), 0)`,
      note: 'Net sales = bill subtotal minus discount on PAID bills, before GST.',
    },
    grossSales: {
      label: 'Incl. GST',
      unit: 'money',
      additive: true,
      sql: Prisma.sql`COALESCE(SUM(b.total_amount), 0)`,
      note: 'Incl. GST = the bill total the guest paid (after discount, with GST).',
    },
    bills: { label: 'Bills', unit: 'count', additive: true, sql: Prisma.sql`COUNT(*)` },
    covers: {
      label: 'Covers',
      unit: 'count',
      additive: true,
      sql: Prisma.sql`COALESCE(SUM(COALESCE(o.guest_count, res.party_size, 0)), 0)`,
      note: 'Covers = guests on the order (or the booking’s party size).',
    },
    avgBill: {
      label: 'Avg bill',
      unit: 'money',
      additive: false,
      sql: Prisma.sql`SUM(${NET}) / NULLIF(COUNT(*), 0)`,
      note: 'Avg bill = net sales ÷ paid bills.',
    },
    discount: {
      label: 'Discount given',
      unit: 'money',
      additive: true,
      sql: Prisma.sql`COALESCE(SUM(b.discount_amount), 0)`,
    },
    discountedBills: {
      label: 'Bills discounted',
      unit: 'count',
      additive: true,
      sql: Prisma.sql`COUNT(*) FILTER (WHERE b.discount_amount > 0)`,
    },
  },
};

const payments: Fact = {
  from: () => Prisma.sql`payments p
    JOIN bills b ON b.id = p.bill_id
    JOIN orders o ON o.id = b.order_id AND o.restaurant_id = b.restaurant_id
    ${ORDER_JOINS}`,
  where: (rid, range) =>
    Prisma.sql`b.restaurant_id = ${rid}::uuid AND p.status = 'COMPLETED'
      AND ${inRange('COALESCE(p.paid_at, p.created_at)', range!)}`,
  time: () => ({ column: 'COALESCE(p.paid_at, p.created_at)', kind: 'instant' }),
  restaurantColumn: 'b.restaurant_id',
  dimensions: ['paymentMethod', ...ORDER_ONLY],
  filters: ['paymentMethod', ...ORDER_ONLY],
  timeNote: (tz) => `Completed payments by the local time they were taken (${tz}).`,
  measures: {
    collected: {
      label: 'Collected',
      unit: 'money',
      additive: true,
      sql: Prisma.sql`COALESCE(SUM(p.amount), 0)`,
      note: 'Collected = completed payments, including GST; tips are separate.',
    },
    tips: {
      label: 'Tips',
      unit: 'money',
      additive: true,
      sql: Prisma.sql`COALESCE(SUM(p.tip_amount), 0)`,
    },
    payments: { label: 'Payments', unit: 'count', additive: true, sql: Prisma.sql`COUNT(*)` },
  },
};

/** Each cancelled bill once, dated by its latest CANCELLED event. */
const cancelledBills: Fact = {
  from: (rid) => Prisma.sql`(
      SELECT DISTINCT ON (b.id) b.id, b.order_id, b.restaurant_id, b.subtotal,
        e.created_at AS cancelled_at,
        COALESCE(NULLIF(e.reason, ''), NULLIF(b.cancellation_reason, ''), 'No reason given') AS reason
      FROM bill_events e
      JOIN bills b ON b.id = e.bill_id AND b.restaurant_id = e.restaurant_id
      WHERE e.restaurant_id = ${rid}::uuid AND e.kind = 'CANCELLED' AND b.status = 'CANCELLED'
      ORDER BY b.id, e.created_at DESC
    ) cb
    JOIN orders o ON o.id = cb.order_id AND o.restaurant_id = cb.restaurant_id
    ${ORDER_JOINS}`,
  where: (rid, range) =>
    Prisma.sql`cb.restaurant_id = ${rid}::uuid AND ${inRange('cb.cancelled_at', range!)}`,
  time: () => ({ column: 'cb.cancelled_at', kind: 'instant' }),
  restaurantColumn: 'cb.restaurant_id',
  dimensions: ['cancelReason', ...ORDER_ONLY],
  filters: [...ORDER_ONLY],
  timeNote: (tz) => `Cancelled bills by the local time they were cancelled (${tz}).`,
  measures: {
    cancelledBills: {
      label: 'Bills cancelled',
      unit: 'count',
      additive: true,
      sql: Prisma.sql`COUNT(*)`,
    },
    cancelledValue: {
      label: 'Cancelled value',
      unit: 'money',
      additive: true,
      sql: Prisma.sql`COALESCE(SUM(cb.subtotal), 0)`,
      note: 'Cancelled value = the cancelled bills’ subtotal before GST.',
    },
  },
};

export const sales = defineDataset({
  name: 'sales',
  title: 'Sales',
  permission: Permission.REPORT_READ,
  domain: 'sales and billing',
  description:
    'Bills and money: net sales, incl. GST, bills, covers, avg bill, discounts, payments collected and tips, cancelled bills. Group by time (day, week, month, weekday, hour, service period), table, section or staff who opened the order. Money by payment method (cash, card, UPI) = measure "collected" grouped by paymentMethod; cancel reasons = "cancelledBills" grouped by cancelReason.',
  link: (range) => (range ? links.billing(range) : null),
  facts: [paidBills, payments, cancelledBills],
  defaultMeasures: ['netSales', 'bills', 'avgBill'],
  dimensions: {
    ...ORDER_DIMENSIONS,
    paymentMethod: {
      label: 'Payment method',
      key: Prisma.sql`p.payment_method::text`,
      labels: METHOD_LABELS,
    },
    cancelReason: { label: 'Cancel reason', key: Prisma.sql`cb.reason` },
  },
  filters: {
    ...ORDER_FILTERS,
    paymentMethod: {
      kind: 'values',
      describe: 'Payment methods',
      values: ['CASH', 'CARD', 'UPI'],
      condition: (values) => Prisma.sql`p.payment_method::text IN (${Prisma.join(values)})`,
    },
  },
  // Revenue by table or section also fetches covers for "T4 brought 30% of revenue from 22% of covers".
  hiddenMeasures: (input) =>
    (input.groupBy === 'table' || input.groupBy === 'section') &&
    (input.measures ?? ['netSales']).includes('netSales')
      ? ['netSales', 'covers']
      : [],
  insight(groups, input) {
    if (input.groupBy !== 'table' && input.groupBy !== 'section') return null;
    const net = groups.reduce((sum, g) => sum + (g.values.netSales ?? 0), 0);
    const covers = groups.reduce((sum, g) => sum + (g.values.covers ?? 0), 0);
    const top = [...groups].sort((a, b) => (b.values.netSales ?? 0) - (a.values.netSales ?? 0))[0];
    if (!top || !net) return null;
    const netShare = Math.round(((top.values.netSales ?? 0) / net) * 100);
    const coverShare = covers ? Math.round(((top.values.covers ?? 0) / covers) * 100) : null;
    return coverShare === null
      ? `${top.label} brought ${netShare}% of revenue`
      : `${top.label} brought ${netShare}% of revenue from ${coverShare}% of covers`;
  },
  followUps: ['and last month?'],
});
