import { Prisma } from '@rms/db';

import { billingSubtotal } from './billing-calc';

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
