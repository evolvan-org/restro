import { Prisma } from '@rms/db';

import { routeSplit, routeTransfer } from './route-split';

const D = (value: string) => new Prisma.Decimal(value);

describe('routeSplit', () => {
  it('transfers everything at a 0% platform fee', () => {
    const split = routeSplit({ accountId: 'acc_r1', feePercent: D('0') }, D('640.00'), D('50.00'));
    expect(split.transferAmount.toFixed(2)).toBe('690.00');
    expect(split.platformFee.toFixed(2)).toBe('0.00');
  });

  it('charges the fee on the bill only and keeps the whole tip for the restaurant', () => {
    const split = routeSplit(
      { accountId: 'acc_r1', feePercent: D('2.5') },
      D('100.00'),
      D('20.00'),
    );
    expect(split.platformFee.toFixed(2)).toBe('2.50');
    expect(split.transferAmount.toFixed(2)).toBe('117.50');
  });

  it('rounds the fee down to the paisa', () => {
    const split = routeSplit({ accountId: 'acc_r1', feePercent: D('1.99') }, D('99.99'), D('0'));
    // 1.99% of 99.99 = 1.989801
    expect(split.platformFee.toFixed(2)).toBe('1.98');
    expect(split.transferAmount.toFixed(2)).toBe('98.01');
  });

  it('builds the Razorpay transfer in paise with lookup notes', () => {
    const split = routeSplit({ accountId: 'acc_r1', feePercent: D('0') }, D('12.34'), D('0'));
    expect(
      routeTransfer(split, { transactionId: 'tx1', restaurantId: 'r1', billId: 'b1' }),
    ).toEqual({
      account: 'acc_r1',
      amountPaise: 1234,
      notes: { transaction_id: 'tx1', restaurant_id: 'r1', bill_id: 'b1' },
    });
  });
});
