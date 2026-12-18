import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@rms/db';
import { computeBillTotals } from '@rms/shared';

import {
  billingSubtotal,
  calculateBill,
  clampSavedDiscount,
  needsDiscountApproval,
} from './billing-calc';

describe('billingSubtotal', () => {
  it('charges only units that were not voided after sending', () => {
    const subtotal = billingSubtotal([
      { quantity: 3, voidedQuantity: 1, unitPrice: new Prisma.Decimal('260') },
      { quantity: 4, voidedQuantity: 0, unitPrice: new Prisma.Decimal('60') },
      { quantity: 2, unitPrice: new Prisma.Decimal('210') },
    ]);
    expect(subtotal.toFixed(2)).toBe('1180.00');
  });

  it('still charges voided units the guest pays for (REST-151)', () => {
    const subtotal = billingSubtotal([
      {
        quantity: 2,
        voidedQuantity: 2,
        chargedVoidQuantity: 1,
        unitPrice: new Prisma.Decimal('260'),
      },
    ]);
    expect(subtotal.toFixed(2)).toBe('260.00');
  });
});

describe('calculateBill (REST-133)', () => {
  const D = (v: string): Prisma.Decimal => new Prisma.Decimal(v);
  const gst = (price: string, quantity = 1, compedQuantity = 0) => ({
    unitPrice: D(price),
    quantity,
    compedQuantity,
    taxClassSnapshot: 'GST' as const,
  });
  const liquor = (price: string, quantity = 1) => ({
    unitPrice: D(price),
    quantity,
    taxClassSnapshot: 'LIQUOR_VAT' as const,
  });
  const rates = (gstRate: string, vatRate = '0', serviceChargeRate = '0') => ({
    gstRate: D(gstRate),
    vatRate: D(vatRate),
    serviceChargeRate: D(serviceChargeRate),
  });

  it('equals the old (subtotal − discount) × GST formula for a GST-only bill', () => {
    const amounts = calculateBill({
      lines: [gst('1180')],
      rates: rates('5'),
      discountAmount: D('100'),
    });
    expect(amounts.gstAmount.toFixed(2)).toBe('54.00');
    expect(amounts.gstTaxableAmount.toFixed(2)).toBe('1080.00');
    expect(amounts.totalAmount.toFixed(2)).toBe('1134.00');
  });

  it('taxes food with GST and liquor with VAT on the same bill', () => {
    const amounts = calculateBill({
      lines: [gst('1000'), liquor('1000')],
      rates: rates('5', '20'),
      discountAmount: D('0'),
    });
    expect(amounts.gstAmount.toFixed(2)).toBe('50.00');
    expect(amounts.vatAmount.toFixed(2)).toBe('200.00');
    expect(amounts.totalAmount.toFixed(2)).toBe('2250.00');
    const totals = computeBillTotals({
      lines: [
        { unitPrice: '1000.00', billedUnits: 1, compedUnits: 0, taxClass: 'GST' },
        { unitPrice: '1000.00', billedUnits: 1, compedUnits: 0, taxClass: 'LIQUOR_VAT' },
      ],
      discountAmount: '0.00',
      gstRate: '5.00',
      vatRate: '20.00',
      serviceChargeRate: '0.00',
    });
    expect([totals.cgstAmount, totals.sgstAmount]).toEqual(['25.00', '25.00']);
  });

  it('apportions the discount across the tax classes by subtotal share', () => {
    const amounts = calculateBill({
      lines: [gst('1000'), liquor('1000')],
      rates: rates('5', '20'),
      discountAmount: D('200'),
    });
    expect(amounts.gstTaxableAmount.toFixed(2)).toBe('900.00');
    expect(amounts.vatTaxableAmount.toFixed(2)).toBe('900.00');
    expect(amounts.gstAmount.toFixed(2)).toBe('45.00');
    expect(amounts.vatAmount.toFixed(2)).toBe('180.00');
  });

  it('adds an untaxed service charge on (subtotal − discount)', () => {
    const amounts = calculateBill({
      lines: [gst('1000')],
      rates: rates('5', '0', '10'),
      discountAmount: D('100'),
    });
    expect(amounts.serviceChargeAmount.toFixed(2)).toBe('90.00');
    expect(amounts.gstAmount.toFixed(2)).toBe('45.00');
    expect(amounts.totalAmount.toFixed(2)).toBe('1035.00');
  });

  it('leaves comped units out of the subtotal and counts them in compAmount', () => {
    const amounts = calculateBill({
      lines: [gst('250', 3, 1)],
      rates: rates('5'),
      discountAmount: D('0'),
    });
    expect(amounts.subtotal.toFixed(2)).toBe('500.00');
    expect(amounts.compAmount.toFixed(2)).toBe('250.00');
    expect(billingSubtotal([gst('250', 3, 1)]).toFixed(2)).toBe('500.00');
  });

  it('splits an odd-paisa GST into CGST and SGST that add up exactly', () => {
    const totals = computeBillTotals({
      lines: [{ unitPrice: '100.20', billedUnits: 1, compedUnits: 0, taxClass: 'GST' }],
      discountAmount: '0.00',
      gstRate: '5.00',
      vatRate: '0.00',
      serviceChargeRate: '0.00',
    });
    expect(totals.gstAmount).toBe('5.01');
    expect(totals.cgstAmount).toBe('2.51');
    expect(totals.sgstAmount).toBe('2.50');
  });

  it('400s when the discount exceeds the subtotal', () => {
    expect(() =>
      calculateBill({ lines: [gst('100')], rates: rates('5'), discountAmount: D('100.01') }),
    ).toThrow(BadRequestException);
  });
});

describe('needsDiscountApproval', () => {
  const D = (v: string): Prisma.Decimal => new Prisma.Decimal(v);

  it('does not need approval at exactly the staff cap', () => {
    expect(needsDiscountApproval(D('200.00'), D('1000.00'), D('20'))).toBe(false);
  });

  it('needs approval one paisa above the cap', () => {
    expect(needsDiscountApproval(D('200.01'), D('1000.00'), D('20'))).toBe(true);
  });

  it('always needs approval for 100%, even when the limit is 100', () => {
    expect(needsDiscountApproval(D('1000.00'), D('1000.00'), D('100'))).toBe(true);
  });

  it('never needs approval for no discount', () => {
    expect(needsDiscountApproval(D('0'), D('0'), D('0'))).toBe(false);
  });
});

describe('clampSavedDiscount', () => {
  const D = (v: string): Prisma.Decimal => new Prisma.Decimal(v);

  it('lowers an unapproved discount to the staff cap', () => {
    expect(clampSavedDiscount(D('500'), D('800'), D('20'), false).toFixed(2)).toBe('160.00');
  });

  it('only lowers an approved discount to the subtotal', () => {
    expect(clampSavedDiscount(D('500'), D('800'), D('20'), true).toFixed(2)).toBe('500.00');
    expect(clampSavedDiscount(D('500'), D('300'), D('20'), true).toFixed(2)).toBe('300.00');
  });
});
