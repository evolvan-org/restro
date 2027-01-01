import { DEFAULT_PAGE, DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE } from '@rms/shared';
import { z } from 'zod';

import {
  billingIntervalSchema,
  featureKeySchema,
  packageSummarySchema,
  subscriptionStateSchema,
  subscriptionStatusSchema,
} from './packages';
import { userEmailSchema } from './user-fields';

/**
 * Master Admin API (REST-168): the Restro team's view of restaurants, packages and plan overrides.
 * Everything here sits under `/admin` and needs an admin token, never a restaurant one.
 */

const packageRefSchema = z
  .object({ id: z.string().uuid(), key: z.string(), name: z.string() })
  .strict();

// ----- Sign-in -----

export const platformAdminRoleSchema = z.enum(['SUPER_ADMIN', 'SUPPORT']);

export const adminLoginRequestSchema = z
  .object({
    email: userEmailSchema,
    password: z.string().min(1, 'Password is required').max(200),
  })
  .strict();

export const adminProfileSchema = z
  .object({
    id: z.string().uuid(),
    name: z.string(),
    email: z.string(),
    role: platformAdminRoleSchema,
  })
  .strict();

export const adminLoginResponseSchema = z
  .object({ accessToken: z.string(), admin: adminProfileSchema })
  .strict();

// ----- Audit trail -----

export const adminAuditActionSchema = z.enum([
  'PACKAGE_CREATED',
  'PACKAGE_UPDATED',
  'SUBSCRIPTION_CHANGED',
  'TRIAL_EXTENDED',
  'ENTITLEMENT_GRANTED',
  'ENTITLEMENT_REVOKED',
  'PAYMENT_REFUNDED',
]);

export const adminAuditEntrySchema = z
  .object({
    id: z.string().uuid(),
    action: adminAuditActionSchema,
    adminName: z.string(),
    reason: z.string().nullable(),
    before: z.record(z.unknown()).nullable(),
    after: z.record(z.unknown()).nullable(),
    createdAt: z.string().datetime(),
  })
  .strict();

// ----- Restaurants -----

/** `ACTIVE` leaves out complimentary restaurants, which have a filter of their own. */
export const adminRestaurantStateFilterSchema = z.enum([
  'TRIAL',
  'ACTIVE',
  'LAPSED',
  'COMPLIMENTARY',
]);

export const adminRestaurantListQuerySchema = z
  .object({
    search: z
      .string()
      .trim()
      .max(100)
      .optional()
      .describe('Matches the restaurant name, or the owner name, email or phone'),
    packageKey: z.string().trim().max(50).optional(),
    state: adminRestaurantStateFilterSchema.optional(),
    page: z.coerce.number().int().min(1).max(100_000).default(DEFAULT_PAGE),
    pageSize: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).default(DEFAULT_PAGE_SIZE),
  })
  .strict();

export const adminRestaurantRowSchema = z
  .object({
    id: z.string().uuid(),
    name: z.string(),
    createdAt: z.string().datetime(),
    owner: z
      .object({ name: z.string(), email: z.string(), phone: z.string().nullable() })
      .strict()
      .nullable(),
    /** The four plan fields below are null when the restaurant has no subscription. */
    package: packageRefSchema.nullable(),
    status: subscriptionStatusSchema.nullable(),
    state: subscriptionStateSchema.nullable(),
    interval: billingIntervalSchema.nullable(),
    trialEndsAt: z.string().datetime().nullable(),
    currentPeriodEnd: z.string().datetime().nullable(),
    complimentary: z.boolean(),
    /** Active staff accounts, including the owner. */
    staffCount: z.number().int().min(0),
    lastActiveAt: z.string().datetime().nullable(),
  })
  .strict();

const countSchema = z.number().int().min(0);

export const adminRestaurantListResponseSchema = z
  .object({
    data: z.array(adminRestaurantRowSchema),
    total: countSchema,
    page: z.number().int(),
    pageSize: z.number().int(),
    /** Per status filter, for the current search and package (the `state` filter is ignored). */
    counts: z
      .object({
        all: countSchema,
        trial: countSchema,
        active: countSchema,
        lapsed: countSchema,
        complimentary: countSchema,
      })
      .strict(),
  })
  .strict();

export const entitlementSourceSchema = z.enum(['PACKAGE', 'GRANT']);

export const adminRestaurantDetailSchema = adminRestaurantRowSchema
  .extend({
    subscription: z
      .object({
        /** Every module is on and none can be revoked. */
        isAllAccess: z.boolean(),
        /** Ex-GST paise locked at purchase; null for trials and complimentary plans. */
        pricePaise: z.number().int().nullable(),
        startedAt: z.string().datetime(),
        pendingPackage: packageRefSchema.nullable(),
        pendingChangeAt: z.string().datetime().nullable(),
      })
      .strict()
      .nullable(),
    /** Modules the restaurant has now. Core modules are always on and not listed. */
    entitlements: z.array(
      z.object({ featureKey: featureKeySchema, source: entitlementSourceSchema }).strict(),
    ),
    /** Latest changes, newest first. */
    audit: z.array(adminAuditEntrySchema),
  })
  .strict();

// ----- Packages -----

/** Upper bound keeps the value inside a Postgres integer. */
const pricePaiseSchema = z.number().int().min(0).max(1_000_000_000);

const packageFields = {
  name: z.string().trim().min(1, 'Name is required').max(100),
  description: z.string().trim().max(500).nullable().optional(),
  monthlyPricePaise: pricePaiseSchema,
  annualPricePaise: pricePaiseSchema,
  features: z
    .array(featureKeySchema)
    .refine((keys) => new Set(keys).size === keys.length, 'Each feature can be listed once'),
  isActive: z.boolean(),
};

export const adminPackageKeySchema = z
  .string()
  .regex(/^[a-z0-9-]{2,30}$/, 'Use 2-30 lowercase letters, digits or hyphens');

export const adminPackageCreateSchema = z
  .object({
    ...packageFields,
    key: adminPackageKeySchema.optional().describe('Derived from the name when left out'),
  })
  .strict();

export const adminPackageWriteSchema = z
  .object(packageFields)
  .partial()
  .strict()
  .refine(
    (body) => Object.values(body).some((value) => value !== undefined),
    'Send at least one field to change',
  );

export const adminPackageSchema = packageSummarySchema
  .extend({ restaurantCount: countSchema })
  .strict();

export const adminPackageListResponseSchema = z
  .object({ data: z.array(adminPackageSchema) })
  .strict();

// ----- Plan overrides -----

const reasonSchema = z
  .string()
  .trim()
  .min(3, 'Enter a reason (at least 3 characters)')
  .max(500, 'Reason is too long');

export const adminSubscriptionChangeSchema = z
  .object({
    packageId: z.string().uuid().optional(),
    interval: billingIntervalSchema.optional().describe('Required with `packageId`'),
    effective: z
      .enum(['NOW', 'TERM_END'])
      .optional()
      .describe('With `packageId`: when the package changes. Defaults to NOW'),
    currentPeriodEnd: z
      .string()
      .datetime({ offset: true })
      .nullable()
      .optional()
      .describe(
        'With a package change that applies NOW: the new end date, or null for no end date. ' +
          'Left out, a running end date is kept, otherwise one full term starts now',
      ),
    extendTrialDays: z
      .number()
      .int()
      .min(1)
      .max(90)
      .optional()
      .describe('Extends the trial, or the paid term when the restaurant is not on a trial'),
    reason: reasonSchema,
  })
  .strict()
  .superRefine((body, ctx) => {
    const issue = (path: string, message: string): void =>
      ctx.addIssue({ code: 'custom', path: [path], message });

    if ((body.packageId === undefined) === (body.extendTrialDays === undefined)) {
      issue('packageId', 'Send either packageId or extendTrialDays');
      return;
    }
    if (body.packageId !== undefined) {
      if (!body.interval) issue('interval', 'Choose monthly or annual');
      if (body.effective === 'TERM_END' && body.currentPeriodEnd !== undefined) {
        issue('currentPeriodEnd', 'Only applies to a change that takes effect now');
      }
      return;
    }
    for (const field of ['interval', 'effective', 'currentPeriodEnd'] as const) {
      if (body[field] !== undefined) issue(field, 'Only applies to a package change');
    }
  });

export const adminEntitlementChangeSchema = z
  .object({ featureKey: featureKeySchema, enabled: z.boolean(), reason: reasonSchema })
  .strict();

// ----- Refunds -----

/** A plan payment that bought nothing, waiting for the Restro team to send the money back. */
export const adminRefundSchema = z
  .object({
    id: z.string().uuid(),
    restaurantId: z.string().uuid(),
    restaurantName: z.string(),
    packageName: z.string(),
    totalPaise: z.number().int().min(0),
    /** Razorpay's ID, to find the payment in its dashboard. */
    gatewayPaymentId: z.string().nullable(),
    paidAt: z.string().datetime(),
    refundDueAt: z.string().datetime(),
  })
  .strict();

export const adminRefundListResponseSchema = z
  .object({ data: z.array(adminRefundSchema) })
  .strict();

export type PlatformAdminRoleValue = z.infer<typeof platformAdminRoleSchema>;
export type AdminLoginRequest = z.infer<typeof adminLoginRequestSchema>;
export type AdminProfile = z.infer<typeof adminProfileSchema>;
export type AdminLoginResponse = z.infer<typeof adminLoginResponseSchema>;
export type AdminRefund = z.infer<typeof adminRefundSchema>;
export type AdminRefundListResponse = z.infer<typeof adminRefundListResponseSchema>;
export type AdminAuditActionValue = z.infer<typeof adminAuditActionSchema>;
export type AdminAuditEntry = z.infer<typeof adminAuditEntrySchema>;
export type AdminRestaurantStateFilter = z.infer<typeof adminRestaurantStateFilterSchema>;
export type AdminRestaurantListQuery = z.infer<typeof adminRestaurantListQuerySchema>;
export type AdminRestaurantRow = z.infer<typeof adminRestaurantRowSchema>;
export type AdminRestaurantListResponse = z.infer<typeof adminRestaurantListResponseSchema>;
export type AdminRestaurantDetail = z.infer<typeof adminRestaurantDetailSchema>;
export type AdminPackageCreate = z.infer<typeof adminPackageCreateSchema>;
export type AdminPackageWrite = z.infer<typeof adminPackageWriteSchema>;
export type AdminPackage = z.infer<typeof adminPackageSchema>;
export type AdminPackageListResponse = z.infer<typeof adminPackageListResponseSchema>;
export type AdminSubscriptionChange = z.infer<typeof adminSubscriptionChangeSchema>;
export type AdminEntitlementChange = z.infer<typeof adminEntitlementChangeSchema>;
