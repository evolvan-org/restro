import { z } from 'zod';

// ---------------------------------------------------------------------------
// Shared value types
// ---------------------------------------------------------------------------

/** Which number sent a message. Guest receipts always come from Restro's number today. */
export const whatsAppSenderSchema = z.enum(['RESTRO', 'OWN']);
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
// Guest receipts are sent from Restro's own WhatsApp number, with the restaurant's name in
// the message. (Connecting a restaurant's own number needs Meta app review and is set aside.)
// ---------------------------------------------------------------------------

export const whatsAppSettingsSchema = z
  .object({
    guestReceiptsEnabled: z.boolean(),
    /** Day-closing summary to owners and managers who verified and opted in (REST-131). */
    dayClosingSummaryEnabled: z.boolean(),
    /** False when this server has no Restro WhatsApp number configured, so nothing can be sent. */
    sendingAvailable: z.boolean(),
  })
  .strict();

export type WhatsAppSettings = z.infer<typeof whatsAppSettingsSchema>;

// ---------------------------------------------------------------------------
// Settings – PATCH /restaurant/whatsapp
// ---------------------------------------------------------------------------

export const updateWhatsAppSettingsSchema = z
  .object({
    guestReceiptsEnabled: z.boolean().optional(),
    dayClosingSummaryEnabled: z.boolean().optional(),
  })
  .strict()
  .refine((value) => Object.values(value).some((entry) => entry !== undefined), {
    message: 'Send at least one setting to change',
  });

export type UpdateWhatsAppSettingsRequest = z.infer<typeof updateWhatsAppSettingsSchema>;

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

export const sendTestWhatsAppResponseSchema = z
  .object({
    messageId: z.string(),
    /** False when `restro_bill_receipt` isn't approved yet, so the text-only receipt went instead. */
    pdfAttached: z.boolean(),
  })
  .strict();
export type SendTestWhatsAppResponse = z.infer<typeof sendTestWhatsAppResponseSchema>;

// ---------------------------------------------------------------------------
// Record-payment extension (REST-119)
// waPhone + waSendReceipt are added to the existing RecordPaymentRequest
// as optional fields; the WhatsApp message ID is returned in the response.
// ---------------------------------------------------------------------------

export const waPaymentExtensionSchema = z
  .object({
    /**
     * Send the receipt to this number instead of the guest's known one (or because none is
     * known). Without it the receipt goes to the guest's number on file, when there is one.
     */
    waPhone: z
      .string()
      .regex(/^\+91[6-9]\d{9}$/, 'Enter a valid Indian mobile number (+91 followed by 10 digits)')
      .optional(),
    /** false = don't send a receipt for this payment. Omitted or true = send automatically. */
    waSendReceipt: z.boolean().optional(),
  })
  .strict();

export type WaPaymentExtension = z.infer<typeof waPaymentExtensionSchema>;

// ---------------------------------------------------------------------------
// Receipt recipient (who the receipt will go to when the bill is paid)
// ---------------------------------------------------------------------------

export const receiptRecipientSourceSchema = z.enum(['RESERVATION', 'QR_GUEST']);

export const billReceiptRecipientSchema = z
  .object({
    /** The guest's number on file (E.164), or null when the cashier has to ask for one. */
    phone: z.string().nullable(),
    guestName: z.string().nullable(),
    /** Where the number came from: the reservation/walk-in, or a guest who joined via QR. */
    source: receiptRecipientSourceSchema.nullable(),
    /** The linked guest's email on file (REST-134), or null. */
    email: z.string().nullable(),
    /** The linked guest, when the bill has one; the send dialog can save the email to them. */
    guestId: z.string().uuid().nullable(),
    /** The restaurant sends WhatsApp receipts (Settings → WhatsApp). */
    receiptsEnabled: z.boolean(),
    /** Restro's WhatsApp number is set up on this server. */
    sendingAvailable: z.boolean(),
  })
  .strict();

export type BillReceiptRecipient = z.infer<typeof billReceiptRecipientSchema>;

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
// The envelope is parsed loosely: Meta sends many fields, and only message delivery statuses
// matter. Each change's `value` is parsed with the schema for its `field`.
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
