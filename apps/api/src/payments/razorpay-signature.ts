import { createHmac, timingSafeEqual } from 'node:crypto';

/** Hex HMAC-SHA256, the scheme Razorpay uses for Checkout and webhook signatures. */
export function hmacSha256Hex(payload: string | Buffer, secret: string): string {
  return createHmac('sha256', secret).update(payload).digest('hex');
}

/** Constant-time comparison of a received hex signature against the expected one. */
export function signatureMatches(expectedHex: string, received: string | undefined): boolean {
  if (!received || !/^[a-f0-9]+$/i.test(received)) return false;
  const expected = Buffer.from(expectedHex, 'hex');
  const actual = Buffer.from(received.toLowerCase(), 'hex');
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

/** Checkout success: HMAC(order_id + "|" + payment_id) with the key secret. */
export function checkoutSignature(orderId: string, paymentId: string, keySecret: string): string {
  return hmacSha256Hex(`${orderId}|${paymentId}`, keySecret);
}

export function verifyCheckoutSignature(
  input: { orderId: string; paymentId: string; signature: string },
  keySecret: string,
): boolean {
  return signatureMatches(
    checkoutSignature(input.orderId, input.paymentId, keySecret),
    input.signature,
  );
}

/** Webhooks: HMAC of the exact raw request body with the webhook secret. */
export function verifyWebhookSignature(
  rawBody: Buffer,
  signature: string | undefined,
  webhookSecret: string,
): boolean {
  return signatureMatches(hmacSha256Hex(rawBody, webhookSecret), signature);
}
