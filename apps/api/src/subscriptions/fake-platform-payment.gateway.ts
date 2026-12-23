import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

import type { PlatformPaymentGateway } from './platform-payment.gateway';

const FAKE_SECRET = 'fake_platform_key_secret';
const id = (prefix: string): string => `${prefix}_fake${randomBytes(7).toString('hex')}`;

/**
 * Stands in for Razorpay in local dev and tests. Nothing leaves the process; signatures use a
 * fixed secret, so this must never be used in production (anyone could confirm a payment).
 */
export class FakePlatformPaymentGateway implements PlatformPaymentGateway {
  readonly provider = 'fake' as const;
  readonly keyId = 'rzp_test_fake';
  private readonly paid = new Map<string, string>();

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
