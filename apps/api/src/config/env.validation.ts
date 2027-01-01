import { z } from 'zod';

import { parseTrialPeriod } from '../subscriptions/trial-period';

const emptyToUndefined = (value: unknown): unknown =>
  typeof value === 'string' && value.trim() === '' ? undefined : value;

/** Validated environment schema. Fails fast on boot if misconfigured. */
export const testPeriod = z.preprocess(
  emptyToUndefined,
  z
    .string()
    .refine((value) => parseTrialPeriod(value) !== null, 'Use a number and s, m, h or d: 2m, 1h')
    .optional(),
);

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  API_PORT: z.coerce.number().int().positive().default(3000),
  DATABASE_URL: z.string().url(),
  JWT_SECRET: z.string().min(1),
  /** Signs Master Admin tokens (REST-168). Must differ from JWT_SECRET. */
  ADMIN_JWT_SECRET: z.string().min(32),
  AUTHENTICATOR_ENCRYPTION_KEY: z.string().min(32).optional(),
  RATE_LIMIT_HASH_SECRET: z.string().min(16),
  EMAIL_PROVIDER_API_KEY: z.string().min(1),
  EMAIL_FROM_ADDRESS: z.string().email(),
  EMAIL_FROM_NAME: z.string().trim().min(1).max(255),
  /**
   * "Book a demo" team notification (REST-129). Unset, leads are still saved to demo_requests but
   * the team is not emailed. Empty strings (compose `${X:-}`) count as unset.
   */
  DEMO_REQUEST_NOTIFY_EMAIL: z.preprocess(emptyToUndefined, z.string().email().optional()),
  APP_PUBLIC_URL: z.string().url(),
  TRUST_PROXY: z.enum(['true', 'false']).default('false'),
  PUSHER_APP_ID: z.string().min(1),
  PUSHER_KEY: z.string().min(1),
  PUSHER_SECRET: z.string().min(1),
  PUSHER_CLUSTER: z.string().regex(/^[a-z0-9-]+$/),
  /** Web Push (VAPID). All three unset disables push; the in-app alerts still work. */
  VAPID_PUBLIC_KEY: z.string().min(1).optional(),
  VAPID_PRIVATE_KEY: z.string().min(1).optional(),
  VAPID_SUBJECT: z
    .string()
    .regex(/^(mailto:|https:\/\/)/, 'VAPID_SUBJECT must be a mailto: or https:// URL')
    .optional(),
  NEXT_PUBLIC_API_URL: z.string().url().optional(),
  WEB_ORIGIN: z.string().optional(),
  /** Origin(s) of the Master Admin app, allowed by CORS next to WEB_ORIGIN. Comma-separated. */
  ADMIN_ORIGIN: z.string().optional(),

  // ----- AI assistance (REST-89) -----
  /** `fake` returns canned rows with delays: dev, CI, tests and offline demos. */
  AI_PROVIDER: z.enum(['gemini', 'fake']).optional(),
  /** Without a key (and with the gemini provider) AI features report AI_UNAVAILABLE. */
  GEMINI_API_KEY: z
    .string()
    .optional()
    .transform((value) => value || undefined),
  AI_MODEL_MENU: z.string().min(1).default('gemini-3.5-flash-lite'),
  AI_MODEL_INVOICE: z.string().min(1).default('gemini-3.8-flash'),
  AI_MODEL_RECIPES: z.string().min(1).default('gemini-3.5-flash-lite'),
  AI_MODEL_LOSS: z.string().min(1).default('gemini-3.8-flash'),
  /** Used while the model above is overloaded (Google answers 503 or cuts streams). */
  AI_MODEL_MENU_FALLBACK: z.string().min(1).default('gemini-3.1-flash-lite'),
  AI_MODEL_INVOICE_FALLBACK: z.string().min(1).default('gemini-3.5-flash'),
  AI_MODEL_RECIPES_FALLBACK: z.string().min(1).default('gemini-3.1-flash-lite'),
  AI_MODEL_LOSS_FALLBACK: z.string().min(1).default('gemini-3.5-flash'),
  AI_UPLOAD_DIR: z.string().min(1).default('./data/ai-uploads'),
  /** Waste proof photos (REST-102), kept with their entries. */
  WASTE_PHOTO_DIR: z.string().min(1).default('./data/waste-photos'),
  AI_IMAGE_TTL_HOURS: z.coerce.number().int().positive().default(72),
  AI_DAILY_MENU_SCANS: z.coerce.number().int().nonnegative().default(10),
  AI_DAILY_INVOICE_SCANS: z.coerce.number().int().nonnegative().default(20),
  AI_DAILY_RECIPE_DRAFTS: z.coerce.number().int().nonnegative().default(10),
  AI_MAX_CONCURRENT_JOBS: z.coerce.number().int().positive().max(20).default(3),
  AI_PRICE_JUMP_PERCENT: z.coerce.number().positive().default(15),
  /** Chotu, the read-only data assistant (REST-156). */
  AI_MODEL_ASSISTANT: z.string().min(1).default('gemini-3.8-flash'),
  // Chotu switches to this model when the main one sends nothing within AI_ASSISTANT_FIRST_BYTE_MS.
  AI_MODEL_ASSISTANT_FALLBACK: z.string().min(1).default('gemini-3.5-flash-lite'),
  AI_ASSISTANT_FIRST_BYTE_MS: z.coerce.number().int().min(1000).max(30000).default(8000),
  /** Questions per restaurant per local day; resets at the restaurant's midnight. */
  AI_DAILY_ASSISTANT_QUESTIONS: z.coerce.number().int().nonnegative().default(100),
  /** Fake provider only: force a failure state (`unreadable`, `partial`, `unavailable`). */
  AI_FAKE_SCENARIO: z.enum(['ok', 'unreadable', 'partial', 'unavailable', 'flaky']).default('ok'),

  // ----- Razorpay online payments (REST-121) -----
  /** `fake` is only a non-production fallback for unconfigured restaurants. */
  RAZORPAY_PROVIDER: z.enum(['razorpay', 'fake']).default('fake'),
  /** Encrypts the Razorpay keys each restaurant saves; without it none can be saved or used. */
  RAZORPAY_ENCRYPTION_KEY: z.preprocess(
    emptyToUndefined,
    z
      .string()
      .regex(/^[a-fA-F0-9]{64}$/, 'Enter a 32-byte hexadecimal key')
      .optional(),
  ),

  /** Restro's own Razorpay account, which restaurants pay for their plan (REST-172). */
  RAZORPAY_PLATFORM_KEY_ID: z.preprocess(emptyToUndefined, z.string().min(1).optional()),
  RAZORPAY_PLATFORM_KEY_SECRET: z.preprocess(emptyToUndefined, z.string().min(1).optional()),
  RAZORPAY_PLATFORM_WEBHOOK_SECRET: z.preprocess(emptyToUndefined, z.string().min(1).optional()),

  // ----- SMS verification codes (REST-179) -----
  /** `fake` sends nothing and every code is 123456; `twilio` texts real codes. */
  SMS_PROVIDER: z.enum(['twilio', 'fake']).default('fake'),
  /** With `twilio` and any of these missing, the API boots but codes report as unavailable. */
  TWILIO_ACCOUNT_SID: z.preprocess(
    emptyToUndefined,
    z
      .string()
      .regex(/^AC[0-9a-fA-F]{32}$/, 'Enter a Twilio Account SID (AC...)')
      .optional(),
  ),
  TWILIO_API_KEY_SID: z.preprocess(
    emptyToUndefined,
    z
      .string()
      .regex(/^SK[0-9a-fA-F]{32}$/, 'Enter a Twilio API key SID (SK...)')
      .optional(),
  ),
  TWILIO_API_KEY_SECRET: z.preprocess(emptyToUndefined, z.string().min(1).optional()),
  TWILIO_MESSAGING_SERVICE_SID: z.preprocess(
    emptyToUndefined,
    z
      .string()
      .regex(/^MG[0-9a-fA-F]{32}$/, 'Enter a Twilio Messaging Service SID (MG...)')
      .optional(),
  ),
  /**
   * Local/staging only: `true` skips every phone verification code (sign-up, guests, QR settings,
   * owner WhatsApp number). Phones are accepted as verified without a code. Never in production.
   */
  PHONE_VERIFICATION_DISABLED: z.enum(['true', 'false']).default('false'),

  // ----- WhatsApp (REST-119) -----
  /** `fake` logs sends without HTTP calls; `meta` uses Meta Cloud API. */
  WA_PROVIDER: z.enum(['meta', 'fake']).default('fake'),
  WA_API_VERSION: z.string().min(1).default('v21.0'),
  /** Restro platform WABA phone-number ID – sends every WhatsApp message (system and guest). */
  WA_PLATFORM_PHONE_NUMBER_ID: z.preprocess(emptyToUndefined, z.string().min(1).optional()),
  /** Long-lived system-user token for Restro's own WABA. */
  WA_PLATFORM_ACCESS_TOKEN: z.preprocess(emptyToUndefined, z.string().min(1).optional()),
  /** Shared secret to verify Meta webhook GET challenges. */
  WA_WEBHOOK_VERIFY_TOKEN: z.preprocess(emptyToUndefined, z.string().min(16).optional()),
  /** Meta App Secret: verifies the signature on Meta's webhook POSTs. */
  WA_APP_SECRET: z.preprocess(emptyToUndefined, z.string().min(1).optional()),
  /**
   * Testing only: send Meta's pre-approved sample templates (`hello_world`,
   * `jaspers_market_order_confirmation_v1`) instead of Restro's own, while those are in review.
   */
  WA_USE_SAMPLE_TEMPLATES: z.enum(['true', 'false']).default('false'),
  /**
   * Testing only, refused in production without `ALLOW_TEST_PERIODS`: shorter periods for trying a
   * whole billing cycle, e.g. `30s`, `2m`, `1h`, `1d`. The free trial (14 days), a billing month,
   * and the time to pay an invoice (7 days).
   */
  TRIAL_PERIOD: testPeriod,
  BILLING_MONTH: testPeriod,
  INVOICE_DUE_PERIOD: testPeriod,
  /** `true` only in PR previews, which run with NODE_ENV=production. Never on the real server. */
  ALLOW_TEST_PERIODS: z.enum(['true', 'false']).default('false'),

  /** Printed on plan invoices. Without a GSTIN they are not tax invoices. */
  INVOICE_SELLER_NAME: z.preprocess(emptyToUndefined, z.string().max(255).optional()),
  INVOICE_SELLER_ADDRESS: z.preprocess(emptyToUndefined, z.string().max(500).optional()),
  INVOICE_SELLER_GSTIN: z.preprocess(
    emptyToUndefined,
    z
      .string()
      .regex(/^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d]$/, 'Enter a 15-character GSTIN')
      .optional(),
  ),
  INVOICE_SAC_CODE: z.preprocess(
    emptyToUndefined,
    z
      .string()
      .regex(/^\d{4,8}$/)
      .optional(),
  ),
});

export type Env = z.infer<typeof envSchema>;

const TEST_PERIODS = ['TRIAL_PERIOD', 'BILLING_MONTH', 'INVOICE_DUE_PERIOD'] as const;

const VAPID_KEYS = ['VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY', 'VAPID_SUBJECT'] as const;

const RAZORPAY_PLATFORM_KEYS = [
  'RAZORPAY_PLATFORM_KEY_ID',
  'RAZORPAY_PLATFORM_KEY_SECRET',
  'RAZORPAY_PLATFORM_WEBHOOK_SECRET',
] as const;

export function validateEnv(config: Record<string, unknown>): Env {
  const parsed = envSchema
    .refine((env) => VAPID_KEYS.every((key) => env[key]) || VAPID_KEYS.every((key) => !env[key]), {
      message: 'Set all of VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and VAPID_SUBJECT, or none',
    })
    .refine(
      (env) =>
        env.NODE_ENV !== 'production' ||
        env.RAZORPAY_PROVIDER !== 'razorpay' ||
        RAZORPAY_PLATFORM_KEYS.every((key) => env[key]),
      {
        message: `Production with RAZORPAY_PROVIDER=razorpay needs ${RAZORPAY_PLATFORM_KEYS.join(', ')}`,
      },
    )
    .refine(
      (env) =>
        env.NODE_ENV !== 'production' ||
        env.ALLOW_TEST_PERIODS === 'true' ||
        !TEST_PERIODS.some((key) => env[key]),
      {
        message: `${TEST_PERIODS.join(', ')} are for testing only; remove them in production`,
      },
    )
    .refine((env) => env.ADMIN_JWT_SECRET !== env.JWT_SECRET, {
      message: 'ADMIN_JWT_SECRET must differ from JWT_SECRET',
    })
    .safeParse(config);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `  - ${i.path.join('.') || '(root)'}: ${i.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }
  return parsed.data;
}
