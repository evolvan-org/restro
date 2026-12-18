import type { Prisma } from '@rms/db';

import { expiringBy, itemStatusWhere } from './inventory-filters';

const reorderLevel = {} as Prisma.FieldRef<'StockItem', 'Decimal'>;
const cutoff = new Date('2026-12-18T00:00:00.000Z');

describe('expiringBy', () => {
  it('adds the expiring window to the local day', () => {
    expect(expiringBy(new Date('2026-12-15T00:00:00.000Z')).toISOString()).toBe(
      '2026-12-18T00:00:00.000Z',
    );
  });

  it('crosses a month boundary', () => {
    expect(expiringBy(new Date('2026-12-30T00:00:00.000Z')).toISOString()).toBe(
      '2027-01-02T00:00:00.000Z',
    );
  });
});

describe('itemStatusWhere', () => {
  it('splits active and archived ingredients', () => {
    expect(itemStatusWhere('ACTIVE', cutoff, reorderLevel)).toEqual({ isActive: true });
    expect(itemStatusWhere('ARCHIVED', cutoff, reorderLevel)).toEqual({ isActive: false });
  });

  it('finds opened ingredients at or below their reorder level', () => {
    expect(itemStatusWhere('LOW_STOCK', cutoff, reorderLevel)).toEqual({
      isActive: true,
      openedAt: { not: null },
      currentStock: { lte: reorderLevel },
    });
  });

  it('finds ingredients with an on-hand batch expiring by the cutoff, expired ones included', () => {
    expect(itemStatusWhere('EXPIRING', cutoff, reorderLevel)).toEqual({
      isActive: true,
      batches: {
        some: { quantityRemaining: { gt: 0 }, expiryDate: { not: null, lte: cutoff } },
      },
    });
  });

  it('finds negative stock or a recount flag', () => {
    expect(itemStatusWhere('RECOUNT', cutoff, reorderLevel)).toEqual({
      isActive: true,
      OR: [{ currentStock: { lt: 0 } }, { recountFlaggedAt: { not: null } }],
    });
  });

  it('finds ingredients without a base unit', () => {
    expect(itemStatusWhere('NEEDS_SETUP', cutoff, reorderLevel)).toEqual({
      isActive: true,
      baseUnit: null,
    });
  });
});
