import { z } from 'zod';

import { billMoneySchema } from './bills';

/**
 * REST-121: Razorpay online payments using each restaurant’s merchant account. Fake mode is
 * for development and automated tests. Amounts on the wire are decimal rupee strings except `amountPaise`,
 * which is exactly what Razorpay Checkout expects.
 */
export const razorpayProviderSchema = z.enum(['razorpay', 'fake']);
export type RazorpayProvider = z.infer<typeof razorpayProviderSchema>;

export const restaurantRazorpaySettingsSchema = z
  .object({
    /** Payments enabled with the restaurant's saved credentials. */
    enabled: z.boolean(),
    keyId: z.string().nullable(),
    canEdit: z.boolean(),
    storageAvailable: z.boolean(),
    webhookPath: z.string(),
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
