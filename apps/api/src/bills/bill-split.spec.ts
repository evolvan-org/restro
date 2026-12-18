import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@rms/db';

import { allocate, planSplit, type SplitLine, type SplitRoot } from './bill-split';

const D = (value: string): Prisma.Decimal => new Prisma.Decimal(value);

/** Subtotal 1000.00, discount 100.00, GST 18% on 900.00 = 162.00, total 1062.00. */
const discountedRoot: SplitRoot = {
  subtotal: D('1000.00'),
  discountAmount: D('100.00'),
  gstTaxableAmount: D('900.00'),
  gstAmount: D('162.00'),
  vatTaxableAmount: D('0'),
  vatAmount: D('0'),
  serviceChargeAmount: D('0'),
  totalAmount: D('1062.00'),
};

/** Subtotal 250.00, GST 5% = 12.50, total 262.50, no discount. */
const itemRoot: SplitRoot = {
  subtotal: D('250.00'),
  discountAmount: D('0.00'),
  gstTaxableAmount: D('250.00'),
  gstAmount: D('12.50'),
  vatTaxableAmount: D('0'),
  vatAmount: D('0'),
  serviceChargeAmount: D('0'),
  totalAmount: D('262.50'),
};

const lines: SplitLine[] = [
  {
    id: 'line-a',
    unitPrice: D('100.00'),
    quantity: 2,
    voidedQuantity: 0,
    chargedVoidQuantity: 0,
    compedQuantity: 0,
  },
  {
    id: 'line-b',
    unitPrice: D('50.00'),
    quantity: 1,
    voidedQuantity: 0,
    chargedVoidQuantity: 0,
    compedQuantity: 0,
  },
];

const sumOf = (values: readonly Prisma.Decimal[]): Prisma.Decimal =>
  values.reduce((total, value) => total.plus(value), D('0'));

describe('allocate', () => {
  it('gives leftover paise to the largest fractions, earlier parts first on ties', () => {
    const parts = allocate(D('100.00'), [D('1'), D('1'), D('1')]);
    expect(parts.map((part) => part.toFixed(2))).toEqual(['33.34', '33.33', '33.33']);
    expect(sumOf(parts).toFixed(2)).toBe('100.00');
  });

  it('splits by weight and still adds up exactly', () => {
    const parts = allocate(D('10.00'), [D('300'), D('100')]);
    expect(parts.map((part) => part.toFixed(2))).toEqual(['7.50', '2.50']);
  });

  it('falls back to an equal split when every weight is zero', () => {
    const parts = allocate(D('0.03'), [D('0'), D('0')]);
    expect(parts.map((part) => part.toFixed(2))).toEqual(['0.02', '0.01']);
  });
});

describe('planSplit EQUAL', () => {
  it('divides the total to the paisa with default guest labels', () => {
    const children = planSplit(
      {
        ...discountedRoot,
        totalAmount: D('100.00'),
        subtotal: D('100.00'),
        discountAmount: D('0'),
        gstAmount: D('0'),
      },
      { mode: 'EQUAL', guests: 3 },
      [],
    );
    expect(children.map((child) => child.label)).toEqual(['Guest 1', 'Guest 2', 'Guest 3']);
    expect(children.map((child) => child.totalAmount.toFixed(2))).toEqual([
      '33.34',
      '33.33',
      '33.33',
    ]);
  });

  it('keeps each child on the identity and the components on the root', () => {
    const children = planSplit(discountedRoot, { mode: 'EQUAL', guests: 3 }, []);
    expect(children.map((child) => child.totalAmount.toFixed(2))).toEqual([
      '354.00',
      '354.00',
      '354.00',
    ]);
    for (const child of children) {
      expect(child.subtotal.minus(child.discountAmount).plus(child.gstAmount).toFixed(2)).toBe(
        child.totalAmount.toFixed(2),
      );
    }
    expect(sumOf(children.map((child) => child.totalAmount)).toFixed(2)).toBe('1062.00');
    expect(sumOf(children.map((child) => child.discountAmount)).toFixed(2)).toBe('100.00');
    expect(sumOf(children.map((child) => child.gstAmount)).toFixed(2)).toBe('162.00');
    expect(sumOf(children.map((child) => child.subtotal)).toFixed(2)).toBe('1000.00');
  });

  it('shares VAT and the service charge in proportion, and still adds up to the root', () => {
    // Food 800 at 5% GST, liquor 200 at 20% VAT, 10% service charge: 1000 + 40 + 40 + 100.
    const root: SplitRoot = {
      subtotal: D('1000.00'),
      discountAmount: D('0'),
      gstTaxableAmount: D('800.00'),
      gstAmount: D('40.00'),
      vatTaxableAmount: D('200.00'),
      vatAmount: D('40.00'),
      serviceChargeAmount: D('100.00'),
      totalAmount: D('1180.00'),
    };
    const children = planSplit(root, { mode: 'EQUAL', guests: 3 }, []);
    for (const child of children) {
      expect(
        child.subtotal
          .minus(child.discountAmount)
          .plus(child.gstAmount)
          .plus(child.vatAmount)
          .plus(child.serviceChargeAmount)
          .toFixed(2),
      ).toBe(child.totalAmount.toFixed(2));
    }
    expect(sumOf(children.map((child) => child.vatAmount)).toFixed(2)).toBe('40.00');
    expect(sumOf(children.map((child) => child.vatTaxableAmount)).toFixed(2)).toBe('200.00');
    expect(sumOf(children.map((child) => child.gstTaxableAmount)).toFixed(2)).toBe('800.00');
    expect(sumOf(children.map((child) => child.serviceChargeAmount)).toFixed(2)).toBe('100.00');
    expect(sumOf(children.map((child) => child.subtotal)).toFixed(2)).toBe('1000.00');
  });

  it('refuses a label list that does not match the guest count', () => {
    expect(() =>
      planSplit(discountedRoot, { mode: 'EQUAL', guests: 3, labels: ['A', 'B'] }, []),
    ).toThrow(BadRequestException);
  });

  it('refuses to split a zero bill', () => {
    expect(() =>
      planSplit(
        {
          ...discountedRoot,
          subtotal: D('0'),
          discountAmount: D('0'),
          gstTaxableAmount: D('0'),
          gstAmount: D('0'),
          totalAmount: D('0'),
        },
        { mode: 'EQUAL', guests: 2 },
        [],
      ),
    ).toThrow(BadRequestException);
  });
});

describe('planSplit CUSTOM', () => {
  it('accepts shares that add up to the bill total', () => {
    const children = planSplit(
      discountedRoot,
      {
        mode: 'CUSTOM',
        shares: [
          { label: 'Asha', amount: '1000.00' },
          { label: 'Ravi', amount: '62.00' },
        ],
      },
      [],
    );
    expect(children.map((child) => child.totalAmount.toFixed(2))).toEqual(['1000.00', '62.00']);
    expect(sumOf(children.map((child) => child.subtotal)).toFixed(2)).toBe('1000.00');
  });

  it('rejects shares that do not add up to the bill total', () => {
    expect(() =>
      planSplit(
        discountedRoot,
        {
          mode: 'CUSTOM',
          shares: [
            { label: 'Asha', amount: '500.00' },
            { label: 'Ravi', amount: '500.00' },
          ],
        },
        [],
      ),
    ).toThrow(BadRequestException);
  });
});

describe('planSplit BY_ITEM', () => {
  it('prices each guest by their claimed items, with the last guest taking the remainder', () => {
    const children = planSplit(
      itemRoot,
      {
        mode: 'BY_ITEM',
        shares: [
          { label: 'Asha', items: [{ orderItemId: 'line-a', quantity: 2 }] },
          { label: 'Ravi', items: [{ orderItemId: 'line-b', quantity: 1 }] },
        ],
      },
      lines,
    );
    expect(children.map((child) => child.totalAmount.toFixed(2))).toEqual(['210.00', '52.50']);
    expect(children[0]?.claimedItems).toEqual([{ orderItemId: 'line-a', quantity: 2 }]);
    expect(sumOf(children.map((child) => child.totalAmount)).toFixed(2)).toBe('262.50');
  });

  it('rejects an item unit that no guest claims', () => {
    expect(() =>
      planSplit(
        itemRoot,
        {
          mode: 'BY_ITEM',
          shares: [
            { label: 'Asha', items: [{ orderItemId: 'line-a', quantity: 1 }] },
            { label: 'Ravi', items: [{ orderItemId: 'line-b', quantity: 1 }] },
          ],
        },
        lines,
      ),
    ).toThrow(/not assigned/);
  });

  it('rejects more units claimed than were ordered', () => {
    expect(() =>
      planSplit(
        itemRoot,
        {
          mode: 'BY_ITEM',
          shares: [
            { label: 'Asha', items: [{ orderItemId: 'line-a', quantity: 3 }] },
            { label: 'Ravi', items: [{ orderItemId: 'line-b', quantity: 1 }] },
          ],
        },
        lines,
      ),
    ).toThrow(/More units/);
  });

  it('counts comped units out of what can be claimed', () => {
    const comped: SplitLine[] = [{ ...lines[0]!, compedQuantity: 1 }, lines[1]!];
    expect(() =>
      planSplit(
        itemRoot,
        {
          mode: 'BY_ITEM',
          shares: [
            { label: 'Asha', items: [{ orderItemId: 'line-a', quantity: 2 }] },
            { label: 'Ravi', items: [{ orderItemId: 'line-b', quantity: 1 }] },
          ],
        },
        comped,
      ),
    ).toThrow(/More units/);
  });

  it('counts voided units out of what can be claimed', () => {
    const voided: SplitLine[] = [{ ...lines[0]!, voidedQuantity: 1 }, lines[1]!];
    const children = planSplit(
      itemRoot,
      {
        mode: 'BY_ITEM',
        shares: [
          { label: 'Asha', items: [{ orderItemId: 'line-a', quantity: 1 }] },
          { label: 'Ravi', items: [{ orderItemId: 'line-b', quantity: 1 }] },
        ],
      },
      voided,
    );
    expect(children).toHaveLength(2);
  });
});
