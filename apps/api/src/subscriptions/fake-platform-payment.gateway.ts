import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

import type { GatewaySubscription, PlatformPaymentGateway } from './platform-payment.gateway';

const FAKE_SECRET = 'fake_platform_key_secret';
type FakeSubscription = GatewaySubscription & { amountPaise: number; startAt: Date | null };

const id = (prefix: string): string => `${prefix}_fake${randomBytes(7).toString('hex')}`;

/**
 * Stands in for Razorpay in local dev and tests. Nothing leaves the process; signatures use a
 * fixed secret, so this must never be used in production (anyone could confirm a payment).
 */
export class FakePlatformPaymentGateway implements PlatformPaymentGateway {
  readonly provider = 'fake' as const;
  readonly keyId = 'rzp_test_fake';
  private readonly paid = new Map<string, string>();
  private readonly plans = new Map<string, number>();
  private readonly subscriptions = new Map<string, FakeSubscription>();

  createOrder(): Promise<{ id: string }> {
    return Promise.resolve({ id: id('order') });
  }

  verifyCheckout(input: { orderId: string; paymentId: string; signature: string }): boolean {
    const expected = Buffer.from(sign(input.orderId, input.paymentId));
    const actual = Buffer.from(input.signature);
    return expected.length === actual.length && timingSafeEqual(expected, actual);
  }

  fetchOrderPayment(
    orderId: string,
  ): Promise<{ status: 'paid'; paymentId: string } | { status: 'pending' }> {
    const paymentId = this.paid.get(orderId);
    return Promise.resolve(paymentId ? { status: 'paid', paymentId } : { status: 'pending' });
  }

  createCustomer(): Promise<{ id: string }> {
    return Promise.resolve({ id: id('cust') });
  }

  createPlan({ amountPaise }: { amountPaise: number }): Promise<{ id: string }> {
    const planId = id('plan');
    this.plans.set(planId, amountPaise);
    return Promise.resolve({ id: planId });
  }

  createSubscription(input: { planId: string; startAt: Date | null }): Promise<{ id: string }> {
    const subscriptionId = id('sub');
    this.subscriptions.set(subscriptionId, {
      status: 'created',
      paidInvoices: [],
      // Plans outlive a restart in the database but not here.
      amountPaise: this.plans.get(input.planId) ?? 0,
      startAt: input.startAt,
    });
    return Promise.resolve({ id: subscriptionId });
  }

  cancelSubscription(subscriptionId: string): Promise<void> {
    const subscription = this.subscriptions.get(subscriptionId);
    if (subscription) subscription.status = 'cancelled';
    return Promise.resolve();
  }

  /** After a restart nothing is known, which `created` says without changing anything. */
  fetchSubscription(subscriptionId: string): Promise<GatewaySubscription> {
    const { status, paidInvoices } = this.subscriptions.get(subscriptionId) ?? {
      status: 'created',
      paidInvoices: [],
    };
    return Promise.resolve({ status, paidInvoices: [...paidInvoices] });
  }

  /** The fake never sends webhooks. */
  verifyWebhook(): boolean {
    return false;
  }

  /** Pretends the owner approved it, or that Razorpay charged it or failed to. */
  simulateSubscription(
    subscriptionId: string,
    event: 'approved' | 'charged' | 'pending' | 'halted',
  ): void {
    const subscription = this.subscriptions.get(subscriptionId);
    if (!subscription) return;
    const waits = event === 'approved' && subscription.startAt !== null;
    if (event === 'pending' || event === 'halted') subscription.status = event;
    else subscription.status = waits ? 'authenticated' : 'active';
    if (event === 'charged' || (event === 'approved' && !waits)) {
      subscription.paidInvoices.push({
        paymentId: id('pay'),
        amountPaise: subscription.amountPaise,
        billingEnd: null,
      });
    }
  }

  /** Pretends the owner paid; returns what a real checkout hands to the browser. */
  simulatePayment(orderId: string): { paymentId: string; signature: string } {
    const paymentId = this.paid.get(orderId) ?? id('pay');
    this.paid.set(orderId, paymentId);
    return { paymentId, signature: sign(orderId, paymentId) };
  }
}

function sign(orderId: string, paymentId: string): string {
  return createHmac('sha256', FAKE_SECRET).update(`${orderId}|${paymentId}`).digest('hex');
}
