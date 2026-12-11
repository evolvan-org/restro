import { randomBytes } from 'node:crypto';

import type { GatewayPaymentState, RazorpayGateway } from './razorpay.gateway';

const id = (prefix: string): string => `${prefix}_fake${randomBytes(7).toString('hex')}`;

/**
 * Stands in for Razorpay in local dev, CI and tests: ids look real, nothing leaves the process,
 * and signatures use fixed secrets so the same verification code runs as in production.
 */
export class FakeRazorpayGateway implements RazorpayGateway {
  readonly provider = 'fake' as const;
  readonly keyId = 'rzp_test_fake';
  private readonly links = new Map<string, GatewayPaymentState>();

  constructor(
    readonly keySecret = 'fake_key_secret',
    readonly webhookSecret = 'fake_webhook_secret',
  ) {}

  createOrder(): Promise<{ id: string }> {
    return Promise.resolve({ id: id('order') });
  }

  createPaymentLink(): Promise<{ id: string; shortUrl: string }> {
    const linkId = id('plink');
    this.links.set(linkId, { status: 'pending' });
    return Promise.resolve({ id: linkId, shortUrl: `https://rzp.io/fake/${linkId.slice(-10)}` });
  }

  cancelPaymentLink(linkId: string): Promise<void> {
    this.links.set(linkId, { status: 'cancelled' });
    return Promise.resolve();
  }

  fetchPaymentLink(linkId: string): Promise<GatewayPaymentState> {
    return Promise.resolve(this.links.get(linkId) ?? { status: 'pending' });
  }

  fetchOrderPayment(): Promise<GatewayPaymentState> {
    return Promise.resolve({ status: 'pending' });
  }

  newPaymentId(): string {
    return id('pay');
  }
}
