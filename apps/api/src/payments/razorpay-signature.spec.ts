import {
  checkoutSignature,
  hmacSha256Hex,
  verifyCheckoutSignature,
  verifyWebhookSignature,
} from './razorpay-signature';

describe('Razorpay signatures', () => {
  const secret = 'key_secret';

  it('accepts the Checkout signature over "order_id|payment_id"', () => {
    const signature = hmacSha256Hex('order_1|pay_1', secret);
    expect(checkoutSignature('order_1', 'pay_1', secret)).toBe(signature);
    expect(
      verifyCheckoutSignature({ orderId: 'order_1', paymentId: 'pay_1', signature }, secret),
    ).toBe(true);
  });

  it.each([
    ['another payment', { orderId: 'order_1', paymentId: 'pay_2' }],
    ['another order', { orderId: 'order_2', paymentId: 'pay_1' }],
  ])('rejects a signature for %s', (_label, ids) => {
    const signature = checkoutSignature('order_1', 'pay_1', secret);
    expect(verifyCheckoutSignature({ ...ids, signature }, secret)).toBe(false);
  });

  it('rejects a signature made with another secret, truncated or not hex', () => {
    const forged = checkoutSignature('order_1', 'pay_1', 'other');
    const valid = checkoutSignature('order_1', 'pay_1', secret);
    for (const signature of [forged, valid.slice(0, 40), 'z'.repeat(64), '']) {
      expect(
        verifyCheckoutSignature({ orderId: 'order_1', paymentId: 'pay_1', signature }, secret),
      ).toBe(false);
    }
  });

  it('verifies webhooks over the exact raw body', () => {
    const body = Buffer.from('{"event":"payment.captured","payload":{}}');
    const signature = hmacSha256Hex(body, 'whsec');
    expect(verifyWebhookSignature(body, signature, 'whsec')).toBe(true);
    expect(verifyWebhookSignature(Buffer.from(`${body.toString()} `), signature, 'whsec')).toBe(
      false,
    );
    expect(verifyWebhookSignature(body, undefined, 'whsec')).toBe(false);
  });
});
