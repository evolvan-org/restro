import type { RazorpayProvider } from '@rms/api-contract';

/** Razorpay's REST API, reduced to what REST-121 uses. Amounts are integer paise. */
export interface RazorpayGateway {
  readonly provider: RazorpayProvider;
  readonly keyId: string;
  /** Secret that signs Checkout responses. */
  readonly keySecret: string;
  readonly webhookSecret: string;
  createOrder(input: {
    amountPaise: number;
    currency: string;
    receipt: string;
    notes: Record<string, string>;
  }): Promise<{ id: string }>;
  createPaymentLink(input: {
    amountPaise: number;
    currency: string;
    description: string;
    referenceId: string;
    expireBy: Date;
    notes: Record<string, string>;
  }): Promise<{ id: string; shortUrl: string }>;
  cancelPaymentLink(id: string): Promise<void>;
  /** Current state of a link, with its captured payment if any. */
  fetchPaymentLink(id: string): Promise<GatewayPaymentState>;
  /** Captured payment for an order, if any. */
  fetchOrderPayment(orderId: string): Promise<GatewayPaymentState>;
}

export type GatewayPaymentState =
  | { status: 'paid'; paymentId: string; method: string | null }
  | { status: 'failed'; reason: string | null }
  | { status: 'cancelled' | 'expired' | 'pending' };

export const RAZORPAY_GATEWAY = Symbol('RAZORPAY_GATEWAY');

export class RazorpayGatewayError extends Error {
  constructor(
    message: string,
    readonly statusCode?: number,
  ) {
    super(message);
  }
}
