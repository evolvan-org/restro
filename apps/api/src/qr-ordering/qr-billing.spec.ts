import { Prisma } from '@rms/db';

import { calculateBill } from '../bills/billing-calc';
import {
  claimedUnits,
  computeTotals,
  dominantMethod,
  itemShareAmount,
  lineSubtotal,
  splitEqually,
} from './qr-billing';

const d = (value: string | number): Prisma.Decimal => new Prisma.Decimal(value);
/** One GST line worth `subtotal`, as before tax classes existed. */
const gstLines = (subtotal: Prisma.Decimal) => [
  { unitPrice: subtotal, quantity: 1, taxClass: 'GST' as const },
];
const gstRates = (gstRate: Prisma.Decimal, vatRate = d(0), serviceChargeRate = d(0)) => ({
  gstRate,
  vatRate,
  serviceChargeRate,
});

describe('QR bill maths', () => {
  it('matches the designed bill: 5% GST as CGST/SGST halves, payable to the paisa', () => {
    const totals = computeTotals({ lines: gstLines(d('1870')), rates: gstRates(d('5')) });
    expect(totals.cgst.toFixed(2)).toBe('46.75');
    expect(totals.sgst.toFixed(2)).toBe('46.75');
    expect(totals.exactTotal.toFixed(2)).toBe('1963.50');
    expect(totals.roundOff.toFixed(2)).toBe('0.00');
    expect(totals.payable.toFixed(2)).toBe('1963.50');
  });

  it('keeps CGST + SGST equal to the GST and never rounds to the rupee', () => {
    const totals = computeTotals({ lines: gstLines(d('101')), rates: gstRates(d('5')) });
    // GST 5.05 → CGST 2.53 (half up) + SGST 2.52
    expect(totals.cgst.plus(totals.sgst).toFixed(2)).toBe('5.05');
    expect(totals.payable.toFixed(2)).toBe('106.05');
    expect(totals.roundOff.toFixed(2)).toBe('0.00');
  });

  it.each([
    ['250', '5', '0', '262.50'],
    ['101', '5', '0', '106.05'],
    ['333.33', '18', '0', '393.33'],
    ['1000', '5', '99.99', '945.01'],
    ['459', '12', '45.90', '462.67'],
  ])(
    'equals the staff bill total (calculateBill) to the paisa: ₹%s at %s%% less ₹%s',
    (subtotal, rate, discount, expected) => {
      const qr = computeTotals({
        lines: gstLines(d(subtotal)),
        rates: gstRates(d(rate)),
        discount: d(discount),
      });
      const staff = calculateBill({
        lines: [{ unitPrice: d(subtotal), quantity: 1, taxClassSnapshot: 'GST' }],
        rates: gstRates(d(rate)),
        discountAmount: d(discount),
      });
      expect(qr.payable.toFixed(2)).toBe(expected);
      expect(qr.payable.equals(staff.totalAmount)).toBe(true);
    },
  );

  it('applies GST after a discount, like the staff bill', () => {
    const totals = computeTotals({
      lines: gstLines(d('1000')),
      rates: gstRates(d('5')),
      discount: d('100'),
    });
    expect(totals.cgst.plus(totals.sgst).toFixed(2)).toBe('45.00');
    expect(totals.payable.toFixed(2)).toBe('945.00');
  });

  it('equals the staff bill for a mixed food and liquor bill with a service charge (REST-133)', () => {
    const rates = gstRates(d('5'), d('20'), d('10'));
    const qr = computeTotals({
      lines: [
        { unitPrice: d('1000'), quantity: 1, taxClass: 'GST' },
        { unitPrice: d('500'), quantity: 2, taxClass: 'LIQUOR_VAT' },
      ],
      rates,
      discount: d('150'),
    });
    const staff = calculateBill({
      lines: [
        { unitPrice: d('1000'), quantity: 1, taxClassSnapshot: 'GST' },
        { unitPrice: d('500'), quantity: 2, taxClassSnapshot: 'LIQUOR_VAT' },
      ],
      rates,
      discountAmount: d('150'),
    });
    // 2000 − 150 = 1850; GST 5% of 925 = 46.25; VAT 20% of 925 = 185; service 10% of 1850 = 185.
    expect(qr.vat.toFixed(2)).toBe('185.00');
    expect(qr.serviceCharge.toFixed(2)).toBe('185.00');
    expect(qr.payable.toFixed(2)).toBe('2266.25');
    expect(qr.payable.equals(staff.totalAmount)).toBe(true);
  });

  it('sums line subtotals from snapshot prices', () => {
    expect(
      lineSubtotal([
        { quantity: 2, unitPrice: d('110') },
        { quantity: 1, unitPrice: d('450') },
      ]).toFixed(2),
    ).toBe('670.00');
  });

  it('splits equally in paise that always add up to the total', () => {
    const fixed = (shares: Prisma.Decimal[]): string[] => shares.map((share) => share.toFixed(2));
    expect(fixed(splitEqually(d('1964'), 4))).toEqual(['491.00', '491.00', '491.00', '491.00']);
    expect(fixed(splitEqually(d('1000'), 3))).toEqual(['333.34', '333.33', '333.33']);
    expect(fixed(splitEqually(d('262.50'), 2))).toEqual(['131.25', '131.25']);
    expect(fixed(splitEqually(d('262.50'), 4))).toEqual(['65.63', '65.63', '65.62', '65.62']);
    for (const [total, people] of [
      ['262.50', 3],
      ['106.05', 7],
      ['0.05', 4],
      ['1963.50', 6],
    ] as const) {
      const sum = splitEqually(d(total), people).reduce((acc, share) => acc.plus(share), d(0));
      expect(sum.toFixed(2)).toBe(d(total).toFixed(2));
    }
    expect(() => splitEqually(d('10'), 0)).toThrow(RangeError);
  });

  it('scales a by-item share so it carries its part of GST, to the paisa', () => {
    const totals = computeTotals({ lines: gstLines(d('1000')), rates: gstRates(d('5')) });
    expect(itemShareAmount(d('500'), totals).toFixed(2)).toBe('525.00');
    expect(itemShareAmount(d('0'), totals).toString()).toBe('0');
    const paise = computeTotals({ lines: gstLines(d('250')), rates: gstRates(d('5')) });
    expect(itemShareAmount(d('125'), paise).toFixed(2)).toBe('131.25');
    expect(itemShareAmount(d('100'), paise).toFixed(2)).toBe('105.00');
  });

  it('counts units already claimed by other shares', () => {
    const claimed = claimedUnits([
      { claimedItems: [{ orderItemId: 'a', quantity: 2 }] },
      {
        claimedItems: [
          { orderItemId: 'a', quantity: 1 },
          { orderItemId: 'b', quantity: 1 },
        ],
      },
      { claimedItems: null },
    ]);
    expect(claimed.get('a')).toBe(3);
    expect(claimed.get('b')).toBe(1);
  });

  it('settles a mixed split with the method that covered the most money', () => {
    expect(
      dominantMethod([
        { method: 'UPI', amount: d('491') },
        { method: 'CASH', amount: d('600') },
        { method: 'UPI', amount: d('491') },
      ]),
    ).toBe('UPI');
    expect(dominantMethod([])).toBeNull();
  });
});
