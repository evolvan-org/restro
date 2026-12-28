import { normalizePhone } from '@rms/shared';
import { z } from 'zod';

/**
 * Phone numbers and SMS one-time codes (REST-116, REST-179). Every phone the app verifies is normalized to
 * E.164 (`+919876543210`); a number typed without a country code is read as Indian (`+91`).
 */

export const INVALID_PHONE_MESSAGE = 'Enter a valid phone number';

/** Required phone, normalized to E.164. Accepts spaces, dashes, brackets, a leading 0 or `+`. */
export const e164PhoneSchema = z
  .string({ required_error: 'Enter a phone number' })
  .trim()
  .min(1, 'Enter a phone number')
  .max(30, 'Phone number must be 30 characters or fewer')
  .transform((value, context) => {
    const normalized = normalizePhone(value);
    if (!normalized) {
      context.addIssue({ code: z.ZodIssueCode.custom, message: INVALID_PHONE_MESSAGE });
      return z.NEVER;
    }
    return normalized;
  })
  .describe('E.164 after normalization; without a country code the number is read as +91');

/** Optional phone: an empty string becomes null, anything else must normalize. */
export const optionalE164PhoneSchema = z
  .string()
  .trim()
  .max(30, 'Phone number must be 30 characters or fewer')
  .transform((value, context) => {
    if (value === '') return null;
    const normalized = normalizePhone(value);
    if (!normalized) {
      context.addIssue({ code: z.ZodIssueCode.custom, message: INVALID_PHONE_MESSAGE });
      return z.NEVER;
    }
    return normalized;
  })
  .describe('Empty clears it; otherwise E.164 after normalization (+91 when no country code)');

export const OTP_CODE_LENGTH = 6;
/** How long a sent code can be entered. */
export const OTP_TTL_MINUTES = 10;
/** Wrong codes allowed per sent code before it stops working. */
export const OTP_MAX_ATTEMPTS = 5;
/** Wait between two codes to the same number for the same purpose. */
export const OTP_RESEND_COOLDOWN_SECONDS = 60;
/** How long a verified number stays usable for the form it was verified for. */
export const PHONE_VERIFICATION_TTL_MINUTES = 15;

/**
 * What the number is being verified for. A verification proof only works for the purpose (and the
 * restaurant) it was issued for.
 */
export const phoneOtpPurposeSchema = z.enum([
  'OWNER_SIGNUP',
  'QR_GUEST_JOIN',
  'GUEST_INTAKE',
  'RESTAURANT_CONTACT',
]);
export type PhoneOtpPurpose = z.infer<typeof phoneOtpPurposeSchema>;

/** Codes only go to Indian mobiles: it blocks SMS fraud from the public QR page (REST-179). */
export const sendPhoneOtpRequestSchema = z
  .object({
    phone: e164PhoneSchema.refine(
      (value) => /^\+91[6-9]\d{9}$/.test(value),
      'We can only text codes to Indian mobile numbers',
    ),
  })
  .strict();

export const sendPhoneOtpResponseSchema = z
  .object({
    /** Send it back with the code. */
    challengeId: z.string().uuid(),
    phone: z.string().describe('The normalized number the code was sent to'),
    expiresAt: z.string().datetime(),
    /** When another code can be requested for this number. */
    resendAvailableAt: z.string().datetime(),
  })
  .strict();

export const otpCodeSchema = z
  .string({ required_error: 'Enter the code' })
  .trim()
  .regex(new RegExp(`^\\d{${OTP_CODE_LENGTH}}$`), `Enter the ${OTP_CODE_LENGTH}-digit code`);

export const verifyPhoneOtpRequestSchema = z
  .object({ challengeId: z.string().uuid('Request a new code'), code: otpCodeSchema })
  .strict();

export const verifyPhoneOtpResponseSchema = z
  .object({
    /**
     * Single-use proof that `phone` was verified. Submit it with the form that needs a verified
     * number before `expiresAt`.
     */
    verificationToken: z.string().min(32),
    phone: z.string(),
    expiresAt: z.string().datetime(),
  })
  .strict();

/** The proof field that forms carry next to a phone number. */
export const phoneVerificationTokenSchema = z
  .string()
  .trim()
  .min(32, 'Verify the phone number')
  .max(128, 'Verify the phone number');

/**
 * GET /phone-verification/config (public). `required` is false when the server runs with
 * PHONE_VERIFICATION_DISABLED=true (local, staging): forms skip the code step.
 */
export const phoneVerificationConfigSchema = z.object({ required: z.boolean() }).strict();
export type PhoneVerificationConfig = z.infer<typeof phoneVerificationConfigSchema>;

/**
 * What forms send as the phone proof while verification is switched off. The server ignores the
 * proof entirely in that mode; this only satisfies the request schemas.
 */
export const PHONE_VERIFICATION_BYPASS_TOKEN = 'phone-verification-disabled-on-this-server';

export type SendPhoneOtpRequest = z.infer<typeof sendPhoneOtpRequestSchema>;
export type SendPhoneOtpResponse = z.infer<typeof sendPhoneOtpResponseSchema>;
export type VerifyPhoneOtpRequest = z.infer<typeof verifyPhoneOtpRequestSchema>;
export type VerifyPhoneOtpResponse = z.infer<typeof verifyPhoneOtpResponseSchema>;
