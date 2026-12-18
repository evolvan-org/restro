import { z } from 'zod';

/**
 * Field rules for a user's editable contact details, shared by the profile (self-service)
 * and staff account (admin) forms so the two can't drift.
 */

export const userNameSchema = z
  .string()
  .trim()
  .min(1, 'Name is required')
  .max(255, 'Name is too long');

export const userEmailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .email('Enter a valid email address')
  .max(255, 'Email address is too long');

export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_BYTES = 72;

export const userPasswordSchema = z
  .string()
  .min(PASSWORD_MIN_LENGTH, `Password must be at least ${PASSWORD_MIN_LENGTH} characters`)
  .refine(
    (value) => new TextEncoder().encode(value).length <= PASSWORD_MAX_BYTES,
    `Password must be ${PASSWORD_MAX_BYTES} UTF-8 bytes or fewer`,
  )
  .describe(`${PASSWORD_MIN_LENGTH}+ characters, at most ${PASSWORD_MAX_BYTES} UTF-8 bytes`);

const INDIAN_COUNTRY_CODE_PREFIX = /^\+\s*91/;
const INDIAN_MOBILE_DIGITS = 10;

/**
 * Returns the error message for a phone number's digit count, or null when it is acceptable.
 * A leading `+91` is the country code, so only the 10 national digits after it count.
 */
export function phoneDigitsError(value: string): string | null {
  if (value.length === 0) return null;

  const digits = value.replace(/\D/g, '');
  if (INDIAN_COUNTRY_CODE_PREFIX.test(value)) {
    const nationalDigits = digits.length - 2; // strip the "91" country code
    return nationalDigits === INDIAN_MOBILE_DIGITS
      ? null
      : 'Enter a 10-digit mobile number, with or without +91';
  }

  return digits.length >= 10 ? null : 'Phone number must contain at least 10 digits';
}

/** Phone format shared by every phone field; an empty string passes, so callers decide if required. */
export const phoneNumberSchema = z
  .string()
  .trim()
  .max(30, 'Phone number must be 30 characters or fewer')
  .regex(
    /^\+?[0-9().\-\s]*$/,
    'Phone number may only contain digits, spaces, +, -, parentheses, and periods',
  )
  .superRefine((value, ctx) => {
    const error = phoneDigitsError(value);
    if (error) ctx.addIssue({ code: 'custom', message: error });
  });

export const userPhoneSchema = phoneNumberSchema
  .nullable()
  .describe(
    'Optional; when non-empty, must be a 10-digit national number (with or without +91) or at least 10 digits',
  );
