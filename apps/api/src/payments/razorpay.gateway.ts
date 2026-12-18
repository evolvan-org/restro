import type { RazorpayProvider, RazorpayRouteRequirement } from '@rms/api-contract';

/** A Route transfer to a restaurant's linked account, created with the order. */
export type GatewayTransfer = {
  account: string;
  amountPaise: number;
  notes: Record<string, string>;
};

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
    /** Route: split the captured payment to linked accounts. */
    transfers?: GatewayTransfer[];
  }): Promise<{ id: string }>;
  createPaymentLink(input: {
    amountPaise: number;
    currency: string;
    description: string;
    referenceId: string;
    expireBy: Date;
    notes: Record<string, string>;
    transfers?: GatewayTransfer[];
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

/** Route product configuration of a linked account. */
export type RouteProductConfig = {
  id: string;
  activationStatus: string;
  requirements: RazorpayRouteRequirement[];
};

export type RouteAccountInput = {
  email: string;
  phone: string;
  legalBusinessName: string;
  customerFacingBusinessName?: string;
  businessType: string;
  contactName: string;
  /** Not `reference_id`: Razorpay accepts that only with an extra feature enabled. */
  notes: Record<string, string>;
  pan?: string;
  gst?: string;
  address: {
    street1: string;
    street2?: string;
    city: string;
    state: string;
    postalCode: string;
  };
};

/**
 * Linked-account APIs on Restro's platform account (Route). Personal and bank details pass
 * straight through to Razorpay and are never stored or logged.
 */
export interface RazorpayRouteApi {
  fetchAccount(accountId: string): Promise<{ id: string; status: string }>;
  createAccount(input: RouteAccountInput): Promise<{ id: string }>;
  createStakeholder(
    accountId: string,
    input: { name: string; email: string; pan: string },
  ): Promise<{ id: string }>;
  requestRouteProduct(accountId: string): Promise<RouteProductConfig>;
  updateRouteSettlement(
    accountId: string,
    productId: string,
    bank: { accountNumber: string; ifsc: string; beneficiaryName: string },
  ): Promise<RouteProductConfig>;
  fetchRouteProduct(accountId: string, productId: string): Promise<RouteProductConfig>;
}

export class RazorpayGatewayError extends Error {
  constructor(
    message: string,
    readonly statusCode?: number,
  ) {
    super(message);
  }
}
