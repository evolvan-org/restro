import { Prisma } from '@rms/db';

import type { QrSessionView } from './qr-guest.repository';
import { computeSessionBill, guestRound } from './qr-views';

const d = (value: string): Prisma.Decimal => new Prisma.Decimal(value);
const rates = { gstRate: d('5'), vatRate: d('0'), serviceChargeRate: d('0') };

function session(
  bill: { status: 'OPEN' | 'PAID' | 'CANCELLED'; discountAmount: string } | null,
  paid: string[],
  status: 'OPEN' | 'CLOSED' = 'OPEN',
): QrSessionView {
  return {
    status,
    order: {
      id: 'o1',
      items: [
        {
          id: 'oi1',
          quantity: 1,
          compedQuantity: 0,
          taxClassSnapshot: 'GST',
          unitPrice: d('1000'),
          menuItem: { name: 'Thali', category: { taxClass: 'GST' } },
          qrRoundItems: [],
        },
      ],
      bills: bill
        ? [
            {
              status: bill.status,
              gstRate: d('5'),
              vatRate: d('0'),
              serviceChargeRate: d('0'),
              serviceChargeRemoved: false,
              discountAmount: d(bill.discountAmount),
            },
          ]
        : [],
    },
    shares: paid.map((amount, index) => ({
      id: `sh${index}`,
      status: 'PAID',
      amount: d(amount),
      paidAmount: d(amount),
    })),
  } as unknown as QrSessionView;
}

describe('computeSessionBill', () => {
  // ₹1000 less ₹100 discount = ₹900 + 5% GST ₹45 = ₹945.
  it('applies the bill discount while the bill is open', () => {
    const bill = computeSessionBill(session({ status: 'OPEN', discountAmount: '100' }, []), rates);
    expect(bill.totals.payable.toFixed(2)).toBe('945.00');
  });

  it('keeps the discount once the bill is paid, so nothing is shown as owing', () => {
    const bill = computeSessionBill(
      session({ status: 'PAID', discountAmount: '100' }, ['472.50', '472.50']),
      rates,
    );
    expect(bill.totals.payable.toFixed(2)).toBe('945.00');
    expect(bill.remaining.toFixed(2)).toBe('0.00');
    expect(bill.settled).toBe(true);
  });

  it('ignores a cancelled bill’s discount and rate', () => {
    const bill = computeSessionBill(
      session({ status: 'CANCELLED', discountAmount: '100' }, []),
      rates,
    );
    expect(bill.totals.payable.toFixed(2)).toBe('1050.00');
  });

  it('owes paise exactly: ₹262.50 less ₹131.25 paid leaves ₹131.25', () => {
    const view = session(null, ['131.25']);
    view.order!.items[0]!.unitPrice = d('250');
    const bill = computeSessionBill(view, rates);
    expect(bill.totals.payable.toFixed(2)).toBe('262.50');
    expect(bill.remaining.toFixed(2)).toBe('131.25');
    expect(bill.settled).toBe(false);
  });
});

describe('guestRound', () => {
  it('counts the dishes already at the table, without voided ones (REST-182)', () => {
    const kot = (
      items: { quantity: number; voidedQuantity: number; servedQuantity: number }[],
    ) => ({
      status: 'PREPARING',
      guestNotifiedAt: null,
      completedAt: null,
      updatedAt: new Date(),
      items,
    });
    const round = {
      id: 'r1',
      roundNumber: 1,
      status: 'APPROVED',
      submittedAt: new Date(),
      editLog: null,
      items: [],
      kots: [
        kot([
          { quantity: 6, voidedQuantity: 1, servedQuantity: 2 },
          { quantity: 2, voidedQuantity: 0, servedQuantity: 0 },
        ]),
        kot([{ quantity: 1, voidedQuantity: 0, servedQuantity: 1 }]),
      ],
    } as unknown as QrSessionView['rounds'][number];
    expect(guestRound(round, rates, new Map())).toMatchObject({
      status: 'preparing',
      servedCount: 3,
      dishCount: 8,
    });
  });
});
