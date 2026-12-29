import { z } from 'zod';

import { onboardingStateSchema } from './auth';
import { featureKeySchema, subscriptionSummarySchema } from './packages';
import {
  PASSWORD_MAX_BYTES,
  userNameSchema,
  userPasswordSchema,
  userPhoneSchema,
} from './user-fields';

const passwordWithinBcryptLimit = (value: string): boolean =>
  new TextEncoder().encode(value).length <= PASSWORD_MAX_BYTES;

export const profileResponseSchema = z
  .object({
    id: z.string().uuid(),
    name: z.string(),
    email: z.string().email(),
    phone: z.string().nullable(),
    role: z.string().min(1),
    /** Effective permission keys: from the role's grants, or every key for the Owner. */
    permissions: z.array(z.string()),
    emailVerifiedAt: z.string().datetime().nullable(),
    onboarding: onboardingStateSchema,
    mustChangePassword: z.boolean(),
    /** Whether a manager approval PIN is set (REST-133). The hash is never exposed. */
    hasApprovalPin: z.boolean(),
    /** When the user finished or skipped the welcome tour; null = show it on their next visit. */
    tourCompletedAt: z.string().datetime().nullable(),
    /** Feature modules the restaurant's subscription entitles it to (REST-165). */
    features: z.array(featureKeySchema),
    /** Null until the owner picks a plan in setup. */
    subscription: subscriptionSummarySchema.nullable(),
  })
  .strict();

export const updateProfileRequestSchema = z
  .object({
    name: userNameSchema,
    phone: userPhoneSchema,
  })
  .strict();

export const changePasswordRequestSchema = z
  .object({
    currentPassword: z
      .string()
      .min(1, 'Current password is required')
      .refine(passwordWithinBcryptLimit, 'Current password must be 72 bytes or fewer')
      .describe(`At most ${PASSWORD_MAX_BYTES} UTF-8 bytes`),
    newPassword: userPasswordSchema,
  })
  .strict();

/** Sets or changes the caller's manager approval PIN (REST-133). */
export const setApprovalPinRequestSchema = z
  .object({
    currentPassword: z
      .string()
      .min(1, 'Current password is required')
      .refine(passwordWithinBcryptLimit, 'Current password must be 72 bytes or fewer'),
    pin: z.string().regex(/^\d{4,6}$/, 'PIN is 4–6 digits'),
  })
  .strict();

export const changePasswordResponseSchema = z
  .object({
    message: z.string(),
  })
  .strict();

export type ProfileResponse = z.infer<typeof profileResponseSchema>;
export type UpdateProfileRequest = z.infer<typeof updateProfileRequestSchema>;
export type ChangePasswordRequest = z.infer<typeof changePasswordRequestSchema>;
export type ChangePasswordResponse = z.infer<typeof changePasswordResponseSchema>;
export type SetApprovalPinRequest = z.infer<typeof setApprovalPinRequestSchema>;
