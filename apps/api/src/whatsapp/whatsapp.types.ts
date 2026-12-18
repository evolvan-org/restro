/**
 * WhatsApp adapter interface and shared types (REST-119).
 * Follows the same pattern as EmailAdapter / EMAIL_ADAPTER.
 */

// ---------------------------------------------------------------------------
// Template names
// ---------------------------------------------------------------------------

export const WA_TEMPLATE = {
  /** Sent from Restro's platform WABA to restaurant owners after onboarding. */
  ONBOARDING_WELCOME: 'restro_onboarding_welcome',
  /**
   * Guest receipt after a payment, sent from Restro's WABA on behalf of the restaurant (the
   * restaurant's name is the header). The name keeps "fallback" from when restaurants could
   * also send from their own number; it must match the template approved on Meta.
   */
  BILL_PAID_FALLBACK: 'restro_bill_paid_fallback',
  /**
   * Guest receipt with the itemized PDF attached as the document header. Used whenever it is
   * approved on Restro's WABA; until then receipts fall back to BILL_PAID_FALLBACK (text only).
   */
  BILL_RECEIPT: 'restro_bill_receipt',
  /** Authentication template (copy-code button) that verifies an owner's WhatsApp number. */
  VERIFY_CODE: 'restro_verify_code',
  /** End-of-day summary to owners and managers when a business day is closed (REST-131). */
  DAY_CLOSING_SUMMARY: 'restro_day_closing_summary',
} as const;

export type WaTemplateName = (typeof WA_TEMPLATE)[keyof typeof WA_TEMPLATE];

// ---------------------------------------------------------------------------
// Template variable types
// ---------------------------------------------------------------------------

export type OnboardingWelcomeVariables = {
  ownerName: string;
  restaurantName: string;
  dashboardUrl: string;
};

export type BillPaidVariables = {
  guestName: string;
  restaurantName: string;
  billNumber: string;
  amount: string; // e.g. "1,890.00"
  paymentMethod: string; // e.g. "UPI"
  dateTime: string; // e.g. "4 Dec 2026, 10:42 pm"
};

export type BillPaidFallbackVariables = BillPaidVariables;

export type BillReceiptVariables = BillPaidVariables & {
  /** The receipt PDF, already uploaded to Meta. */
  document: { mediaId: string; filename: string };
};

export type VerifyCodeVariables = {
  code: string;
};

/** Every value is single-line text: Meta rejects newlines in template variables. */
export type DayClosingSummaryVariables = {
  restaurantName: string;
  businessDate: string; // e.g. "13 Dec 2026"
  totalSales: string; // e.g. "48,250.00"
  paidBills: string;
  cash: string;
  card: string;
  upi: string;
  gst: string;
  cashVariance: string; // e.g. "-120.00" or "No difference"
  attentionLine: string; // "No flags" or "3 flags need review (2 loss, 1 waste)"
};

// ---------------------------------------------------------------------------
// Send request
// ---------------------------------------------------------------------------

export type WaRequest =
  | {
      toPhone: string; // E.164
      template: typeof WA_TEMPLATE.ONBOARDING_WELCOME;
      variables: OnboardingWelcomeVariables;
      idempotencyKey: string;
      /** Restro's platform phone-number ID (always used for system messages). */
      phoneNumberId: string;
      accessToken: string;
    }
  | {
      toPhone: string;
      template: typeof WA_TEMPLATE.BILL_PAID_FALLBACK;
      variables: BillPaidFallbackVariables;
      idempotencyKey: string;
      phoneNumberId: string;
      accessToken: string;
    }
  | {
      toPhone: string;
      template: typeof WA_TEMPLATE.BILL_RECEIPT;
      variables: BillReceiptVariables;
      idempotencyKey: string;
      phoneNumberId: string;
      accessToken: string;
    }
  | {
      toPhone: string;
      template: typeof WA_TEMPLATE.VERIFY_CODE;
      variables: VerifyCodeVariables;
      idempotencyKey: string;
      phoneNumberId: string;
      accessToken: string;
    }
  | {
      toPhone: string;
      template: typeof WA_TEMPLATE.DAY_CLOSING_SUMMARY;
      variables: DayClosingSummaryVariables;
      idempotencyKey: string;
      phoneNumberId: string;
      accessToken: string;
    };

// ---------------------------------------------------------------------------
// Send result
// ---------------------------------------------------------------------------

export type WaSendResult = {
  /** Meta's message ID (wamid). Used to match delivery-status webhooks. */
  metaMessageId: string;
};

// ---------------------------------------------------------------------------
// Adapter interface
// ---------------------------------------------------------------------------

export type WaMediaUpload = {
  phoneNumberId: string;
  accessToken: string;
  bytes: Buffer;
  filename: string;
  mimeType: 'application/pdf';
};

export interface WhatsAppAdapter {
  send(request: WaRequest): Promise<WaSendResult>;
  /** Uploads a file privately to Meta (kept 30 days) and returns its media ID. */
  uploadMedia(upload: WaMediaUpload): Promise<{ mediaId: string }>;
}

/** Meta error code for a template that doesn't exist (or isn't approved) in that language. */
export const META_TEMPLATE_MISSING = '132001';

export const WHATSAPP_ADAPTER = Symbol('WHATSAPP_ADAPTER');

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

export class WhatsAppDeliveryError extends Error {
  constructor(
    readonly code?: number,
    readonly metaError?: string,
  ) {
    super('WhatsApp delivery failed');
    this.name = WhatsAppDeliveryError.name;
  }
}
