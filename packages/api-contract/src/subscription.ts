import { z } from 'zod';

import { billingIntervalSchema, subscriptionSummarySchema } from './packages';

const paise = z.number().int().min(0);

/** `GET /subscription`: the restaurant's plan, state, dates and scheduled change. 404 before one is picked. */
export const subscriptionResponseSchema = subscriptionSummarySchema
  .extend({
    /** Ex-GST price locked at purchase; null for trials and complimentary plans. */
    pricePaise: paise.nullable(),
    currentPeriodStart: z.string().datetime().nullable(),
    /** The scheduled smaller package is already paid for, so it can't be cancelled. */
    pendingChangePaid: z.boolean(),
    /** False until the owner picks a plan in setup, which starts the trial. */
    planChosen: z.boolean(),
  })
  .strict();

export const quoteRequestSchema = z
  .object({ packageId: z.string().uuid(), interval: billingIntervalSchema })
  .strict();

export const subscriptionPaymentKindSchema = z.enum(['NEW', 'RENEWAL', 'UPGRADE']);

export const quoteResponseSchema = z
  .object({
    kind: subscriptionPaymentKindSchema,
    /** What is actually sold: an upgrade keeps the running term's interval. */
    interval: billingIntervalSchema,
    /** Ex-GST price of a full term, locked by this purchase. */
    pricePaise: paise,
    /** Ex-GST amount due now. */
    amountPaise: paise,
    gstPaise: paise,
    totalPaise: paise,
    creditPaise: paise,
    /** Upgrades only: the charge covers `remainingDays` of `termDays`. */
    proration: z
      .object({ remainingDays: z.number().int().min(0), termDays: z.number().int().min(1) })
      .strict()
      .nullable(),
    periodStart: z.string().datetime(),
    periodEnd: z.string().datetime(),
  })
  .strict();

export const startCheckoutRequestSchema = quoteRequestSchema;

export const startCheckoutResponseSchema = z
  .object({
    paymentId: z.string().uuid(),
    gatewayOrderId: z.string(),
    keyId: z.string(),
    /** Total charged, including GST. */
    amountPaise: paise,
    currency: z.literal('INR'),
    provider: z.enum(['razorpay', 'fake']),
    quote: quoteResponseSchema,
  })
  .strict();

export const confirmCheckoutRequestSchema = z
  .object({
    paymentId: z.string().uuid(),
    gatewayOrderId: z.string().min(1).max(100),
    gatewayPaymentId: z.string().min(1).max(100),
    signature: z.string().min(1).max(256),
  })
  .strict();

/** Test provider only: "pays" the order and returns what a real checkout would hand back. */
export const simulateCheckoutRequestSchema = z.object({ paymentId: z.string().uuid() }).strict();
export const simulateCheckoutResponseSchema = confirmCheckoutRequestSchema;

/** Auto-debit for a monthly plan, approved once in Razorpay Checkout. */
export const startMandateRequestSchema = z.object({ packageId: z.string().uuid() }).strict();

export const startMandateResponseSchema = z
  .object({
    mandateId: z.string().uuid(),
    gatewaySubscriptionId: z.string(),
    keyId: z.string(),
    provider: z.enum(['razorpay', 'fake']),
    /** Charged every month, including GST. */
    amountPaise: paise,
    /** Null when the first month is charged on approval. */
    firstChargeAt: z.string().datetime().nullable(),
  })
  .strict();

/** Only names the mandate: the API reads its real state from Razorpay. */
export const confirmMandateRequestSchema = z.object({ mandateId: z.string().uuid() }).strict();
export const simulateMandateRequestSchema = confirmMandateRequestSchema;

/** `POST /subscription/trial-plan`: the plan to try for free. */
export const chooseTrialPlanRequestSchema = z.object({ packageId: z.string().uuid() }).strict();

export const scheduleDowngradeRequestSchema = z.object({ packageId: z.string().uuid() }).strict();

export const subscriptionPaymentSchema = z
  .object({
    id: z.string().uuid(),
    packageName: z.string(),
    interval: billingIntervalSchema,
    kind: subscriptionPaymentKindSchema,
    amountPaise: paise,
    gstPaise: paise,
    totalPaise: paise,
    periodStart: z.string().datetime(),
    periodEnd: z.string().datetime(),
    paidAt: z.string().datetime(),
    /** The plan changed before this was paid, so it bought nothing and has to be refunded. */
    refundDue: z.boolean(),
    /** Restro has sent the money back. */
    refunded: z.boolean(),
  })
  .strict();

/** `GET /subscription/payments`: completed payments, newest first. */
export const subscriptionPaymentListResponseSchema = z
  .object({ data: z.array(subscriptionPaymentSchema) })
  .strict();

export const subscriptionInvoiceStatusSchema = z.enum(['OPEN', 'OVERDUE', 'PAID', 'CANCELLED']);

export const subscriptionInvoiceSchema = z
  .object({
    id: z.string().uuid(),
    number: z.string(),
    status: subscriptionInvoiceStatusSchema,
    kind: subscriptionPaymentKindSchema,
    packageName: z.string(),
    interval: billingIntervalSchema,
    amountPaise: paise,
    gstPaise: paise,
    totalPaise: paise,
    periodStart: z.string().datetime(),
    periodEnd: z.string().datetime(),
    issuedAt: z.string().datetime(),
    /** The last day to pay ends at this moment. Null when it was paid as it was issued. */
    dueAt: z.string().datetime().nullable(),
    paidAt: z.string().datetime().nullable(),
    cancelReason: z.string().nullable(),
    /** It can be paid now. An older unpaid one is replaced by a new month instead. */
    payable: z.boolean(),
    /** Payments that didn't go through, newest first. */
    failedPayments: z.array(
      z.object({ failedAt: z.string().datetime(), reason: z.string().nullable() }).strict(),
    ),
  })
  .strict();

/** `GET /subscription/invoices`: every invoice, newest first. */
export const subscriptionInvoiceListResponseSchema = z
  .object({ data: z.array(subscriptionInvoiceSchema) })
  .strict();

export type SubscriptionInvoiceStatus = z.infer<typeof subscriptionInvoiceStatusSchema>;
export type SubscriptionInvoice = z.infer<typeof subscriptionInvoiceSchema>;
export type SubscriptionInvoiceListResponse = z.infer<typeof subscriptionInvoiceListResponseSchema>;
export type SubscriptionResponse = z.infer<typeof subscriptionResponseSchema>;
export type QuoteRequest = z.infer<typeof quoteRequestSchema>;
export type QuoteResponse = z.infer<typeof quoteResponseSchema>;
export type StartCheckoutRequest = z.infer<typeof startCheckoutRequestSchema>;
export type StartCheckoutResponse = z.infer<typeof startCheckoutResponseSchema>;
export type ConfirmCheckoutRequest = z.infer<typeof confirmCheckoutRequestSchema>;
export type SimulateCheckoutRequest = z.infer<typeof simulateCheckoutRequestSchema>;
export type SimulateCheckoutResponse = z.infer<typeof simulateCheckoutResponseSchema>;
export type StartMandateRequest = z.infer<typeof startMandateRequestSchema>;
export type StartMandateResponse = z.infer<typeof startMandateResponseSchema>;
export type ConfirmMandateRequest = z.infer<typeof confirmMandateRequestSchema>;
export type SimulateMandateRequest = z.infer<typeof simulateMandateRequestSchema>;
export type ChooseTrialPlanRequest = z.infer<typeof chooseTrialPlanRequestSchema>;
export type ScheduleDowngradeRequest = z.infer<typeof scheduleDowngradeRequestSchema>;
export type SubscriptionPayment = z.infer<typeof subscriptionPaymentSchema>;
export type SubscriptionPaymentListResponse = z.infer<typeof subscriptionPaymentListResponseSchema>;
