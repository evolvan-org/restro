import { ServiceUnavailableException } from '@nestjs/common';

import { RazorpayGatewayError } from '../payments/razorpay.gateway';

/** Restro's own payment account, used by restaurants to pay for their plan. */
export interface PlatformPaymentGateway {
  readonly provider: 'razorpay' | 'fake';
  readonly keyId: string;
  createOrder(input: {
    amountPaise: number;
    receipt: string;
    notes: Record<string, string>;
  }): Promise<{ id: string }>;
  verifyCheckout(input: { orderId: string; paymentId: string; signature: string }): boolean;
  fetchOrderPayment(
    orderId: string,
  ): Promise<
    | { status: 'paid'; paymentId: string }
    | { status: 'failed'; reason: string | null }
    | { status: 'cancelled' | 'expired' | 'pending' }
  >;
  /** Returns the existing one for the same email and phone. */
  createCustomer(input: {
    name: string;
    email: string;
    phone: string | null;
    notes: Record<string, string>;
  }): Promise<{ id: string }>;
  /** A fixed amount charged once a month. */
  createPlan(input: { name: string; amountPaise: number }): Promise<{ id: string }>;
  /** Without `startAt` the first month is charged as soon as the owner approves. */
  createSubscription(input: {
    planId: string;
    startAt: Date | null;
    notes: Record<string, string>;
  }): Promise<{ id: string }>;
  /** Immediately, not at the end of the cycle. Already cancelled counts as success. */
  cancelSubscription(id: string): Promise<void>;
  fetchSubscription(id: string): Promise<GatewaySubscription>;
  /** `signature` is Razorpay's HMAC of the exact raw body. */
  verifyWebhook(rawBody: Buffer, signature: string | undefined): boolean;
}

export interface GatewaySubscription {
  /** Razorpay's own status word, e.g. `active` or `halted`. */
  status: string;
  /** Oldest first. */
  paidInvoices: { paymentId: string; amountPaise: number; billingEnd: Date | null }[];
}

/** Resolves to a `PlatformPaymentGateway`, or null where payments aren't available. */
export const PLATFORM_PAYMENT_GATEWAY = Symbol('PLATFORM_PAYMENT_GATEWAY');

export function requireGateway(gateway: PlatformPaymentGateway | null): PlatformPaymentGateway {
  if (!gateway) {
    throw new ServiceUnavailableException(
      "Online plan payments aren't available yet. Contact Restro support to change your plan.",
    );
  }
  return gateway;
}

/** Tells the owner to retry when Razorpay is down, instead of reporting a server fault. */
export async function viaGateway<T>(call: Promise<T>): Promise<T> {
  try {
    return await call;
  } catch (error) {
    if (!(error instanceof RazorpayGatewayError)) throw error;
    throw new ServiceUnavailableException("Razorpay isn't responding. Try again in a moment.", {
      cause: error,
    });
  }
}
