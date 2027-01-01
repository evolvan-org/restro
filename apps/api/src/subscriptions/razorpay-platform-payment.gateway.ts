import { RazorpayGatewayError } from '../payments/razorpay.gateway';
import { RazorpayHttpGateway } from '../payments/razorpay-http.gateway';
import { verifyCheckoutSignature, verifyWebhookSignature } from '../payments/razorpay-signature';
import type { GatewaySubscription, PlatformPaymentGateway } from './platform-payment.gateway';

/** Ten years of months; the owner approves again after that. */
const TOTAL_CHARGES = 120;
/** Razorpay won't charge these again. */
const ENDED = ['cancelled', 'completed', 'expired'];

type Invoice = {
  status: string;
  payment_id: string | null;
  amount: number;
  paid_at: number | null;
  billing_end: number | null;
};

/** Restro's own Razorpay account. */
export class RazorpayPlatformPaymentGateway
  extends RazorpayHttpGateway
  implements PlatformPaymentGateway
{
  override createOrder(input: {
    amountPaise: number;
    receipt: string;
    notes: Record<string, string>;
  }): Promise<{ id: string }> {
    return super.createOrder({ ...input, currency: 'INR' });
  }

  verifyCheckout(input: { orderId: string; paymentId: string; signature: string }): boolean {
    return verifyCheckoutSignature(input, this.keySecret);
  }

  verifyWebhook(rawBody: Buffer, signature: string | undefined): boolean {
    return verifyWebhookSignature(rawBody, signature, this.webhookSecret);
  }

  async createCustomer(input: {
    name: string;
    email: string;
    phone: string | null;
    notes: Record<string, string>;
  }): Promise<{ id: string }> {
    const { id } = await this.request<{ id: string }>('POST', '/v1/customers', {
      name: input.name,
      email: input.email,
      ...(input.phone && { contact: input.phone }),
      fail_existing: '0',
      notes: input.notes,
    });
    return { id };
  }

  async createPlan(input: { name: string; amountPaise: number }): Promise<{ id: string }> {
    const { id } = await this.request<{ id: string }>('POST', '/v1/plans', {
      period: 'monthly',
      interval: 1,
      item: { name: input.name, amount: input.amountPaise, currency: 'INR' },
    });
    return { id };
  }

  async createSubscription(input: {
    planId: string;
    startAt: Date | null;
    notes: Record<string, string>;
  }): Promise<{ id: string }> {
    const { id } = await this.request<{ id: string }>('POST', '/v1/subscriptions', {
      plan_id: input.planId,
      total_count: TOTAL_CHARGES,
      customer_notify: true,
      ...(input.startAt && { start_at: Math.floor(input.startAt.getTime() / 1000) }),
      notes: input.notes,
    });
    return { id };
  }

  async cancelSubscription(id: string): Promise<void> {
    try {
      await this.request('POST', `${subscriptionPath(id)}/cancel`, { cancel_at_cycle_end: false });
    } catch (error) {
      // Razorpay answers 400 when it has already ended, however that happened.
      if (!(error instanceof RazorpayGatewayError) || error.statusCode !== 400) throw error;
      const { status } = await this.request<{ status: string }>('GET', subscriptionPath(id));
      if (!ENDED.includes(status)) throw error;
    }
  }

  async fetchSubscription(id: string): Promise<GatewaySubscription> {
    const [{ status }, { items }] = await Promise.all([
      this.request<{ status: string }>('GET', subscriptionPath(id)),
      this.request<{ items: Invoice[] }>(
        'GET',
        `/v1/invoices?count=100&subscription_id=${encodeURIComponent(id)}`,
      ),
    ]);
    const paidInvoices = items
      .flatMap((invoice) =>
        invoice.status === 'paid' && invoice.payment_id
          ? [{ ...invoice, paymentId: invoice.payment_id }]
          : [],
      )
      .sort((a, b) => (a.paid_at ?? 0) - (b.paid_at ?? 0))
      .map(({ paymentId, amount, billing_end: billingEnd }) => ({
        paymentId,
        amountPaise: amount,
        billingEnd: billingEnd ? new Date(billingEnd * 1000) : null,
      }));
    return { status, paidInvoices };
  }
}

function subscriptionPath(id: string): string {
  return `/v1/subscriptions/${encodeURIComponent(id)}`;
}
