import { Prisma, type StockBatch, type StockItem } from '@rms/db';

import type { InventoryWriteContext } from './inventory.repository';
import { addStock, removeStock } from './stock-ledger';

const d = (value: Prisma.Decimal.Value) => new Prisma.Decimal(value);

/** An in-memory stand-in for the write context: one ingredient and its batches. */
function fakeInventory(item: Partial<StockItem>, batches: Partial<StockBatch>[] = []) {
  let current = {
    id: 'tomato',
    name: 'Tomato',
    currentStock: d(0),
    averageUnitCost: null,
    recountFlaggedAt: null,
    ...item,
  } as StockItem;
  const lots = batches.map(
    (batch, index) =>
      ({
        id: `b${index}`,
        batchNumber: `B-${index}`,
        receivedAt: new Date(index),
        ...batch,
      }) as StockBatch,
  );
  const movements: Prisma.StockMovementUncheckedCreateInput[] = [];
  const context = {
    onHandBatches: jest.fn(async () => lots.filter((lot) => d(lot.quantityRemaining).gt(0))),
    updateBatch: jest.fn(async (id: string, remaining: Prisma.Decimal) => {
      const lot = lots.find((entry) => entry.id === id)!;
      lot.quantityRemaining = remaining;
      return lot;
    }),
    createBatch: jest.fn(async (data: Partial<StockBatch>) => {
      const lot = { id: `b${lots.length}`, receivedAt: new Date(), ...data } as StockBatch;
      lots.push(lot);
      return lot;
    }),
    addMovement: jest.fn(async (data: Prisma.StockMovementUncheckedCreateInput) => {
      movements.push(data);
      return data;
    }),
    latestBatchCost: jest.fn(async () => lots.at(-1)?.unitCost ?? null),
    updateItem: jest.fn(async (_id: string, data: Partial<StockItem>) => {
      current = { ...current, ...data } as StockItem;
      return current;
    }),
  };
  return {
    inventory: context as unknown as InventoryWriteContext,
    lots,
    movements,
    item: () => current,
  };
}

describe('stock ledger · removeStock', () => {
  it('takes the oldest batch first and returns the cost', async () => {
    const fake = fakeInventory({ currentStock: d(3000) }, [
      { quantityRemaining: d(1000), unitCost: d('0.18') },
      { quantityRemaining: d(2000), unitCost: d('0.20') },
    ]);
    const result = await removeStock(fake.inventory, 'u1', fake.item(), {
      quantity: d(1500),
      reason: 'Waste',
      kind: 'WASTE',
    });
    expect(result.cost.toFixed(2)).toBe('280.00'); // 1000 × 0.18 + 500 × 0.20
    expect(result.batchNumbers).toEqual(['B-0', 'B-1']);
    expect(fake.item().currentStock.toFixed()).toBe('1500');
  });

  it('refuses short stock unless negative balances are allowed', async () => {
    const fake = fakeInventory({ currentStock: d(500) }, [
      { quantityRemaining: d(500), unitCost: d('0.2') },
    ]);
    await expect(
      removeStock(fake.inventory, 'u1', fake.item(), {
        quantity: d(800),
        reason: 'x',
        kind: 'WASTE',
      }),
    ).rejects.toThrow('Quantity exceeds the stock available');
  });

  it('lets a sale go negative and prices the shortfall at the average cost', async () => {
    const fake = fakeInventory({ currentStock: d(500), averageUnitCost: d('0.2') }, [
      { quantityRemaining: d(500), unitCost: d('0.2') },
    ]);
    const result = await removeStock(fake.inventory, 'u1', fake.item(), {
      quantity: d(800),
      reason: 'Sale · KOT 1',
      kind: 'SALE',
      allowNegative: true,
      kotItemId: 'line-1',
      bufferQuantity: d(64),
    });
    expect(fake.item().currentStock.toFixed()).toBe('-300');
    expect(result.cost.toFixed(2)).toBe('160.00');
    expect(fake.movements).toHaveLength(2);
    expect(fake.movements[1]).toMatchObject({ kotItemId: 'line-1' });
    expect(fake.movements[1]!.batchId).toBeUndefined();
    // The buffer allowance is stored once, on the first movement.
    expect(fake.movements[0]!.bufferQuantity).toEqual(d(64));
    expect(fake.movements[1]!.bufferQuantity).toBeUndefined();
  });
});

describe('stock ledger · addStock', () => {
  it('settles a negative balance before the new batch counts as on hand', async () => {
    const fake = fakeInventory({ currentStock: d(-300), averageUnitCost: d('0.2') });
    await addStock(fake.inventory, 'u1', fake.item(), {
      quantity: d(1000),
      unitCost: d('0.25'),
      kind: 'RECEIPT',
      reason: 'GRN-1',
      batchNumber: 'GRN-1-1',
    });
    expect(fake.item().currentStock.toFixed()).toBe('700');
    expect(fake.lots.at(-1)!.quantityRemaining.toFixed()).toBe('700');
    expect(fake.item().averageUnitCost!.toFixed()).toBe('0.25');
  });

  it('keeps the weighted average for a normal receipt', async () => {
    const fake = fakeInventory({ currentStock: d(1000), averageUnitCost: d('0.2') });
    await addStock(fake.inventory, 'u1', fake.item(), {
      quantity: d(1000),
      unitCost: d('0.3'),
      kind: 'RECEIPT',
      reason: 'GRN-2',
      batchNumber: 'GRN-2-1',
    });
    expect(fake.item().averageUnitCost!.toFixed()).toBe('0.25');
    expect(fake.lots.at(-1)!.quantityRemaining.toFixed()).toBe('1000');
  });
});
