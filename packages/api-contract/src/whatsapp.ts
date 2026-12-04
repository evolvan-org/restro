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
// Called by the front-end after Meta's Embedded Signup completes and passes
// us the short-lived code.  We exchange it, register the sender and provision
// the bill-paid template.
// ---------------------------------------------------------------------------

export const connectWhatsAppRequestSchema = z
  .object({
    /** Short-lived code from Meta Embedded Signup OAuth callback. */
    code: z.string().min(1),
    /** Config ID of the Embedded Signup configuration used. */
    configId: z.string().min(1),
    /** "app" (coexistence) or "new" (API-only). */
    numberType: z.enum(['APP_COEXISTENCE', 'API_ONLY']),
  })
  .strict();

export type ConnectWhatsAppRequest = z.infer<typeof connectWhatsAppRequestSchema>;

export const connectWhatsAppResponseSchema = z
  .object({
    connection: whatsAppSettingsSchema.shape.connection.unwrap(),
  })
  .strict();

export type ConnectWhatsAppResponse = z.infer<typeof connectWhatsAppResponseSchema>;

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
// Meta webhook payload (inbound delivery status)
// ---------------------------------------------------------------------------

export const metaWebhookEntrySchema = z.object({
  id: z.string(),
  changes: z.array(
    z.object({
      value: z.object({
        messaging_product: z.literal('whatsapp'),
        statuses: z
          .array(
            z.object({
              id: z.string(),
              status: z.enum(['sent', 'delivered', 'read', 'failed']),
              timestamp: z.string(),
              errors: z
                .array(z.object({ code: z.number(), title: z.string() }))
                .optional(),
            }),
          )
          .optional(),
      }),
      field: z.literal('messages'),
    }),
  ),
});

export const metaWebhookPayloadSchema = z.object({
  object: z.literal('whatsapp_business_account'),
  entry: z.array(metaWebhookEntrySchema),
});

export type MetaWebhookPayload = z.infer<typeof metaWebhookPayloadSchema>;
