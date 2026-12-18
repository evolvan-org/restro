import {
  type DayClosingAttention,
  dayClosingAttentionSchema,
  type DayClosingRecord,
  type DayClosingTotals,
  dayClosingTotalsSchema,
} from '@rms/api-contract';

import { fromDateOnly } from '../common/database/business-day';
import type { DayClosingRow, RestaurantDayContext } from './day-closing.repository';

export const EMPTY_TOTALS: DayClosingTotals = {
  bills: {
    paidCount: 0,
    cancelledCount: 0,
    cancelledTotal: '0.00',
    subtotal: '0.00',
    discount: '0.00',
    taxableValue: '0.00',
    gst: '0.00',
    total: '0.00',
  },
  tips: '0.00',
  methods: { CASH: '0.00', CARD: '0.00', UPI: '0.00' },
  payments: 0,
};

export const EMPTY_ATTENTION: DayClosingAttention = {
  lossFlags: {
    total: 0,
    byKind: {
      VOID_AFTER_COOKING: 0,
      REPEATED_VOIDS: 0,
      BILL_CANCELLED_AFTER_COOKING: 0,
      LARGE_DISCOUNT: 0,
    },
  },
  openLossCases: 0,
  wasteNeedsReview: 0,
  openFoodIncidents: 0,
  cancelledBills: 0,
  cashVarianceAlert: false,
  carriedOrders: 0,
  carriedBills: 0,
};

/** The stored snapshot as the contract shape. Legacy days carry none, so they read as zeros. */
export function toRecord(
  row: DayClosingRow,
  restaurant: Pick<RestaurantDayContext, 'name' | 'currency' | 'timezone'>,
): DayClosingRecord {
  const totals = dayClosingTotalsSchema.safeParse(row.expectedTotals);
  const attention = dayClosingAttentionSchema.safeParse(row.attention);
  return {
    id: row.id,
    businessDate: fromDateOnly(row.businessDate),
    status: row.status,
    openedAt: row.openedAt.toISOString(),
    closedAt: row.closedAt?.toISOString() ?? null,
    closedBy: row.closedBy,
    expectedCash: row.expectedCash.toFixed(2),
    countedCash: row.countedCash?.toFixed(2) ?? null,
    cashVariance: row.cashVariance?.toFixed(2) ?? null,
    totals: totals.success ? totals.data : EMPTY_TOTALS,
    attention: attention.success ? attention.data : EMPTY_ATTENTION,
    notes: row.notes,
    forceClosed: row.forceClosed,
    overrideReason: row.overrideReason,
    carriedOrders: row.carriedOrders,
    carriedBills: row.carriedBills,
    legacy: row.legacy,
    reopenedAt: row.reopenedAt?.toISOString() ?? null,
    reopenedBy: row.reopenedBy,
    reopenReason: row.reopenReason,
    restaurantName: restaurant.name,
    currency: restaurant.currency,
    timezone: restaurant.timezone,
  };
}
