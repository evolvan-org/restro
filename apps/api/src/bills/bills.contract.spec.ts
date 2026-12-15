import {
  paymentMethodSchema,
  recordFailedPaymentRequestSchema,
  recordPaymentRequestSchema,
  splitBillRequestSchema,
} from '@rms/api-contract';

const ITEM_ID = '8b6f2a3c-1111-4111-8111-000000000001';

describe('payment method contract (REST-139)', () => {
  it('accepts WALLET alongside the existing methods', () => {
    for (const method of ['CASH', 'CARD', 'UPI', 'WALLET'])
      expect(paymentMethodSchema.safeParse(method).success).toBe(true);
  });

  it('rejects methods that do not exist', () => {
    expect(paymentMethodSchema.safeParse('CHEQUE').success).toBe(false);
  });
});

describe('split request contract (REST-139)', () => {
  it('accepts equal splits between 2 and 20 guests', () => {
    expect(splitBillRequestSchema.safeParse({ mode: 'EQUAL', guests: 2 }).success).toBe(true);
    expect(splitBillRequestSchema.safeParse({ mode: 'EQUAL', guests: 20 }).success).toBe(true);
  });

  it('rejects equal splits of one guest or more than 20', () => {
    expect(splitBillRequestSchema.safeParse({ mode: 'EQUAL', guests: 1 }).success).toBe(false);
    expect(splitBillRequestSchema.safeParse({ mode: 'EQUAL', guests: 21 }).success).toBe(false);
  });

  it('rejects an unknown split mode', () => {
    expect(splitBillRequestSchema.safeParse({ mode: 'RANDOM', guests: 2 }).success).toBe(false);
  });

  it('rejects a custom split with fewer than two shares', () => {
    expect(
      splitBillRequestSchema.safeParse({
        mode: 'CUSTOM',
        shares: [{ label: 'Asha', amount: '118.00' }],
      }).success,
    ).toBe(false);
  });

  it('rejects a by-item claim with a zero quantity', () => {
    expect(
      splitBillRequestSchema.safeParse({
        mode: 'BY_ITEM',
        shares: [
          { label: 'Asha', items: [{ orderItemId: ITEM_ID, quantity: 0 }] },
          { label: 'Ravi', items: [{ orderItemId: ITEM_ID, quantity: 1 }] },
        ],
      }).success,
    ).toBe(false);
  });
});

describe('payment request contract (REST-139)', () => {
  it('accepts a payment without tenders', () => {
    expect(
      recordPaymentRequestSchema.safeParse({ paymentMethod: 'CASH', amount: '50.00' }).success,
    ).toBe(true);
  });

  it('accepts up to four tenders and rejects a fifth', () => {
    const tender = { method: 'CASH', amount: '10.00' };
    expect(
      recordPaymentRequestSchema.safeParse({
        paymentMethod: 'CASH',
        amount: '40.00',
        tenders: [tender, tender, tender, tender],
      }).success,
    ).toBe(true);
    expect(
      recordPaymentRequestSchema.safeParse({
        paymentMethod: 'CASH',
        amount: '50.00',
        tenders: [tender, tender, tender, tender, tender],
      }).success,
    ).toBe(false);
  });

  it('needs an idempotency key of 8 to 64 characters', () => {
    const base = { paymentMethod: 'CASH', amount: '50.00' };
    expect(recordPaymentRequestSchema.safeParse({ ...base, idempotencyKey: 'short' }).success).toBe(
      false,
    );
    expect(
      recordPaymentRequestSchema.safeParse({ ...base, idempotencyKey: 'abcd1234' }).success,
    ).toBe(true);
    expect(
      recordPaymentRequestSchema.safeParse({ ...base, idempotencyKey: 'k'.repeat(65) }).success,
    ).toBe(false);
  });
});

describe('failed payment request contract (REST-139)', () => {
  it('requires a reason for the failure', () => {
    expect(
      recordFailedPaymentRequestSchema.safeParse({
        paymentMethod: 'CARD',
        amount: '118.00',
        failureReason: '   ',
      }).success,
    ).toBe(false);
  });

  it('rejects an attempt for a zero amount', () => {
    expect(
      recordFailedPaymentRequestSchema.safeParse({
        paymentMethod: 'CARD',
        amount: '0.00',
        failureReason: 'Declined',
      }).success,
    ).toBe(false);
  });
});
