/**
 * Chotu's question test set (REST-156 addendum). Each question names the data set and the input a
 * good answer uses. Dates are written for EVAL_TODAY; the live eval (`yarn workspace @rms/api
 * chotu:eval`) ignores them and checks the data set, grouping, mode and filters the model chose.
 * The CI spec (questions.integration.spec.ts) runs every expected call on seeded data and checks
 * `expect` against the summary the model would see.
 *
 * Add every question Chotu got wrong (see the assistant_misses table) here with its right call.
 */
export const EVAL_TODAY = '2026-12-11';

const LAST_MONTH = { from: '2026-11-01', to: '2026-11-30' };
const THIS_MONTH = { from: '2026-12-01', to: '2026-12-11' };
const THIS_WEEK = { from: '2026-12-07', to: '2026-12-11' };

export type EvalQuestion = {
  question: string;
  tool: 'sales' | 'dishes' | 'reservations' | 'voidsAndLoss' | 'waste' | 'stock';
  input: Record<string, unknown>;
  /** Partial summary expected from the CI seed (questions.integration.spec.ts). */
  expect?: Record<string, unknown>;
  /** Language the reply must be in; the live eval then runs the full answer and checks it. */
  reply?: 'english' | 'hindi';
};

export const EVAL_QUESTIONS: readonly EvalQuestion[] = [
  // ─── Voids & loss ──────────────────────────────────────────────────────────
  {
    question: 'which dish is mostly voided in past month',
    tool: 'voidsAndLoss',
    input: { ...LAST_MONTH, groupBy: 'dish', measures: ['voids'] },
    expect: { groups: [{ label: 'Butter Naan', voids: 2 }] },
  },
  {
    question: 'Which dish was voided most last month?',
    tool: 'voidsAndLoss',
    input: { ...LAST_MONTH, groupBy: 'dish', measures: ['voids'] },
    expect: { totals: { voids: 4 } },
  },
  {
    question: 'How much did we lose to voids last month?',
    tool: 'voidsAndLoss',
    input: { ...LAST_MONTH, measures: ['lossValue'] },
    expect: { totals: { lossValue: 550 } },
  },
  {
    question: 'Which staff member voids the most cooked food?',
    tool: 'voidsAndLoss',
    input: { ...LAST_MONTH, groupBy: 'voidedBy', filters: { cookedOnly: true } },
    expect: { totals: { voids: 2 } },
  },
  {
    question: 'Show me last month’s voids that ended up wasted',
    tool: 'voidsAndLoss',
    input: { ...LAST_MONTH, mode: 'list', filters: { lossBucket: ['WASTED'] } },
    expect: { voids: 1, lossValue: 250 },
  },
  {
    question: 'How many voids were never cooked last month?',
    tool: 'voidsAndLoss',
    input: { ...LAST_MONTH, filters: { lossBucket: ['NOT_COOKED'] } },
    expect: { totals: { voids: 2, lossValue: 0 } },
  },
  {
    question: 'Any loss flags this month?',
    tool: 'voidsAndLoss',
    input: { ...THIS_MONTH, measures: ['flags'] },
    expect: { totals: { flags: 0 } },
  },

  // ─── Sales ────────────────────────────────────────────────────────────────
  {
    question: 'What were our sales this month?',
    tool: 'sales',
    input: { ...THIS_MONTH },
    expect: { totals: { netSales: 850, bills: 2 } },
  },
  {
    question: 'Which table contributed the most revenue last month?',
    tool: 'sales',
    input: { ...LAST_MONTH, groupBy: 'table', measures: ['netSales'] },
    expect: {
      groups: [
        { label: 'T2', netSales: 1100 },
        { label: 'T1', netSales: 500 },
      ],
    },
  },
  {
    question: 'Show me sales by day this week',
    tool: 'sales',
    input: { ...THIS_WEEK, groupBy: 'day', measures: ['netSales'] },
    expect: { totals: { netSales: 500 } },
  },
  {
    question: 'Lunch or dinner, which makes more money?',
    tool: 'sales',
    input: { ...LAST_MONTH, groupBy: 'servicePeriod', measures: ['netSales'] },
  },
  {
    question: 'How much came in by cash, card and UPI this month?',
    tool: 'sales',
    input: { ...THIS_MONTH, groupBy: 'paymentMethod', measures: ['collected'] },
  },
  {
    question: 'How much discount did we give this month?',
    tool: 'sales',
    input: { ...THIS_MONTH, measures: ['discount', 'discountedBills'] },
    expect: { totals: { discount: 100, discountedBills: 1 } },
  },
  {
    question: 'What is our average bill this month?',
    tool: 'sales',
    input: { ...THIS_MONTH, measures: ['avgBill'] },
    expect: { totals: { avgBill: 425 } },
  },
  {
    question: 'How many bills were cancelled last month and why?',
    tool: 'sales',
    input: { ...LAST_MONTH, groupBy: 'cancelReason', measures: ['cancelledBills'] },
    expect: { totals: { cancelledBills: 0 } },
  },
  {
    question: 'Which day of the week is our busiest?',
    tool: 'sales',
    // Bills or net sales are both fair readings of "busiest".
    input: { ...LAST_MONTH, groupBy: 'weekday' },
  },
  {
    question: 'Did sales go up compared to last month?',
    tool: 'sales',
    input: { ...THIS_MONTH, compareWithPrevious: true },
  },

  // ─── Dishes ───────────────────────────────────────────────────────────────
  {
    question: 'Top 5 dishes last month',
    tool: 'dishes',
    input: { ...LAST_MONTH, groupBy: 'dish', limit: 5 },
    expect: { groups: [{ label: 'Butter Naan', quantity: 4 }] },
  },
  {
    question: 'Which dishes sold the least this month?',
    tool: 'dishes',
    input: { ...THIS_MONTH, groupBy: 'dish', sort: 'bottom', measures: ['quantity'] },
    expect: { groups: [{ label: 'Dal Makhani', quantity: 1 }] },
  },
  {
    question: 'Which category sells the most?',
    tool: 'dishes',
    input: { ...LAST_MONTH, groupBy: 'category', measures: ['netSales'] },
    expect: { groups: [{ label: 'Mains', netSales: 1600 }] },
  },
  {
    question: 'Which dishes are highly re-ordered in the same visit?',
    tool: 'dishes',
    input: { ...LAST_MONTH, reorder: 'againSameVisit' },
  },
  {
    question: 'Which dishes do guests come back for?',
    tool: 'dishes',
    input: { ...LAST_MONTH, reorder: 'repeatGuests' },
  },
  {
    question: 'How many paneer tikka did we sell this month?',
    tool: 'dishes',
    input: { ...THIS_MONTH, filters: { dish: 'paneer tikka' }, measures: ['quantity'] },
    expect: { totals: { quantity: 2 } },
  },

  // ─── Waste ────────────────────────────────────────────────────────────────
  {
    question: 'How much did we waste this week?',
    tool: 'waste',
    input: { ...THIS_WEEK },
    expect: { totals: { cost: 300, entries: 2 } },
  },
  {
    question: 'What do we waste the most this month?',
    tool: 'waste',
    input: { ...THIS_MONTH, groupBy: 'item', measures: ['cost'] },
    expect: { groups: [{ label: 'Milk (kg)', cost: 250 }] },
  },
  {
    question: 'Why are we wasting food? Break it down by reason',
    tool: 'waste',
    input: { ...THIS_MONTH, groupBy: 'reason' },
  },
  {
    question: 'Is waste up compared with last week?',
    tool: 'waste',
    input: { ...THIS_WEEK, compareWithPrevious: true },
  },

  // ─── Reservations ─────────────────────────────────────────────────────────
  {
    question: 'Which reservations were created on 25th December?',
    tool: 'reservations',
    input: { from: '2025-12-25', to: '2025-12-25', dateField: 'created', mode: 'list' },
    expect: { bookings: 1 },
  },
  {
    question: 'How many covers are booked this month?',
    tool: 'reservations',
    input: { ...THIS_MONTH, measures: ['covers'] },
    expect: { totals: { covers: 6 } },
  },
  {
    question: 'What is our no-show rate this month?',
    tool: 'reservations',
    input: { ...THIS_MONTH, measures: ['noShowRate'] },
    expect: { totals: { noShowRate: 50 } },
  },
  {
    question: 'Who are our most frequent guests?',
    tool: 'reservations',
    input: { ...THIS_MONTH, groupBy: 'guest' },
  },
  {
    question: 'Bookings by party size this month',
    tool: 'reservations',
    input: { ...THIS_MONTH, groupBy: 'partySize', measures: ['bookings'] },
  },

  // ─── Reply language ───────────────────────────────────────────────────────
  {
    question: 'sales today?',
    tool: 'sales',
    input: { from: EVAL_TODAY, to: EVAL_TODAY },
    reply: 'english',
  },
  {
    question: 'top dishes',
    tool: 'dishes',
    input: { ...THIS_MONTH, groupBy: 'dish' },
    reply: 'english',
  },
  {
    question: 'pichle mahine sabse zyada kaunsi dish void hui?',
    tool: 'voidsAndLoss',
    input: { ...LAST_MONTH, groupBy: 'dish', measures: ['voids'] },
    reply: 'hindi',
  },

  // ─── Stock ────────────────────────────────────────────────────────────────
  {
    question: 'What is running low in stock?',
    tool: 'stock',
    input: { filters: { lowOnly: true } },
    expect: { lowItems: 1 },
  },
  {
    question: 'How much is our stock worth?',
    tool: 'stock',
    input: { mode: 'summary', measures: ['stockValue'] },
    expect: { totals: { stockValue: 1600 } },
  },
];

/** The parts of an input the live eval compares (dates depend on the day it runs). */
export function inputShape(input: Record<string, unknown>): Record<string, unknown> {
  const shape: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    if (key === 'from' || key === 'to' || key === 'limit') continue;
    if (key === 'measures') {
      if (Array.isArray(value)) shape.firstMeasure = value[0];
      continue;
    }
    shape[key] = value;
  }
  return shape;
}
