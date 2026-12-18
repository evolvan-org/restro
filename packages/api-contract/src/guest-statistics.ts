import { z } from 'zod';

import { billTotalsParamsSchema, validateBillDateRange } from './bills';
import { dateOnlySchema, paginatedResponseSchema, paginationQuerySchema } from './common';

/** A lapsed regular has at least this many lifetime visits... */
export const LAPSED_MIN_VISITS = 3;
/** ...and their last visit was at least this many days ago. */
export const LAPSED_AFTER_DAYS = 60;

export const guestStatisticsViewSchema = z.enum([
  'TOP_SPENDERS',
  'MOST_FREQUENT',
  'LAPSED',
  'NO_SHOWS',
]);
export type GuestStatisticsView = z.infer<typeof guestStatisticsViewSchema>;

const guestMoneySchema = z.string().regex(/^\d{1,12}\.\d{2}$/);
const rangeSchema = z.object({ from: dateOnlySchema, to: dateOnlySchema });

/** Same range fields as the table totals query, without the table filter. */
export const guestRangeParamsSchema = billTotalsParamsSchema.omit({ tableId: true });

/** Supply a `preset`, or `from` and `to`, or nothing (all time). */
function validateGuestRange(
  query: { preset?: string | undefined; from?: string | undefined; to?: string | undefined },
  context: z.RefinementCtx,
): void {
  if (query.preset !== undefined && (query.from !== undefined || query.to !== undefined)) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['preset'],
      message: 'Use either a preset or from/to dates, not both',
    });
    return;
  }
  validateBillDateRange(query, context);
}

export const guestRangeQuerySchema = guestRangeParamsSchema.superRefine(validateGuestRange);

/** Field shape of the guest list query, for OpenAPI. Validate with `guestStatisticsQuerySchema`. */
export const guestStatisticsParamsSchema = guestRangeParamsSchema
  .merge(paginationQuerySchema)
  .extend({
    view: guestStatisticsViewSchema.default('TOP_SPENDERS'),
    search: z.string().trim().max(80).optional().describe('Guest name or phone number'),
  })
  .strict();
export const guestStatisticsQuerySchema =
  guestStatisticsParamsSchema.superRefine(validateGuestRange);

// Response schemas are not .strict(): a field added to the API must not break older clients.
export const guestStatisticsRowSchema = z.object({
  id: z.string().uuid(),
  guestName: z.string(),
  phoneNumber: z.string(),
  spend: guestMoneySchema,
  visits: z.number().int().nonnegative(),
  /** Spend ÷ visits where the guest was the main guest; null if there were none. */
  averageBill: guestMoneySchema.nullable(),
  /** Lifetime last visit (ISO instant), regardless of the selected dates. */
  lastVisitAt: z.string().nullable(),
  noShows: z.number().int().nonnegative(),
  cancellations: z.number().int().nonnegative(),
});

export const guestStatisticsResponseSchema = paginatedResponseSchema(
  guestStatisticsRowSchema,
).extend({
  currency: z.string().length(3),
  timezone: z.string(),
  range: rangeSchema,
});

export const guestSummarySchema = z.object({
  range: rangeSchema,
  currency: z.string().length(3),
  activeGuests: z.number().int().nonnegative(),
  newGuests: z.number().int().nonnegative(),
  returningGuests: z.number().int().nonnegative(),
  /** Returning ÷ active guests, one decimal; null when nobody visited. */
  repeatRatePercent: z.number().nullable(),
  guestSpend: guestMoneySchema,
  /** Paid sales in range whose bill has no guest attached. */
  unlinkedSales: guestMoneySchema,
});

export const guestDetailSchema = z.object({
  id: z.string().uuid(),
  guestName: z.string(),
  phoneNumber: z.string(),
  currency: z.string().length(3),
  timezone: z.string(),
  spend: guestMoneySchema,
  visits: z.number().int().nonnegative(),
  averageBill: guestMoneySchema.nullable(),
  firstVisitAt: z.string().nullable(),
  lastVisitAt: z.string().nullable(),
  noShows: z.number().int().nonnegative(),
  cancellations: z.number().int().nonnegative(),
  feedback: z.object({
    average: z.number().nullable(),
    count: z.number().int().nonnegative(),
  }),
  favouriteDishes: z.array(
    z.object({
      menuItemId: z.string().uuid(),
      name: z.string(),
      quantity: z.number().int().nonnegative(),
    }),
  ),
  recentVisits: z.array(
    z.object({
      visitId: z.string().uuid(),
      paidAt: z.string(),
      tableNumber: z.string().nullable(),
      /** The table's bill, even when the guest only joined the table. */
      amount: guestMoneySchema,
      isMainGuest: z.boolean(),
    }),
  ),
});

export type GuestStatisticsQuery = z.infer<typeof guestStatisticsQuerySchema>;
export type GuestRangeQuery = z.infer<typeof guestRangeQuerySchema>;
export type GuestStatisticsRow = z.infer<typeof guestStatisticsRowSchema>;
export type GuestStatisticsResponse = z.infer<typeof guestStatisticsResponseSchema>;
export type GuestSummary = z.infer<typeof guestSummarySchema>;
export type GuestDetail = z.infer<typeof guestDetailSchema>;
