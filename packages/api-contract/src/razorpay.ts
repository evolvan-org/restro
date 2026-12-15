import { z } from 'zod';

import { billMoneySchema } from './bills';

/**
 * REST-121: Razorpay online payments using each restaurant’s merchant account. Fake mode is
 * for development and automated tests. Amounts on the wire are decimal rupee strings except `amountPaise`,
 * which is exactly what Razorpay Checkout expects.
 */
export const razorpayProviderSchema = z.enum(['razorpay', 'fake']);
export type RazorpayProvider = z.infer<typeof razorpayProviderSchema>;

/**
 * Which Razorpay setup takes new payments. OWN_ACCOUNT: the restaurant's own keys, money settles to
 * its account. ROUTE: Restro's platform account collects and Razorpay Route transfers the money to
 * the restaurant's linked account (less the platform fee).
 */
export const razorpayPaymentModeSchema = z.enum(['OWN_ACCOUNT', 'ROUTE']);
export type RazorpayPaymentMode = z.infer<typeof razorpayPaymentModeSchema>;

export const razorpayRouteAccountSourceSchema = z.enum(['LINKED', 'ONBOARDED']);
export type RazorpayRouteAccountSource = z.infer<typeof razorpayRouteAccountSourceSchema>;

/** Something Razorpay still needs before it activates the Route account. */
export const razorpayRouteRequirementSchema = z
  .object({
    field: z.string().nullable(),
    reason: z.string().nullable(),
    description: z.string().nullable(),
    resolutionUrl: z.string().nullable(),
  })
  .strict();
export type RazorpayRouteRequirement = z.infer<typeof razorpayRouteRequirementSchema>;

export const razorpayRouteAccountSchema = z
  .object({
    accountId: z.string(),
    source: razorpayRouteAccountSourceSchema,
    /** Route product activation (requested, needs_clarification, under_review, activated, suspended). */
    activationStatus: z.string().nullable(),
    requirements: z.array(razorpayRouteRequirementSchema),
    enabled: z.boolean(),
    /** True when new payments can be transferred to this account. */
    ready: z.boolean(),
  })
  .strict();
export type RazorpayRouteAccount = z.infer<typeof razorpayRouteAccountSchema>;

export const restaurantRazorpaySettingsSchema = z
  .object({
    mode: razorpayPaymentModeSchema,
    /** Own keys: payments enabled with the saved credentials. */
    enabled: z.boolean(),
    keyId: z.string().nullable(),
    canEdit: z.boolean(),
    storageAvailable: z.boolean(),
    webhookPath: z.string(),
    route: z
      .object({
        /** False when Restro has not configured its platform Razorpay account. */
        available: z.boolean(),
        /** Percentage of the bill Restro keeps; tips always go in full to the restaurant. */
        platformFeePercent: z.string(),
        account: razorpayRouteAccountSchema.nullable(),
      })
      .strict(),
  })
  .strict();
export type RestaurantRazorpaySettings = z.infer<typeof restaurantRazorpaySettingsSchema>;

export const updateRestaurantRazorpaySettingsSchema = z
  .object({
    enabled: z.boolean(),
    credentials: z
      .object({
        keyId: z
          .string()
          .trim()
          .max(100)
          .regex(/^rzp_(test|live)_[A-Za-z0-9]+$/, 'Enter a Razorpay Key ID'),
        keySecret: z.string().trim().min(1, 'Enter the Razorpay Key Secret').max(255),
        webhookSecret: z.string().trim().min(1, 'Enter a webhook secret').max(255),
      })
      .strict()
      .optional(),
  })
  .strict();
export type UpdateRestaurantRazorpaySettings = z.infer<
  typeof updateRestaurantRazorpaySettingsSchema
>;

export const updateRazorpayPaymentModeSchema = z
  .object({ mode: razorpayPaymentModeSchema })
  .strict();
export type UpdateRazorpayPaymentMode = z.infer<typeof updateRazorpayPaymentModeSchema>;

export const razorpayRouteAccountIdSchema = z
  .string()
  .trim()
  .regex(/^acc_[A-Za-z0-9]{6,30}$/, 'Enter a Razorpay linked account ID (acc_…)');

/** Use a linked account that was already created (and activated) in the Razorpay Dashboard. */
export const linkRazorpayRouteAccountSchema = z
  .object({ accountId: razorpayRouteAccountIdSchema })
  .strict();
export type LinkRazorpayRouteAccount = z.infer<typeof linkRazorpayRouteAccountSchema>;

export const updateRazorpayRouteSchema = z.object({ enabled: z.boolean() }).strict();
export type UpdateRazorpayRoute = z.infer<typeof updateRazorpayRouteSchema>;

export const razorpayRouteBusinessTypeSchema = z.enum([
  'proprietorship',
  'partnership',
  'private_limited',
  'public_limited',
  'llp',
  'individual',
  'trust',
  'society',
  'ngo',
  'not_yet_registered',
  'other',
]);
export type RazorpayRouteBusinessType = z.infer<typeof razorpayRouteBusinessTypeSchema>;

/** Business types for which Razorpay requires the business PAN. */
export const ROUTE_BUSINESS_PAN_REQUIRED: readonly RazorpayRouteBusinessType[] = [
  'partnership',
  'private_limited',
  'public_limited',
  'llp',
  'trust',
  'society',
  'ngo',
];

const panSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{3}[CHFATBJGLP][A-Z]\d{4}[A-Z]$/, 'Enter a valid PAN');
const indianPhoneSchema = z
  .string()
  .trim()
  .regex(/^\d{10}$/, 'Enter a 10-digit phone number');

/**
 * Creates the Route linked account in-app: business, the one stakeholder Route allows, and the
 * settlement bank account. Sent to Razorpay as-is; Restro does not store PAN or bank details.
 */
export const onboardRazorpayRouteAccountSchema = z
  .object({
    business: z
      .object({
        legalName: z.string().trim().min(4).max(200),
        displayName: z.string().trim().min(1).max(255).optional(),
        type: razorpayRouteBusinessTypeSchema,
        email: z.string().trim().email().max(132),
        phone: indianPhoneSchema,
        contactName: z.string().trim().min(4).max(255),
        pan: panSchema.optional(),
        gst: z
          .string()
          .trim()
          .toUpperCase()
          .regex(/^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d]$/, 'Enter a valid GSTIN')
          .optional(),
        address: z
          .object({
            street1: z.string().trim().min(1).max(100),
            street2: z.string().trim().max(100).optional(),
            city: z.string().trim().min(2).max(100),
            state: z.string().trim().min(2).max(32),
            postalCode: z
              .string()
              .trim()
              .regex(/^\d{6}$/, 'Enter a 6-digit PIN code'),
          })
          .strict(),
      })
      .strict(),
    stakeholder: z
      .object({
        name: z.string().trim().min(1).max(255),
        email: z.string().trim().email().max(132),
        /** Personal PAN: the 4th character is P. */
        pan: panSchema.refine((pan) => pan[3] === 'P', 'Enter a personal PAN (4th letter P)'),
      })
      .strict(),
    bank: z
      .object({
        accountNumber: z
          .string()
          .trim()
          .regex(/^[A-Za-z0-9]{5,20}$/, 'Enter the bank account number'),
        ifsc: z
          .string()
          .trim()
          .toUpperCase()
          .regex(/^[A-Z]{4}0[A-Z0-9]{6}$/, 'Enter a valid IFSC'),
        beneficiaryName: z.string().trim().min(1).max(120),
      })
      .strict(),
    acceptTerms: z.literal(true, {
      errorMap: () => ({ message: 'Accept Razorpay’s terms to continue' }),
    }),
  })
  .strict()
  .superRefine((input, ctx) => {
    if (ROUTE_BUSINESS_PAN_REQUIRED.includes(input.business.type) && !input.business.pan) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['business', 'pan'],
        message: 'Razorpay needs the business PAN for this business type',
      });
    }
  });
export type OnboardRazorpayRouteAccount = z.infer<typeof onboardRazorpayRouteAccountSchema>;

/** Guests can tip at most this much in one payment (rupees). */
export const RAZORPAY_MAX_TIP = 5000;
export const RAZORPAY_TIP_PRESETS = [20, 50, 100] as const;

const tipAmountSchema = billMoneySchema.refine(
  (value) => Number(value) <= RAZORPAY_MAX_TIP,
  `Tips are limited to ₹${RAZORPAY_MAX_TIP}`,
);

export const razorpayGatewayStatusSchema = z.enum(['CREATED', 'CAPTURED', 'FAILED', 'CANCELLED']);
export type RazorpayGatewayStatus = z.infer<typeof razorpayGatewayStatusSchema>;

/** A waiter a guest or staff member can send the tip to. */
export const tipRecipientOptionSchema = z
  .object({
    id: z.string().uuid(),
    name: z.string(),
    /** This table's captain (or the reservation's captain). */
    isTableCaptain: z.boolean(),
  })
  .strict();
export type TipRecipientOption = z.infer<typeof tipRecipientOptionSchema>;

// ----- Guest (QR) checkout -----

export const qrPaymentOptionsResponseSchema = z
  .object({
    /** False when the restaurant cannot start new online payments. */
    enabled: z.boolean(),
    provider: razorpayProviderSchema,
    tipPresets: z.array(z.number().int().positive()),
    maxTip: z.number().int().positive(),
    waiters: z.array(tipRecipientOptionSchema),
    defaultWaiterId: z.string().uuid().nullable(),
  })
  .strict();
export type QrPaymentOptionsResponse = z.infer<typeof qrPaymentOptionsResponseSchema>;

export const qrRazorpayOrderRequestSchema = z
  .object({
    /** The share to pay. Pay the full bill by first splitting with mode FULL. */
    shareId: z.string().uuid(),
    tipAmount: tipAmountSchema.default('0.00'),
    tipRecipientUserId: z.string().uuid().nullable().optional(),
  })
  .strict();
export type QrRazorpayOrderRequest = z.input<typeof qrRazorpayOrderRequestSchema>;

export const qrRazorpayOrderResponseSchema = z
  .object({
    transactionId: z.string().uuid(),
    provider: razorpayProviderSchema,
    /** Public Razorpay key id for Checkout. */
    keyId: z.string(),
    razorpayOrderId: z.string(),
    amountPaise: z.number().int().positive(),
    currency: z.string().length(3),
    baseAmount: billMoneySchema,
    tipAmount: billMoneySchema,
    totalAmount: billMoneySchema,
    restaurantName: z.string(),
    description: z.string(),
    prefill: z.object({ name: z.string(), contact: z.string().nullable() }).strict(),
    /** Fake mode only: a valid signature so the test checkout can complete without Razorpay. */
    fake: z.object({ razorpayPaymentId: z.string(), razorpaySignature: z.string() }).optional(),
  })
  .strict();
export type QrRazorpayOrderResponse = z.infer<typeof qrRazorpayOrderResponseSchema>;

export const qrRazorpayVerifyRequestSchema = z
  .object({
    razorpayOrderId: z.string().min(1).max(100),
    razorpayPaymentId: z.string().min(1).max(100),
    razorpaySignature: z.string().regex(/^[a-f0-9]{64}$/, 'Invalid signature'),
  })
  .strict();
export type QrRazorpayVerifyRequest = z.infer<typeof qrRazorpayVerifyRequestSchema>;

// Razorpay sends additional fields. Validate the fields used for lookup and settlement.
const razorpayWebhookIdSchema = z.string().min(1).max(100);
const razorpayWebhookPaymentSchema = z.object({
  entity: z.object({
    id: razorpayWebhookIdSchema,
    order_id: razorpayWebhookIdSchema.nullish(),
    method: z.string().min(1).max(30).nullish(),
    error_description: z.string().nullish(),
  }),
});
const razorpayWebhookPaymentPayloadSchema = z.object({ payment: razorpayWebhookPaymentSchema });

export const razorpayWebhookEnvelopeSchema = z.object({ event: z.string().min(1) });
export const razorpayWebhookEventSchema = z.discriminatedUnion('event', [
  z.object({ event: z.literal('payment.captured'), payload: razorpayWebhookPaymentPayloadSchema }),
  z.object({ event: z.literal('order.paid'), payload: razorpayWebhookPaymentPayloadSchema }),
  z.object({ event: z.literal('payment.failed'), payload: razorpayWebhookPaymentPayloadSchema }),
  z.object({
    event: z.literal('payment_link.paid'),
    payload: razorpayWebhookPaymentPayloadSchema.extend({
      payment_link: z.object({ entity: z.object({ id: razorpayWebhookIdSchema }) }),
    }),
  }),
]);
export type RazorpayWebhookEvent = z.infer<typeof razorpayWebhookEventSchema>;

// Route (Restro's platform webhook): transfers to linked accounts and their activation.
export const razorpayTransferWebhookSchema = z.object({
  event: z.enum(['transfer.processed', 'transfer.failed']),
  payload: z.object({
    transfer: z.object({
      entity: z.object({
        id: razorpayWebhookIdSchema,
        status: z.string().min(1).max(30),
        recipient: razorpayWebhookIdSchema,
        notes: z
          .union([z.record(z.string()), z.array(z.unknown())])
          .transform((notes) => (Array.isArray(notes) ? {} : notes))
          .nullish(),
      }),
    }),
  }),
});

export const ROUTE_PRODUCT_EVENTS = [
  'product.route.under_review',
  'product.route.needs_clarification',
  'product.route.activated',
] as const;

export const razorpayRouteProductWebhookSchema = z.object({
  event: z.enum(ROUTE_PRODUCT_EVENTS),
  payload: z.object({
    merchant_product: z.object({
      entity: z.object({
        id: razorpayWebhookIdSchema,
        activation_status: z.string().min(1).max(32),
        merchant_id: razorpayWebhookIdSchema,
      }),
      data: z
        .union([
          z.object({
            requirements: z
              .array(
                z.object({
                  field_reference: z.string().nullish(),
                  reason_code: z.string().nullish(),
                  description: z.string().nullish(),
                  resolution_url: z.string().nullish(),
                }),
              )
              .optional(),
          }),
          z.array(z.unknown()),
        ])
        .nullish(),
    }),
  }),
});

/**
 * A Razorpay payment link (shown as a QR) for an unpaid share at the table, so someone else, such
 * as a tablemate without the app open, can scan it and pay that share by UPI. Answered with a
 * `RazorpayLink`; asking again reuses the open link, after checking it with Razorpay.
 */
export const qrRazorpayShareLinkRequestSchema = z.object({ shareId: z.string().uuid() }).strict();
export type QrRazorpayShareLinkRequest = z.infer<typeof qrRazorpayShareLinkRequestSchema>;

// ----- Staff POS payment link / dynamic QR -----

export const createRazorpayLinkRequestSchema = z
  .object({
    tipAmount: tipAmountSchema.default('0.00'),
    /** Omit to default to the table's (or reservation's) captain; null for nobody. */
    tipRecipientUserId: z.string().uuid().nullable().optional(),
  })
  .strict();
export type CreateRazorpayLinkRequest = z.input<typeof createRazorpayLinkRequestSchema>;

export const razorpayLinkSchema = z
  .object({
    transactionId: z.string().uuid(),
    status: razorpayGatewayStatusSchema,
    paymentLinkUrl: z.string().url().nullable(),
    baseAmount: billMoneySchema,
    tipAmount: billMoneySchema,
    totalAmount: billMoneySchema,
    currency: z.string(),
    tipRecipient: z.object({ id: z.string().uuid(), name: z.string() }).strict().nullable(),
    expiresAt: z.string().datetime().nullable(),
    razorpayPaymentId: z.string().nullable(),
    method: z.string().nullable(),
    capturedAt: z.string().datetime().nullable(),
    /** Why the payment failed, or why a captured payment could not close the bill. */
    failureReason: z.string().nullable(),
    createdAt: z.string().datetime(),
  })
  .strict();
export type RazorpayLink = z.infer<typeof razorpayLinkSchema>;

export const billRazorpayStateSchema = z
  .object({
    /** False when the restaurant cannot start new online payments. */
    enabled: z.boolean(),
    provider: razorpayProviderSchema,
    waiters: z.array(tipRecipientOptionSchema),
    defaultTipRecipientId: z.string().uuid().nullable(),
    /** The latest staff link for this bill, if any. */
    link: razorpayLinkSchema.nullable(),
    /** Every captured Razorpay payment on this bill (staff link or QR guest), oldest first. */
    captured: z.array(razorpayLinkSchema),
  })
  .strict();
export type BillRazorpayState = z.infer<typeof billRazorpayStateSchema>;

export const billRazorpayQuerySchema = z
  .object({ refresh: z.enum(['true', 'false']).optional() })
  .strict();
export type BillRazorpayQuery = z.infer<typeof billRazorpayQuerySchema>;
