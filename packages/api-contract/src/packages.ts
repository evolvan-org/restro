import { ALL_FEATURES, type Feature } from '@rms/entitlements';
import { z } from 'zod';

export const featureKeySchema = z.enum(ALL_FEATURES as [Feature, ...Feature[]]);

export const packageSummarySchema = z
  .object({
    id: z.string().uuid(),
    key: z.string(),
    name: z.string(),
    description: z.string().nullable(),
    sortOrder: z.number().int(),
    /** Ex-GST, integer paise. */
    monthlyPricePaise: z.number().int().min(0),
    annualPricePaise: z.number().int().min(0),
    /** Resolves to the whole catalog, including modules released later. */
    isAllAccess: z.boolean(),
    isActive: z.boolean(),
    features: z.array(featureKeySchema),
  })
  .strict();

/** `GET /packages`: active packages, cheapest first (by `sortOrder`), for upgrade prompts and Plans. */
export const publicPackagesResponseSchema = z
  .object({
    data: z.array(packageSummarySchema),
  })
  .strict();

export const subscriptionStatusSchema = z.enum([
  'TRIALING',
  'ACTIVE',
  'COMPLIMENTARY',
  'EXPIRED',
  'CANCELED',
]);

export const subscriptionStateSchema = z.enum(['TRIAL', 'ACTIVE', 'LAPSED']);

/** What an ended plan blocks: nothing yet, changes only (notice period), or everything. */
export const accessLockSchema = z.enum(['NONE', 'READ_ONLY', 'FULL']);

export const billingIntervalSchema = z.enum(['MONTHLY', 'ANNUAL']);

const packageRefSchema = z
  .object({
    id: z.string().uuid(),
    key: z.string(),
    name: z.string(),
  })
  .strict();

export const subscriptionSummarySchema = z
  .object({
    package: packageRefSchema,
    status: subscriptionStatusSchema,
    state: subscriptionStateSchema,
    interval: billingIntervalSchema.nullable(),
    trialEndsAt: z.string().datetime().nullable(),
    currentPeriodEnd: z.string().datetime().nullable(),
    /** Derived: status === 'COMPLIMENTARY' (no charge, no expiry). */
    complimentary: z.boolean(),
    pendingPackage: packageRefSchema.nullable(),
    pendingChangeAt: z.string().datetime().nullable(),
    /** Auto-debit is on, so the plan renews by itself. */
    autoRenew: z.boolean(),
    /** The term has ended but its renewal charge hasn't gone through yet; still fully usable. */
    paymentRetrying: z.boolean(),
    /**
     * An invoice is waiting: the trial or term has ended, everything still works, and it can be
     * paid until this moment. Null otherwise.
     */
    paymentDueBy: z.string().datetime().nullable(),
    lock: accessLockSchema,
    /** When access stops unless something is paid: the end of that business day. */
    locksAt: z.string().datetime().nullable(),
    /** Notice period: until then an ended plan is only read-only. Null once it is over. */
    fullLockAt: z.string().datetime().nullable(),
  })
  .strict();

export type FeatureKey = z.infer<typeof featureKeySchema>;
export type PackageSummary = z.infer<typeof packageSummarySchema>;
export type PublicPackagesResponse = z.infer<typeof publicPackagesResponseSchema>;
export type SubscriptionStatusValue = z.infer<typeof subscriptionStatusSchema>;
export type SubscriptionStateValue = z.infer<typeof subscriptionStateSchema>;
export type AccessLock = z.infer<typeof accessLockSchema>;
export type BillingIntervalValue = z.infer<typeof billingIntervalSchema>;
export type SubscriptionSummary = z.infer<typeof subscriptionSummarySchema>;
