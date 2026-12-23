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
  ): Promise<{ status: 'paid'; paymentId: string } | { status: 'pending' | 'failed' }>;
}

/** Resolves to a `PlatformPaymentGateway`, or null where payments aren't available. */
export const PLATFORM_PAYMENT_GATEWAY = Symbol('PLATFORM_PAYMENT_GATEWAY');
