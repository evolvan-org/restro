import {
  DEFAULT_ARRIVING_SOON_MINUTES,
  DEFAULT_CLEANING_TARGET_MINUTES,
  DEFAULT_RESERVATION_GRACE_MINUTES,
  DEFAULT_TURN_TARGET_MINUTES,
  MAX_ARRIVING_SOON_MINUTES,
  MAX_CLEANING_TARGET_MINUTES,
  MAX_RESERVATION_GRACE_MINUTES,
  MAX_TURN_TARGET_MINUTES,
  MIN_ARRIVING_SOON_MINUTES,
  MIN_CLEANING_TARGET_MINUTES,
  MIN_RESERVATION_GRACE_MINUTES,
  MIN_TURN_TARGET_MINUTES,
} from '@rms/shared';
import { z } from 'zod';
import { pegPresetsSchema } from './liquor-pegs';

export const GST_NUMBER_MAX_LENGTH = 50;
export const GST_RATE_MIN = 0;
export const GST_RATE_MAX = 100;

const SUPPORTED_CURRENCIES = new Set(Intl.supportedValuesOf('currency'));

function isValidTimezone(value: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

/** The database column is Decimal(5,2), so at most two decimal places are stored. */
function hasAtMostTwoDecimals(value: number): boolean {
  return Math.abs(value * 100 - Math.round(value * 100)) < 1e-9;
}

const nameSchema = z
  .string()
  .trim()
  .min(1, 'Restaurant name is required')
  .max(255, 'Restaurant name must be 255 characters or fewer');

const currencySchema = z
  .string()
  .trim()
  .toUpperCase()
  .refine(
    (code) => SUPPORTED_CURRENCIES.has(code),
    'Enter a valid ISO 4217 currency code, e.g. INR',
  )
  .describe('ISO 4217 currency code; normalized to uppercase');

const timezoneSchema = z
  .string()
  .trim()
  .min(1, 'Timezone is required')
  .max(100, 'Timezone must be 100 characters or fewer')
  .refine(isValidTimezone, 'Enter a valid IANA timezone, e.g. Asia/Kolkata');

/** A tax rate in percent (0-100, up to 2 decimal places). */
function taxRateSchema(label: string, description: string) {
  const range = `${label} must be between ${GST_RATE_MIN} and ${GST_RATE_MAX}`;
  return z
    .number({ invalid_type_error: `${label} must be a number` })
    .min(GST_RATE_MIN, range)
    .max(GST_RATE_MAX, range)
    .refine(hasAtMostTwoDecimals, `${label} can have at most 2 decimal places`)
    .describe(description);
}

const gstRateSchema = taxRateSchema(
  'GST rate',
  'Food GST rate in percent (0-100, up to 2 decimal places); CGST + SGST, split equally',
);

export const restaurantSettingsSchema = z
  .object({
    name: nameSchema,
    currency: currencySchema,
    timezone: timezoneSchema,
    gstNumber: z
      .string()
      .trim()
      .max(GST_NUMBER_MAX_LENGTH, `GST number must be ${GST_NUMBER_MAX_LENGTH} characters or fewer`)
      .nullable()
      .transform((value) => value || null)
      .describe('Optional tax identifier; an empty value clears it'),
    defaultGstRate: gstRateSchema,
    liquorVatRate: taxRateSchema(
      'Liquor VAT rate',
      'State VAT on liquor in percent (0-100, up to 2 decimal places); liquor is outside GST',
    ),
    maxDiscountPercent: z
      .number({ invalid_type_error: 'Staff discount limit must be a number' })
      .min(0, 'Staff discount limit must be between 0 and 100')
      .max(100, 'Staff discount limit must be between 0 and 100')
      .refine(hasAtMostTwoDecimals, 'Staff discount limit can have at most 2 decimal places')
      .describe("Staff discount limit: above it needs a manager's approval"),
    serviceChargeEnabled: z
      .boolean()
      .describe('Optional service charge on new bills; guests can ask for it to be removed'),
    serviceChargePercent: z
      .number({ invalid_type_error: 'Service charge must be a number' })
      .min(0, 'Service charge must be between 0 and 100')
      .max(100, 'Service charge must be between 0 and 100')
      .refine(hasAtMostTwoDecimals, 'Service charge can have at most 2 decimal places')
      .describe('Service charge in percent of (subtotal − discount); never taxed'),
    address: z
      .string()
      .trim()
      .max(500)
      .nullable()
      .transform((value) => value || null),
  })
  .strict();

const reservationGraceMessage = `Late arrival grace must be a whole number of minutes between ${MIN_RESERVATION_GRACE_MINUTES} and ${MAX_RESERVATION_GRACE_MINUTES}`;

/** REST-143: how long a table stays Reserved after the booking time before it becomes a no-show. */
export const reservationGraceMinutesSchema = z
  .number({ invalid_type_error: reservationGraceMessage })
  .int(reservationGraceMessage)
  .min(MIN_RESERVATION_GRACE_MINUTES, reservationGraceMessage)
  .max(MAX_RESERVATION_GRACE_MINUTES, reservationGraceMessage)
  .describe(
    `Minutes a table stays Reserved after the booking time before the booking is marked a no-show (default ${DEFAULT_RESERVATION_GRACE_MINUTES})`,
  );

/** A whole number of minutes in [min, max], with one message for every failure. */
function minutesSchema(label: string, min: number, max: number, description: string) {
  const message = `${label} must be a whole number of minutes between ${min} and ${max}`;
  return z
    .number({ required_error: message, invalid_type_error: message })
    .int(message)
    .min(min, message)
    .max(max, message)
    .describe(description);
}

/** REST-150: an OCCUPIED table is flagged "long-seated" once seated this long. */
export const turnTargetMinutesSchema = minutesSchema(
  'Turn target',
  MIN_TURN_TARGET_MINUTES,
  MAX_TURN_TARGET_MINUTES,
  `Minutes a table may stay Occupied before the floor board flags it as long-seated (default ${DEFAULT_TURN_TARGET_MINUTES})`,
);

/** REST-150: a NEEDS_CLEANING table is flagged "cleaning overdue" once waiting this long. */
export const cleaningTargetMinutesSchema = minutesSchema(
  'Cleaning target',
  MIN_CLEANING_TARGET_MINUTES,
  MAX_CLEANING_TARGET_MINUTES,
  `Minutes a table may stay in Needs cleaning before the floor board flags it as overdue (default ${DEFAULT_CLEANING_TARGET_MINUTES})`,
);

/** REST-150: a RESERVED table is flagged when its guest is due within this window. */
export const arrivingSoonMinutesSchema = minutesSchema(
  'Arriving-soon window',
  MIN_ARRIVING_SOON_MINUTES,
  MAX_ARRIVING_SOON_MINUTES,
  `Minutes before a booking when the floor board flags the reserved table as arriving soon (default ${DEFAULT_ARRIVING_SOON_MINUTES})`,
);

/** REST-150: every table-status timing on the floor board, set together on one settings page. */
export const floorBoardSettingsSchema = z
  .object({
    turnTargetMinutes: turnTargetMinutesSchema,
    cleaningTargetMinutes: cleaningTargetMinutesSchema,
    arrivingSoonMinutes: arrivingSoonMinutesSchema,
    reservationGraceMinutes: reservationGraceMinutesSchema,
  })
  .strict();

export const updateFloorBoardSettingsRequestSchema = floorBoardSettingsSchema;
export const floorBoardSettingsResponseSchema = floorBoardSettingsSchema;

export type FloorBoardSettings = z.infer<typeof floorBoardSettingsSchema>;
export type UpdateFloorBoardSettingsRequest = z.infer<typeof updateFloorBoardSettingsRequestSchema>;
export type FloorBoardSettingsResponse = z.infer<typeof floorBoardSettingsResponseSchema>;

/** REST-158: the restaurant's peg sizes, offered by the bottle-to-peg wizard. */
export const pegPresetsSettingsSchema = z.object({ pegPresets: pegPresetsSchema }).strict();

export const updatePegPresetsRequestSchema = pegPresetsSettingsSchema;
export const pegPresetsResponseSchema = pegPresetsSettingsSchema;

export type PegPresetsSettings = z.infer<typeof pegPresetsSettingsSchema>;
export type UpdatePegPresetsRequest = z.infer<typeof updatePegPresetsRequestSchema>;
export type PegPresetsResponse = z.infer<typeof pegPresetsResponseSchema>;

/** REST-180: which stations' ready tickets go through the Dispatch screen. */
export const dispatchSettingsSchema = z
  .object({ kitchenEnabled: z.boolean(), barEnabled: z.boolean() })
  .strict();
export type DispatchSettings = z.infer<typeof dispatchSettingsSchema>;

export const updateRestaurantSettingsRequestSchema = restaurantSettingsSchema.extend({
  targetFoodCostMin: z.number().min(1).max(90).optional(),
  targetFoodCostMax: z.number().min(1).max(90).optional(),
  reservationGraceMinutes: reservationGraceMinutesSchema.optional(),
});

export const restaurantSettingsResponseSchema = z
  .object({
    name: z.string(),
    currency: z.string(),
    timezone: z.string(),
    gstNumber: z.string().nullable(),
    defaultGstRate: z.number(),
    liquorVatRate: z.number(),
    maxDiscountPercent: z.number(),
    serviceChargeEnabled: z.boolean(),
    serviceChargePercent: z.number(),
    address: z.string().nullable(),
    targetFoodCostMin: z.number(),
    targetFoodCostMax: z.number(),
    reservationGraceMinutes: z.number().int(),
    turnTargetMinutes: z.number().int(),
    cleaningTargetMinutes: z.number().int(),
    arrivingSoonMinutes: z.number().int(),
    pegPresets: z.array(z.number()),
  })
  .strict();

const foodCostPercentSchema = z
  .number({ invalid_type_error: 'Target must be a number' })
  .min(1, 'Target must be between 1 and 90')
  .max(90, 'Target must be between 1 and 90')
  .refine(hasAtMostTwoDecimals, 'Target can have at most 2 decimal places');

/** Target food-cost band; dishes above it are flagged watch / poor. */
export const foodCostTargetSchema = z
  .object({ min: foodCostPercentSchema, max: foodCostPercentSchema })
  .strict()
  .refine((value) => value.min <= value.max, {
    message: 'The lower target must not exceed the upper one',
    path: ['max'],
  });

export type FoodCostTarget = z.infer<typeof foodCostTargetSchema>;
export type UpdateRestaurantSettingsRequest = z.infer<typeof updateRestaurantSettingsRequestSchema>;
export type RestaurantSettingsResponse = z.infer<typeof restaurantSettingsResponseSchema>;

export const restaurantLogoMimeSchema = z.enum(['image/png', 'image/jpeg', 'image/webp']);
export const restaurantLogoSchema = z
  .object({
    mimeType: restaurantLogoMimeSchema,
    data: z
      .string()
      .max(700_000)
      .regex(/^[A-Za-z0-9+/]+={0,2}$/),
  })
  .strict();
export const restaurantLogoResponseSchema = z
  .object({ logo: restaurantLogoSchema.nullable() })
  .strict();
export type RestaurantLogo = z.infer<typeof restaurantLogoSchema>;
export type RestaurantLogoResponse = z.infer<typeof restaurantLogoResponseSchema>;
