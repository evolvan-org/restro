import { z } from 'zod';

/*
 * Loss Detective (REST-94): settings and service periods. Variance, cases and flags follow.
 */

const id = z.string().uuid();
const percent = z
  .string()
  .regex(/^\d{1,3}(\.\d{1,2})?$/, 'Use a percent with up to 2 decimals')
  .refine((value) => Number(value) <= 100, 'At most 100%');
const money = z.string().regex(/^\d{1,10}(\.\d{1,2})?$/, 'Use an amount with up to 2 decimals');

export const lossSettingsSchema = z
  .object({
    /** Allowed variance per ingredient unless the ingredient overrides it. */
    tolerancePct: z.string(),
    /** Critical (opens a case) at or above this percent … */
    criticalPct: z.string(),
    /** … and at or above this ₹ loss in the window. */
    criticalMinAmount: z.string(),
    /** New stock counts hide the expected quantity until submitted. */
    blindCountDefault: z.boolean(),
    /** Live flag: voids by one person in one service period. */
    flagRepeatedVoids: z.number().int(),
    /** Live flag: discount as a percent of the subtotal. */
    flagLargeDiscountPct: z.string(),
  })
  .strict();

export const updateLossSettingsRequestSchema = z
  .object({
    tolerancePct: percent.optional(),
    criticalPct: percent.optional(),
    criticalMinAmount: money.optional(),
    blindCountDefault: z.boolean().optional(),
    flagRepeatedVoids: z.number().int().min(1).max(50).optional(),
    flagLargeDiscountPct: percent.optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, 'Nothing to change');

/** Minutes from local midnight; an end at or before the start crosses midnight. */
const minuteOfDay = z.number().int().min(0).max(1440);

export const servicePeriodSchema = z
  .object({
    id,
    name: z.string(),
    startMinute: z.number().int(),
    endMinute: z.number().int(),
    sortOrder: z.number().int(),
  })
  .strict();
export const servicePeriodListResponseSchema = z.array(servicePeriodSchema);

const servicePeriodFields = z.object({
  name: z.string().trim().min(1, 'Enter a name').max(40),
  startMinute: minuteOfDay.refine((value) => value < 1440, 'Start before midnight'),
  endMinute: minuteOfDay,
});

export const createServicePeriodRequestSchema = servicePeriodFields
  .strict()
  .refine((value) => value.startMinute !== value.endMinute, {
    message: 'Start and end must differ',
    path: ['endMinute'],
  });
export const updateServicePeriodRequestSchema = servicePeriodFields
  .partial()
  .strict()
  .refine((value) => Object.keys(value).length > 0, 'Nothing to change');

export type LossSettings = z.infer<typeof lossSettingsSchema>;
export type UpdateLossSettingsRequest = z.infer<typeof updateLossSettingsRequestSchema>;
export type ServicePeriod = z.infer<typeof servicePeriodSchema>;
export type CreateServicePeriodRequest = z.infer<typeof createServicePeriodRequestSchema>;
export type UpdateServicePeriodRequest = z.infer<typeof updateServicePeriodRequestSchema>;
