import {
  appliedAmount,
  balanceAfter,
  billStatusLabel,
  customSplitRemaining,
  exceedsBalance,
  lineUnitsLeft,
  paymentDefaults,
  paymentFormSchema,
  paymentNeedsReference,
  toPaymentRequest,
} from './mappers';

const KEY = 'pay-key-00000001';

describe('payment form (REST-141)', () => {
  it('offers WALLET next to the other methods', () => {
    expect(
      paymentFormSchema.safeParse({ ...paymentDefaults('118.00'), paymentMethod: 'WALLET' })
        .success,
    ).toBe(true);
  });

  it('asks for a reference on WALLET, as on card and UPI', () => {
    expect(paymentNeedsReference('WALLET')).toBe(true);
    expect(paymentNeedsReference('CASH')).toBe(false);
  });

  it('starts with the balance due as the amount to pay now', () => {
    expect(paymentDefaults('118.00').payNow).toBe('118.00');
  });
});

describe('toPaymentRequest (REST-141)', () => {
  it('sends a part payment with its tip and the idempotency key', () => {
    const request = toPaymentRequest(
      { ...paymentDefaults('118.00'), payNow: '50.00', tip: '2' },
      KEY,
    );
    expect(request).toMatchObject({
      paymentMethod: 'CASH',
      amount: '52.00',
      tipAmount: '2.00',
      idempotencyKey: KEY,
    });
  });

  it('sends a full payment without a tip as the balance due', () => {
    const request = toPaymentRequest({ ...paymentDefaults('118.00') }, KEY);
    expect(request).toMatchObject({ amount: '118.00', idempotencyKey: KEY });
    expect(request.tipAmount).toBeUndefined();
  });

  it('keeps the reference for a WALLET payment', () => {
    const request = toPaymentRequest(
      { ...paymentDefaults('118.00'), paymentMethod: 'WALLET', referenceNumber: 'W-42' },
      KEY,
    );
    expect(request).toMatchObject({ paymentMethod: 'WALLET', referenceNumber: 'W-42' });
  });

  it('sends a mixed payment with a WALLET tender and its reference', () => {
    const request = toPaymentRequest(
      {
        ...paymentDefaults('118.00'),
        paymentMethod: 'MIXED',
        payNow: '100.00',
        cashAmount: '60.00',
        walletAmount: '40.00',
        walletReference: 'WAL-9',
      },
      KEY,
    );
    expect(request.amount).toBe('100.00');
    expect(request.tenders).toEqual([
      { method: 'CASH', amount: '60.00' },
      { method: 'WALLET', amount: '40.00', referenceNumber: 'WAL-9' },
    ]);
  });
});

describe('balance helpers (REST-141)', () => {
  it('leaves what is due after a part payment, never below zero', () => {
    expect(balanceAfter('118.00', '50.00')).toBe('68.00');
    expect(balanceAfter('118.00', '200.00')).toBe('0.00');
  });

  it('flags an amount to pay now that is more than the balance', () => {
    expect(exceedsBalance('118.01', '118.00')).toBe(true);
    expect(exceedsBalance('118.00', '118.00')).toBe(false);
  });

  it('takes the tip out of what was received', () => {
    expect(appliedAmount('52.00', '2.00')).toBe('50.00');
  });
});

describe('custom split helpers (REST-141)', () => {
  it('is fully assigned when the shares add up to the bill', () => {
    expect(customSplitRemaining('118.00', ['59.00', '59.00'])).toEqual({
      remaining: '0.00',
      over: false,
    });
  });

  it('shows what is still unassigned', () => {
    expect(customSplitRemaining('118.00', ['50.00'])).toEqual({ remaining: '68.00', over: false });
  });

  it('shows when the shares add up to more than the bill', () => {
    expect(customSplitRemaining('118.00', ['60.00', '59.00'])).toEqual({
      remaining: '1.00',
      over: true,
    });
  });

  it('counts the units of an item that are still unassigned', () => {
    expect(lineUnitsLeft(3, [1, 1])).toBe(1);
    expect(lineUnitsLeft(2, [1, 1])).toBe(0);
    expect(lineUnitsLeft(2, [2, 1])).toBe(-1);
  });
});

describe('bill status labels (REST-141)', () => {
  it('labels a split root', () => {
    expect(billStatusLabel('SPLIT')).toBe('Split');
  });
});
