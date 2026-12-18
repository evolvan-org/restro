/**
 * Phone numbers in E.164 (`+<country code><national number>`, at most 15 digits). Everything the
 * app stores or messages goes through `normalizePhone`, so one number has one spelling and
 * guest lookups can't miss because of spaces or a missing `+91`.
 */

export type PhoneCountry = {
  /** ISO 3166-1 alpha-2 code, used as the option key in the country picker. */
  iso: string;
  name: string;
  /** Country calling code without `+`. */
  dialCode: string;
  /** Allowed national number lengths (digits after the calling code). */
  lengths: readonly number[];
  /** Optional rule for the first national digit(s), e.g. Indian mobiles start 6–9. */
  pattern?: RegExp;
};

export const DEFAULT_PHONE_DIAL_CODE = '91';

/**
 * Countries offered in the picker. India first (the default); the rest are the usual origins of
 * guests and owners. Numbers from countries not listed still validate by the generic E.164 rule
 * when typed with their own `+code`.
 */
export const PHONE_COUNTRIES: readonly PhoneCountry[] = [
  { iso: 'IN', name: 'India', dialCode: '91', lengths: [10], pattern: /^[6-9]/ },
  { iso: 'AE', name: 'United Arab Emirates', dialCode: '971', lengths: [8, 9] },
  { iso: 'AU', name: 'Australia', dialCode: '61', lengths: [9] },
  { iso: 'BD', name: 'Bangladesh', dialCode: '880', lengths: [10] },
  { iso: 'CA', name: 'Canada', dialCode: '1', lengths: [10] },
  { iso: 'DE', name: 'Germany', dialCode: '49', lengths: [10, 11] },
  { iso: 'FR', name: 'France', dialCode: '33', lengths: [9] },
  { iso: 'GB', name: 'United Kingdom', dialCode: '44', lengths: [10] },
  { iso: 'LK', name: 'Sri Lanka', dialCode: '94', lengths: [9] },
  { iso: 'MY', name: 'Malaysia', dialCode: '60', lengths: [9, 10] },
  { iso: 'NP', name: 'Nepal', dialCode: '977', lengths: [10] },
  { iso: 'OM', name: 'Oman', dialCode: '968', lengths: [8] },
  { iso: 'QA', name: 'Qatar', dialCode: '974', lengths: [8] },
  { iso: 'SA', name: 'Saudi Arabia', dialCode: '966', lengths: [9] },
  { iso: 'SG', name: 'Singapore', dialCode: '65', lengths: [8] },
  { iso: 'US', name: 'United States', dialCode: '1', lengths: [10] },
];

const E164_PATTERN = /^\+[1-9]\d{7,14}$/;

/** Countries whose calling code prefixes these digits, longest code first. */
function countriesFor(digits: string): PhoneCountry[] {
  return PHONE_COUNTRIES.filter((country) => digits.startsWith(country.dialCode)).sort(
    (a, b) => b.dialCode.length - a.dialCode.length,
  );
}

function fitsCountry(country: PhoneCountry, national: string): boolean {
  return (
    country.lengths.includes(national.length) &&
    (country.pattern === undefined || country.pattern.test(national))
  );
}

/**
 * Normalizes user input to E.164, or returns null when it isn't a plausible phone number.
 *
 * - `+…` or `00…` input is read as international.
 * - Anything else is a national number for `defaultDialCode` (India unless given): a leading trunk
 *   `0` is dropped, so `098765 43210` and `98765-43210` both become `+919876543210`. Input that
 *   already starts with the default code and is the right length (`919876543210`) is accepted too.
 * - Numbers for a listed country must match its length (and first-digit) rule; other countries
 *   only need 8–15 digits overall.
 */
export function normalizePhone(
  input: string,
  defaultDialCode: string = DEFAULT_PHONE_DIAL_CODE,
): string | null {
  const trimmed = input.trim();
  if (!/^[+0-9().\-\s]+$/.test(trimmed)) return null;
  const digitsOnly = trimmed.replace(/\D/g, '');
  if (digitsOnly.length === 0) return null;

  let international: string;
  if (trimmed.startsWith('+')) {
    international = digitsOnly;
  } else if (digitsOnly.startsWith('00')) {
    international = digitsOnly.slice(2);
  } else {
    const national = digitsOnly.replace(/^0+/, '');
    const home = PHONE_COUNTRIES.find((country) => country.dialCode === defaultDialCode);
    const alreadyPrefixed =
      national.startsWith(defaultDialCode) &&
      home !== undefined &&
      !fitsCountry(home, national) &&
      fitsCountry(home, national.slice(defaultDialCode.length));
    international = alreadyPrefixed ? national : `${defaultDialCode}${national}`;
  }

  const e164 = `+${international}`;
  if (!E164_PATTERN.test(e164)) return null;
  const candidates = countriesFor(international);
  if (candidates.length === 0) return e164;
  // +1 is shared by the US and Canada (same rule); any matching listed country is enough.
  const fits = candidates.some((country) =>
    fitsCountry(country, international.slice(country.dialCode.length)),
  );
  return fits ? e164 : null;
}

export function isValidPhone(input: string, defaultDialCode?: string): boolean {
  return normalizePhone(input, defaultDialCode) !== null;
}

/**
 * Splits an E.164 number into its listed calling code and national part, for pre-filling a
 * country picker. Unlisted codes come back with an empty dial code and the full number.
 */
export function splitPhone(e164: string): { dialCode: string; national: string } {
  const digits = e164.replace(/\D/g, '');
  if (!e164.trim().startsWith('+')) return { dialCode: '', national: e164.trim() };
  const country = countriesFor(digits).find((candidate) =>
    fitsCountry(candidate, digits.slice(candidate.dialCode.length)),
  );
  return country
    ? { dialCode: country.dialCode, national: digits.slice(country.dialCode.length) }
    : { dialCode: '', national: `+${digits}` };
}

/** `+919876543210` → `+91 98765 43210`; other numbers get a space after the calling code. */
export function formatPhone(e164: string): string {
  const { dialCode, national } = splitPhone(e164);
  if (!dialCode) return national;
  if (dialCode === '91' && national.length === 10) {
    return `+91 ${national.slice(0, 5)} ${national.slice(5)}`;
  }
  return `+${dialCode} ${national}`;
}

/** `+919876543210` → `+91 ••••• ••210`, for "we sent a code to …" without echoing the number. */
export function maskPhone(e164: string): string {
  const { dialCode, national } = splitPhone(e164);
  const digits = dialCode ? national : national.replace(/\D/g, '');
  const visible = digits.slice(-3);
  const hidden = '•'.repeat(Math.max(digits.length - 3, 0));
  return `${dialCode ? `+${dialCode} ` : ''}${hidden}${visible}`;
}
