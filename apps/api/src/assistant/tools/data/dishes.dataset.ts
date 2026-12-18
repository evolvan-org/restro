import { Prisma } from '@rms/db';
import { Permission } from '@rms/permissions';
import { z } from 'zod';

import { defineDataset, type Fact } from '../dataset';
import { csvName, links, rangeLabel } from '../shared';
import { inList, NAMES, ORDER_JOINS, paidBillsWhere } from '../sql';
import { ORDER_DIMENSIONS, ORDER_FILTERS } from './common';

const SOLD = Prisma.sql`(oi.quantity - oi.voided_quantity)`;
const REVENUE = Prisma.sql`(${SOLD} * oi.unit_price)`;

const soldLines: Fact = {
  from: () => Prisma.sql`bills b
    JOIN orders o ON o.id = b.order_id AND o.restaurant_id = b.restaurant_id
    JOIN order_items oi ON oi.order_id = b.order_id
    JOIN menu_items mi ON mi.id = oi.menu_item_id
    JOIN menu_categories mc ON mc.id = mi.category_id
    ${ORDER_JOINS}`,
  where: (rid, range) =>
    Prisma.sql`${paidBillsWhere(rid, range!)} AND oi.status = 'ACTIVE' AND oi.quantity > oi.voided_quantity`,
  time: () => ({ column: 'b.paid_at', kind: 'instant' }),
  restaurantColumn: 'b.restaurant_id',
  dimensions: ['dish', 'category', 'table', 'section', 'staff'],
  filters: ['dish', 'category', 'table', 'section', 'staff'],
  timeNote: (tz) =>
    `Dishes on bills paid in the range, by the local time the bill was paid (${tz}).`,
  measures: {
    quantity: {
      label: 'Sold',
      unit: 'count',
      additive: true,
      sql: Prisma.sql`COALESCE(SUM(${SOLD}), 0)`,
      note: 'Sold = quantity on paid bills minus voided quantity.',
    },
    netSales: {
      label: 'Net sales',
      unit: 'money',
      additive: true,
      sql: Prisma.sql`COALESCE(SUM(${REVENUE}), 0)`,
      note: 'Dish net sales = sold quantity × the price on the order, before GST and bill discounts.',
    },
    orders: {
      label: 'Orders',
      unit: 'count',
      additive: true,
      sql: Prisma.sql`COUNT(DISTINCT oi.order_id)`,
      note: 'Orders = paid visits that had the dish.',
    },
    menuPrice: {
      label: 'Menu price',
      unit: 'money',
      additive: false,
      sql: Prisma.sql`MAX(mi.price)`,
      note: 'Menu price = the dish’s current price on the menu (meaningful per dish, not per category). Only dishes sold in the range appear.',
    },
    share: {
      label: 'Share of sales',
      unit: 'percent',
      additive: false,
      sql: Prisma.sql`COALESCE(SUM(${REVENUE}) / NULLIF(SUM(SUM(${REVENUE})) OVER (), 0) * 100, 0)`,
      note: 'Share = the group’s dish net sales ÷ all dish net sales matching the filters.',
    },
  },
};

export const dishes = defineDataset({
  name: 'dishes',
  title: 'Dishes',
  permission: Permission.REPORT_READ,
  domain: 'menu performance',
  description:
    'Dishes sold on paid bills: quantity, net sales, orders, share of sales. Group by dish, category, table, section, staff or time; sort top or bottom (bottom lists include active dishes that sold nothing). Set `reorder` for re-order metrics (ordered again in the same visit, or by the same guest on 2+ visits).',
  link: () => links.menu,
  facts: [soldLines],
  defaultMeasures: ['quantity', 'netSales'],
  extraInput: {
    reorder: z
      .enum(['againSameVisit', 'repeatGuests'])
      .optional()
      .describe(
        'againSameVisit = dishes ordered again later in the same visit; repeatGuests = dishes the same guest ordered on 2+ visits. Ignores measures, groupBy and filters.',
      ),
  },
  dimensions: {
    dish: {
      label: 'Dish',
      key: Prisma.sql`mi.name`,
      allValues: (rid, filters) => Prisma.sql`
        SELECT mi.name AS key FROM menu_items mi
        JOIN menu_categories mc ON mc.id = mi.category_id
        LEFT JOIN orders o ON false
        LEFT JOIN restaurant_tables t ON false
        LEFT JOIN dining_sections s ON false
        LEFT JOIN users ou ON false
        WHERE mi.restaurant_id = ${rid}::uuid AND mi.is_active AND ${filters}`,
    },
    category: { label: 'Category', key: Prisma.sql`mc.name` },
    ...ORDER_DIMENSIONS,
  },
  filters: {
    dish: {
      kind: 'name',
      describe: 'Dish name',
      candidates: NAMES.dishes,
      condition: inList(Prisma.sql`mi.name`),
    },
    category: {
      kind: 'name',
      describe: 'Menu category name',
      candidates: NAMES.categories,
      condition: inList(Prisma.sql`mc.name`),
    },
    ...ORDER_FILTERS,
  },
  async custom(ctx, range, input) {
    if (!input.reorder || !range) return null;
    const rid = ctx.actor.restaurantId;
    const limit = input.limit;
    const base = {
      subtitle: rangeLabel(range.from, range.to),
      link: links.menu,
      csvName: csvName(`dishes-${String(input.reorder)}`, range),
    };
    if (input.reorder === 'againSameVisit') {
      const rows = await ctx.repo.againSameVisit(rid, range, limit);
      return {
        cards: [
          {
            ...base,
            id: 'dishes:reorder',
            kind: 'bars',
            title: 'Ordered again in the same visit',
            interpretation:
              'Of paid visits with 2+ kitchen tickets that had the dish, the share where it was on 2 or more tickets (one ticket with quantity 2 doesn’t count).',
            unit: 'percent',
            insight: null,
            highlightTop: 1,
            bars: rows.map((row) => ({ label: row.name, value: row.pct })),
          },
        ],
        followUps: [],
        summary: {
          dataset: 'dishes',
          reorder: 'againSameVisit',
          range: { from: range.from, to: range.to },
          dishes: rows.map((row) => ({ label: row.name, pct: row.pct, visits: row.orders })),
        },
      };
    }
    const rows = await ctx.repo.repeatGuests(rid, range, limit);
    return {
      cards: [
        {
          ...base,
          id: 'dishes:reorder',
          kind: 'bars',
          title: 'Ordered by the same guest on 2+ visits',
          interpretation:
            'Guests who had the dish on two or more paid visits. Only reservation and QR guests are identifiable, so anonymous walk-ins aren’t counted.',
          unit: 'count',
          insight: null,
          highlightTop: 1,
          bars: rows.map((row) => ({ label: row.name, value: row.guests })),
        },
      ],
      followUps: [],
      summary: {
        dataset: 'dishes',
        reorder: 'repeatGuests',
        range: { from: range.from, to: range.to },
        dishes: rows.map((row) => ({ label: row.name, guests: row.guests })),
      },
    };
  },
});
