import { z } from 'zod';

// ---------------------------------------------------------------------------
// Shared value types
// ---------------------------------------------------------------------------

export const whatsAppSenderSchema = z.enum(['RESTRO', 'OWN']);
export const wabaQualitySchema = z.enum(['GREEN', 'YELLOW', 'RED']);
export const wabaDisplayNameStatusSchema = z.enum(['APPROVED', 'PENDING', 'REJECTED']);
export const wabaTemplateStatusSchema = z.enum(['NONE', 'PENDING', 'APPROVED', 'REJECTED']);
export const whatsAppMsgStatusSchema = z.enum([
  'QUEUED',
  'SENT',
  'DELIVERED',
  'READ',
  'FAILED',
  'NOT_SENT',
]);

// ---------------------------------------------------------------------------
// Settings – GET /restaurant/whatsapp
// ---------------------------------------------------------------------------

export const whatsAppSettingsSchema = z
  .object({
    guestReceiptsEnabled: z.boolean(),
    senderType: whatsAppSenderSchema,
    connection: z
      .object({
        wabaId: z.string(),
        phoneNumberId: z.string(),
        displayName: z.string(),
        phoneNumber: z.string(),
        numberType: z.enum(['APP_COEXISTENCE', 'API_ONLY']),
        quality: wabaQualitySchema,
        dailyLimit: z.number().int(),
        displayNameStatus: wabaDisplayNameStatusSchema,
        displayNameRejection: z.string().nullable(),
        billTemplateStatus: wabaTemplateStatusSchema,
        billTemplateRejection: z.string().nullable(),
        connectedByUserId: z.string().uuid(),
        connectedByName: z.string(),
        connectedAt: z.string().datetime(),
        /** True when the number is connected but something blocks sending (quality, template). */
        isHealthy: z.boolean(),
        /** Human-readable reason Restro fallback is in use, if relevant. */
        fallbackReason: z.string().nullable(),
      })
      .nullable(),
    /**
     * What the web needs to open Meta's Embedded Signup popup. Null when the server isn't set
     * up for it (no Meta app, config ID or token encryption key).
     */
    signup: z
      .object({
        appId: z.string(),
        configId: z.string(),
        apiVersion: z.string(),
      })
      .nullable(),
  })
  .strict();

export type WhatsAppSettings = z.infer<typeof whatsAppSettingsSchema>;

// ---------------------------------------------------------------------------
// Settings – PATCH /restaurant/whatsapp
// ---------------------------------------------------------------------------

export const updateWhatsAppSettingsSchema = z
  .object({
    guestReceiptsEnabled: z.boolean().optional(),
    senderType: whatsAppSenderSchema.optional(),
  })
  .strict();

export type UpdateWhatsAppSettingsRequest = z.infer<typeof updateWhatsAppSettingsSchema>;

// ---------------------------------------------------------------------------
// Connect – POST /restaurant/whatsapp/connect
// Called by the web after Meta's Embedded Signup popup finishes. The popup gives us a
// short-lived code (valid ~30 seconds) plus the WABA and phone-number IDs the owner picked.
// The server exchanges the code, subscribes Restro to the WABA, registers a new number and
// submits the bill-paid template.
// ---------------------------------------------------------------------------

const metaIdSchema = z.string().regex(/^\d{1,30}$/, 'Invalid Meta ID');

export const connectWhatsAppRequestSchema = z
  .object({
    /** Code from FB.login's authResponse (response_type: 'code'). */
    code: z.string().min(1).max(2000),
    /**
     * From the WA_EMBEDDED_SIGNUP FINISH message, when Meta sends one. Coexistence onboarding
     * reports only the WABA, and sometimes no message arrives at all; the server then finds
     * the WABA and number the owner shared from the access token.
     */
    wabaId: metaIdSchema.optional(),
    phoneNumberId: metaIdSchema.optional(),
    /** APP_COEXISTENCE keeps the WhatsApp Business app; API_ONLY is a number not on WhatsApp. */
    numberType: z.enum(['APP_COEXISTENCE', 'API_ONLY']),
  })
  .strict();

export type ConnectWhatsAppRequest = z.infer<typeof connectWhatsAppRequestSchema>;

/** A number the owner shared with Restro during Embedded Signup. */
export const sharedWhatsAppNumberSchema = z
  .object({
    wabaId: z.string(),
    phoneNumberId: z.string(),
    displayPhoneNumber: z.string(),
    verifiedName: z.string(),
  })
  .strict();

export type SharedWhatsAppNumber = z.infer<typeof sharedWhatsAppNumberSchema>;

/**
 * Either the restaurant is connected, or the owner shared several numbers and must pick one.
 * `pendingToken` is an opaque, encrypted, short-lived handle the web sends back with the choice.
 */
export const connectWhatsAppResponseSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('connected'), settings: whatsAppSettingsSchema }).strict(),
  z
    .object({
      status: z.literal('choose_number'),
      pendingToken: z.string().min(1),
      numbers: z.array(sharedWhatsAppNumberSchema).min(2),
    })
    .strict(),
]);

export type ConnectWhatsAppResponse = z.infer<typeof connectWhatsAppResponseSchema>;

// ---------------------------------------------------------------------------
// Choose number – POST /restaurant/whatsapp/connect/number
// Finishes a connect that returned `choose_number`.
// ---------------------------------------------------------------------------

export const chooseWhatsAppNumberRequestSchema = z
  .object({
    pendingToken: z.string().min(1).max(4000),
    wabaId: metaIdSchema,
    phoneNumberId: metaIdSchema,
  })
  .strict();

export type ChooseWhatsAppNumberRequest = z.infer<typeof chooseWhatsAppNumberRequestSchema>;

// ---------------------------------------------------------------------------
// Disconnect – DELETE /restaurant/whatsapp/connect
// ---------------------------------------------------------------------------

export const disconnectWhatsAppResponseSchema = z.object({ ok: z.literal(true) }).strict();
export type DisconnectWhatsAppResponse = z.infer<typeof disconnectWhatsAppResponseSchema>;

// ---------------------------------------------------------------------------
// Test message – POST /restaurant/whatsapp/test
// ---------------------------------------------------------------------------

export const sendTestWhatsAppRequestSchema = z
  .object({
    toPhone: z
      .string()
      .regex(/^\+91[6-9]\d{9}$/, 'Enter a valid Indian mobile number (+91 followed by 10 digits)'),
  })
  .strict();

export type SendTestWhatsAppRequest = z.infer<typeof sendTestWhatsAppRequestSchema>;

export const sendTestWhatsAppResponseSchema = z.object({ messageId: z.string() }).strict();
export type SendTestWhatsAppResponse = z.infer<typeof sendTestWhatsAppResponseSchema>;

// ---------------------------------------------------------------------------
// Resubmit template – POST /restaurant/whatsapp/template/resubmit
// ---------------------------------------------------------------------------

export const resubmitTemplateResponseSchema = z
  .object({ status: wabaTemplateStatusSchema })
  .strict();
export type ResubmitTemplateResponse = z.infer<typeof resubmitTemplateResponseSchema>;

// ---------------------------------------------------------------------------
// Record-payment extension (REST-119)
// waPhone + waSendReceipt are added to the existing RecordPaymentRequest
// as optional fields; the WhatsApp message ID is returned in the response.
// ---------------------------------------------------------------------------

export const waPaymentExtensionSchema = z
  .object({
    /** If provided and waSendReceipt=true, send the bill-paid template to this number. */
    waPhone: z
      .string()
      .regex(/^\+91[6-9]\d{9}$/, 'Enter a valid Indian mobile number (+91 followed by 10 digits)')
      .optional(),
    waSendReceipt: z.boolean().optional(),
  })
  .strict();

export type WaPaymentExtension = z.infer<typeof waPaymentExtensionSchema>;

// ---------------------------------------------------------------------------
// WhatsApp message (delivery status, returned on bill detail)
// ---------------------------------------------------------------------------

export const whatsAppMessageSchema = z
  .object({
    id: z.string().uuid(),
    sender: whatsAppSenderSchema,
    senderReason: z.string().nullable(),
    toPhone: z.string(),
    templateName: z.string(),
    status: whatsAppMsgStatusSchema,
    failReason: z.string().nullable(),
    sentAt: z.string().datetime().nullable(),
    deliveredAt: z.string().datetime().nullable(),
    readAt: z.string().datetime().nullable(),
    failedAt: z.string().datetime().nullable(),
    createdAt: z.string().datetime(),
  })
  .strict();

export type WhatsAppMessage = z.infer<typeof whatsAppMessageSchema>;

// ---------------------------------------------------------------------------
// Bill-list row chip (abbreviated status)
// ---------------------------------------------------------------------------

export const billWhatsAppChipSchema = z
  .object({
    messageId: z.string().uuid(),
    status: whatsAppMsgStatusSchema,
  })
  .nullable();

export type BillWhatsAppChip = z.infer<typeof billWhatsAppChipSchema>;

// ---------------------------------------------------------------------------
// Meta webhook payload
// The envelope is parsed loosely: Meta sends many fields, and only some of them matter.
// Each change's `value` is then parsed with the schema for its `field`.
// ---------------------------------------------------------------------------

export const metaWebhookPayloadSchema = z.object({
  object: z.literal('whatsapp_business_account'),
  entry: z.array(
    z.object({
      /** The WABA ID the event is about. */
      id: z.string(),
      changes: z.array(z.object({ field: z.string(), value: z.unknown() })),
    }),
  ),
});

/** field = "messages": delivery statuses (inbound messages are ignored). */
export const metaMessagesValueSchema = z.object({
  statuses: z
    .array(
      z.object({
        id: z.string(),
        status: z.enum(['sent', 'delivered', 'read', 'failed']),
        timestamp: z.string(),
        errors: z.array(z.object({ code: z.number(), title: z.string() })).optional(),
      }),
    )
    .optional(),
});

/** field = "message_template_status_update". */
export const metaTemplateStatusValueSchema = z.object({
  event: z.string(),
  message_template_name: z.string(),
  message_template_language: z.string().optional(),
  reason: z.string().nullish(),
});

export type MetaWebhookPayload = z.infer<typeof metaWebhookPayloadSchema>;

// ---------------------------------------------------------------------------
// Owner WhatsApp number (verified with a one-time code sent over WhatsApp)
// ---------------------------------------------------------------------------

export const WA_CODE_LENGTH = 6;
export const WA_CODE_TTL_MINUTES = 10;
export const WA_CODE_RESEND_SECONDS = 30;
export const WA_CODE_MAX_ATTEMPTS = 3;

export const indianMobileSchema = z
  .string()
  .regex(/^\+91[6-9]\d{9}$/, 'Enter a 10-digit Indian mobile number starting with 6, 7, 8 or 9.');

export const ownerWhatsAppSchema = z
  .object({
    /** Verified number, or null. */
    phone: z.string().nullable(),
    verifiedAt: z.string().datetime().nullable(),
    optIn: z.boolean(),
    /** The latest code that was sent and not yet used, if any. */
    pending: z
      .object({
        phone: z.string(),
        expiresAt: z.string().datetime(),
        resendAvailableAt: z.string().datetime(),
        attemptsLeft: z.number().int().min(0),
        /** True once the code expired or ran out of attempts: a new code is needed. */
        expired: z.boolean(),
        /** Meta's delivery status for the code message. FAILED usually means the number isn't on WhatsApp. */
        delivery: whatsAppMsgStatusSchema,
      })
      .nullable(),
  })
  .strict();

export const sendOwnerWhatsAppCodeRequestSchema = z
  .object({
    phone: indianMobileSchema,
    /** Meta requires an explicit opt-in before a business messages someone. */
    optIn: z.literal(true, {
      errorMap: () => ({ message: 'Tick the box to get updates on WhatsApp.' }),
    }),
  })
  .strict();

export const verifyOwnerWhatsAppCodeRequestSchema = z
  .object({
    code: z.string().regex(/^\d{6}$/, 'Enter the 6-digit code.'),
  })
  .strict();

export const updateOwnerWhatsAppRequestSchema = z
  .object({
    optIn: z.boolean(),
  })
  .strict();

export type OwnerWhatsApp = z.infer<typeof ownerWhatsAppSchema>;
export type SendOwnerWhatsAppCodeRequest = z.infer<typeof sendOwnerWhatsAppCodeRequestSchema>;
export type VerifyOwnerWhatsAppCodeRequest = z.infer<typeof verifyOwnerWhatsAppCodeRequestSchema>;
export type UpdateOwnerWhatsAppRequest = z.infer<typeof updateOwnerWhatsAppRequestSchema>;
