import type { RazorpayRouteRequirement } from '@rms/api-contract';

import type {
  GatewayPaymentState,
  GatewayTransfer,
  RazorpayGateway,
  RazorpayRouteApi,
  RouteAccountInput,
  RouteProductConfig,
} from './razorpay.gateway';
import { RazorpayGatewayError } from './razorpay.gateway';

const BASE_URL = 'https://api.razorpay.com';
const TIMEOUT_MS = 10_000;

type RazorpayPayment = {
  id: string;
  status: string;
  method?: string | null;
  error_description?: string | null;
};

type RazorpayProduct = {
  id: string;
  activation_status: string;
  requirements?: {
    field_reference?: string | null;
    reason_code?: string | null;
    description?: string | null;
    resolution_url?: string | null;
  }[];
};

function toProductConfig(product: RazorpayProduct): RouteProductConfig {
  return {
    id: product.id,
    activationStatus: product.activation_status,
    requirements: (product.requirements ?? []).map((item): RazorpayRouteRequirement => ({
      field: item.field_reference ?? null,
      reason: item.reason_code ?? null,
      description: item.description ?? null,
      resolutionUrl: item.resolution_url ?? null,
    })),
  };
}

function transfersBody(transfers: GatewayTransfer[], currency: string) {
  return transfers.map((transfer) => ({
    account: transfer.account,
    amount: transfer.amountPaise,
    currency,
    notes: transfer.notes,
    on_hold: false,
  }));
}

/**
 * Talks to the Razorpay REST API with Basic auth (no SDK). With Restro's platform keys it also
 * manages Route linked accounts.
 */
export class RazorpayHttpGateway implements RazorpayGateway, RazorpayRouteApi {
  readonly provider = 'razorpay' as const;

  constructor(
    readonly keyId: string,
    readonly keySecret: string,
    readonly webhookSecret: string,
  ) {}

  async checkCredentials(): Promise<void> {
    await this.request('GET', '/v1/orders?count=1');
  }

  async createOrder(input: {
    amountPaise: number;
    currency: string;
    receipt: string;
    notes: Record<string, string>;
    transfers?: GatewayTransfer[];
  }): Promise<{ id: string }> {
    const order = await this.request<{ id: string }>('POST', '/v1/orders', {
      amount: input.amountPaise,
      currency: input.currency,
      receipt: input.receipt.slice(0, 40),
      notes: input.notes,
      ...(input.transfers?.length && {
        transfers: transfersBody(input.transfers, input.currency),
      }),
    });
    return { id: order.id };
  }

  async createPaymentLink(input: {
    amountPaise: number;
    currency: string;
    description: string;
    referenceId: string;
    expireBy: Date;
    notes: Record<string, string>;
    transfers?: GatewayTransfer[];
  }): Promise<{ id: string; shortUrl: string }> {
    const link = await this.request<{ id: string; short_url: string }>(
      'POST',
      '/v1/payment_links',
      {
        amount: input.amountPaise,
        currency: input.currency,
        accept_partial: false,
        description: input.description.slice(0, 2048),
        reference_id: input.referenceId.slice(0, 40),
        expire_by: Math.floor(input.expireBy.getTime() / 1000),
        reminder_enable: false,
        notify: { sms: false, email: false },
        notes: input.notes,
        ...(input.transfers?.length && {
          options: { order: { transfers: transfersBody(input.transfers, input.currency) } },
        }),
      },
    );
    return { id: link.id, shortUrl: link.short_url };
  }

  async cancelPaymentLink(id: string): Promise<void> {
    const link = await this.request<{ status: string }>(
      'POST',
      `/v1/payment_links/${encodeURIComponent(id)}/cancel`,
    );
    if (link.status !== 'cancelled' && link.status !== 'expired') {
      throw new RazorpayGatewayError('Razorpay did not confirm that the payment link is closed');
    }
  }

  async fetchPaymentLink(id: string): Promise<GatewayPaymentState> {
    const link = await this.request<{
      status: string;
      payments?: { payment_id: string; status: string; method?: string }[] | null;
    }>('GET', `/v1/payment_links/${encodeURIComponent(id)}`);
    const captured = link.payments?.find((payment) => payment.status === 'captured');
    if (captured) {
      return { status: 'paid', paymentId: captured.payment_id, method: captured.method ?? null };
    }
    if (link.status === 'cancelled' || link.status === 'expired') return { status: link.status };
    return { status: 'pending' };
  }

  async fetchOrderPayment(orderId: string): Promise<GatewayPaymentState> {
    const result = await this.request<{ items: RazorpayPayment[] }>(
      'GET',
      `/v1/orders/${encodeURIComponent(orderId)}/payments`,
    );
    const captured = result.items.find((payment) => payment.status === 'captured');
    if (captured)
      return { status: 'paid', paymentId: captured.id, method: captured.method ?? null };
    const failed = result.items.find((payment) => payment.status === 'failed');
    if (failed && result.items.every((payment) => payment.status === 'failed')) {
      return { status: 'failed', reason: failed.error_description ?? null };
    }
    return { status: 'pending' };
  }

  // ----- Route linked accounts (platform keys only) -----

  fetchAccount(accountId: string): Promise<{ id: string; status: string }> {
    return this.request('GET', `/v2/accounts/${encodeURIComponent(accountId)}`);
  }

  async createAccount(input: RouteAccountInput): Promise<{ id: string }> {
    const account = await this.request<{ id: string }>('POST', '/v2/accounts', {
      email: input.email,
      phone: input.phone,
      type: 'route',
      notes: input.notes,
      legal_business_name: input.legalBusinessName,
      ...(input.customerFacingBusinessName && {
        customer_facing_business_name: input.customerFacingBusinessName,
      }),
      business_type: input.businessType,
      contact_name: input.contactName,
      profile: {
        category: 'food',
        subcategory: 'restaurant',
        addresses: {
          registered: {
            street1: input.address.street1,
            ...(input.address.street2 && { street2: input.address.street2 }),
            city: input.address.city,
            state: input.address.state,
            postal_code: input.address.postalCode,
            country: 'IN',
          },
        },
      },
      ...((input.pan || input.gst) && {
        legal_info: {
          ...(input.pan && { pan: input.pan }),
          ...(input.gst && { gst: input.gst }),
        },
      }),
    });
    return { id: account.id };
  }

  async createStakeholder(
    accountId: string,
    input: { name: string; email: string; pan: string },
  ): Promise<{ id: string }> {
    const stakeholder = await this.request<{ id: string }>(
      'POST',
      `/v2/accounts/${encodeURIComponent(accountId)}/stakeholders`,
      { name: input.name, email: input.email, kyc: { pan: input.pan } },
    );
    return { id: stakeholder.id };
  }

  async requestRouteProduct(accountId: string): Promise<RouteProductConfig> {
    return toProductConfig(
      await this.request<RazorpayProduct>(
        'POST',
        `/v2/accounts/${encodeURIComponent(accountId)}/products`,
        { product_name: 'route', tnc_accepted: true },
      ),
    );
  }

  async updateRouteSettlement(
    accountId: string,
    productId: string,
    bank: { accountNumber: string; ifsc: string; beneficiaryName: string },
  ): Promise<RouteProductConfig> {
    return toProductConfig(
      await this.request<RazorpayProduct>(
        'PATCH',
        `/v2/accounts/${encodeURIComponent(accountId)}/products/${encodeURIComponent(productId)}`,
        {
          settlements: {
            account_number: bank.accountNumber,
            ifsc_code: bank.ifsc,
            beneficiary_name: bank.beneficiaryName,
          },
          tnc_accepted: true,
        },
      ),
    );
  }

  async fetchRouteProduct(accountId: string, productId: string): Promise<RouteProductConfig> {
    return toProductConfig(
      await this.request<RazorpayProduct>(
        'GET',
        `/v2/accounts/${encodeURIComponent(accountId)}/products/${encodeURIComponent(productId)}`,
      ),
    );
  }

  private async request<T = unknown>(
    method: 'GET' | 'POST' | 'PATCH',
    path: string,
    body?: unknown,
  ): Promise<T> {
    let response: Response;
    try {
      response = await fetch(`${BASE_URL}${path}`, {
        method,
        headers: {
          Authorization: `Basic ${Buffer.from(`${this.keyId}:${this.keySecret}`).toString('base64')}`,
          ...(body !== undefined && { 'Content-Type': 'application/json' }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        redirect: 'error',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (error) {
      throw new RazorpayGatewayError(
        `Razorpay is unreachable: ${error instanceof Error ? error.message : 'network error'}`,
      );
    }
    const text = await response.text();
    const json = text ? (JSON.parse(text) as unknown) : {};
    if (!response.ok) {
      const description =
        (json as { error?: { description?: string } }).error?.description ?? response.statusText;
      throw new RazorpayGatewayError(`Razorpay: ${description}`, response.status);
    }
    return json as T;
  }
}
