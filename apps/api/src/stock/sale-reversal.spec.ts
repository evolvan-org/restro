import { Prisma } from '@rms/db';

import type { InventoryWriteContext } from './inventory.repository';
import { moveSaleToWaste, returnSaleToStock, type SaleShare, saleShares } from './sale-reversal';

const D = (value: string | number): Prisma.Decimal => new Prisma.Decimal(value);

type Batch = { id: string; quantityRemaining: Prisma.Decimal };

/** In-memory stand-in for the inventory write context: one item, its batches, its movements. */
function fakeInventory(currentStock: string, batches: Batch[]) {
  const state = {
    currentStock: D(currentStock),
    batches,
    movements: [] as Record<string, unknown>[],
  };
  const inventory = {
    item: async (id: string) => ({ id, currentStock: state.currentStock }),
    batch: async (id: string) => state.batches.find((batch) => batch.id === id) ?? null,
    onHandBatches: async () => state.batches.filter((batch) => batch.quantityRemaining.gt(0)),
    updateBatch: async (id: string, remaining: Prisma.Decimal) => {
      const batch = state.batches.find((entry) => entry.id === id)!;
      batch.quantityRemaining = remaining;
    },
    addMovement: async (data: Record<string, unknown>) => {
      state.movements.push(data);
    },
    updateItem: async (_id: string, data: { currentStock: Prisma.Decimal }) => {
      state.currentStock = D(data.currentStock.toString());
    },
  } as unknown as InventoryWriteContext;
  return { state, inventory };
}

const share = (quantity: string, batchId: string | null, buffer = '0'): SaleShare => ({
  stockItemId: 'paneer',
  batchId,
  unitCost: D('0.35'),
  quantity: D(quantity),
  bufferQuantity: D(buffer),
});

describe('returnSaleToStock', () => {
  it('gives the stock back to its batch with a SALE_REVERSAL at the sale cost', async () => {
    const { state, inventory } = fakeInventory('600', [{ id: 'b1', quantityRemaining: D(600) }]);
    await returnSaleToStock(inventory, 'u1', [share('200', 'b1', '10')], 'ki1', 'Void put back');
    expect(state.currentStock.toString()).toBe('800');
    expect(state.batches[0]!.quantityRemaining.toString()).toBe('800');
    expect(state.movements).toEqual([
      expect.objectContaining({
        kind: 'SALE_REVERSAL',
        quantity: D('200'),
        batchId: 'b1',
        unitCost: D('0.35'),
        kotItemId: 'ki1',
        bufferQuantity: D('-10'),
      }),
    ]);
  });

  it('settles a negative balance before refilling any batch', async () => {
    const { state, inventory } = fakeInventory('-150', [{ id: 'b1', quantityRemaining: D(0) }]);
    await returnSaleToStock(inventory, 'u1', [share('200', 'b1')], 'ki1', 'Void put back');
    expect(state.currentStock.toString()).toBe('50');
    // Batches must add up to max(0, stock): only 50 is on hand again.
    expect(state.batches[0]!.quantityRemaining.toString()).toBe('50');
  });
});

describe('moveSaleToWaste', () => {
  it('moves the share from sales to waste without touching stock', async () => {
    const { state, inventory } = fakeInventory('600', [{ id: 'b1', quantityRemaining: D(600) }]);
    await moveSaleToWaste(
      inventory,
      'u1',
      [share('200', 'b1')],
      { kotItemId: 'ki1', wasteEntryId: 'w1' },
      { reversal: 'moved', waste: 'Waste' },
    );
    expect(state.currentStock.toString()).toBe('600');
    expect(state.batches[0]!.quantityRemaining.toString()).toBe('600');
    expect(state.movements).toEqual([
      expect.objectContaining({ kind: 'SALE_REVERSAL', quantity: D('200'), kotItemId: 'ki1' }),
      expect.objectContaining({ kind: 'WASTE', quantity: D('-200'), wasteEntryId: 'w1' }),
    ]);
  });
});

describe('saleShares', () => {
  it('takes the voided fraction of each SALE movement', async () => {
    const tx = {
      stockMovement: {
        findMany: jest.fn().mockResolvedValue([
          {
            stockItemId: 'paneer',
            batchId: 'b2',
            unitCost: D('0.35'),
            quantity: D('-400'),
            bufferQuantity: D('20'),
          },
          {
            stockItemId: 'paneer',
            batchId: null,
            unitCost: D('0.35'),
            quantity: D('-200'),
            bufferQuantity: null,
          },
        ]),
      },
    } as unknown as Prisma.TransactionClient;
    const shares = await saleShares(tx, 'r1', 'ki1', 1, 3);
    expect(
      shares.map((entry) => [
        entry.batchId,
        entry.quantity.toString(),
        entry.bufferQuantity.toString(),
      ]),
    ).toEqual([
      ['b2', '133.333', '6.667'],
      [null, '66.667', '0'],
    ]);
  });
});
