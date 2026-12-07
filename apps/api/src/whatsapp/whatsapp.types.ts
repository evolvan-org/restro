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
  /** Sent from the restaurant's own WABA (or Restro fallback) after a payment. */
  BILL_PAID: 'restro_bill_paid',
  /** Fallback variant of BILL_PAID sent from Restro's WABA on behalf of a restaurant. */
  BILL_PAID_FALLBACK: 'restro_bill_paid_fallback',
  /** Authentication template (copy-code button) that verifies an owner's WhatsApp number. */
  VERIFY_CODE: 'restro_verify_code',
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

export type VerifyCodeVariables = {
  code: string;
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
      template: typeof WA_TEMPLATE.BILL_PAID;
      variables: BillPaidVariables;
      idempotencyKey: string;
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
      template: typeof WA_TEMPLATE.VERIFY_CODE;
      variables: VerifyCodeVariables;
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

export interface WhatsAppAdapter {
  send(request: WaRequest): Promise<WaSendResult>;
}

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
