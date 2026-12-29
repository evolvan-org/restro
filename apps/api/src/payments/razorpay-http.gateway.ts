import type { GatewayPaymentState, RazorpayGateway } from './razorpay.gateway';
import { RazorpayGatewayError } from './razorpay.gateway';

const BASE_URL = 'https://api.razorpay.com';
const TIMEOUT_MS = 10_000;

type RazorpayPayment = {
  id: string;
  status: string;
  method?: string | null;
  error_description?: string | null;
};

/** Talks to the Razorpay REST API with Basic auth (no SDK). */
export class RazorpayHttpGateway implements RazorpayGateway {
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
  }): Promise<{ id: string }> {
    const order = await this.request<{ id: string }>('POST', '/v1/orders', {
      amount: input.amountPaise,
      currency: input.currency,
      receipt: input.receipt.slice(0, 40),
      notes: input.notes,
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

  protected async request<T = unknown>(
    method: 'GET' | 'POST',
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
