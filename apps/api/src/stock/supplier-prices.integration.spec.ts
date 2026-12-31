import { randomUUID } from 'node:crypto';

import type { ConfigService } from '@nestjs/config';
import {
  type CreateInventoryReceipt,
  createInventorySupplierSchema,
  type InventorySupplyUnit,
} from '@rms/api-contract';

import type { Actor } from '../common/auth/authenticated-request';
import { PrismaService } from '../common/database/prisma.service';
import { InventoryRepository } from './inventory.repository';
import { InventoryService } from './inventory.service';
import { SupplierPricesService } from './supplier-prices.service';

const databaseUrl = process.env.RESERVATION_TEST_DATABASE_URL;
const describeWithPostgres = databaseUrl ? describe : describe.skip;

describeWithPostgres('Supplier prices in PostgreSQL', () => {
  const prisma = new PrismaService({ datasourceUrl: databaseUrl });
  const repository = new InventoryRepository(prisma);
  const prices = new SupplierPricesService(repository);
  const inventory = new InventoryService(
    repository,
    { get: () => undefined } as unknown as ConfigService,
    prices,
  );
  const restaurantIds: string[] = [];
  let actor: Actor;
  let paneer: string;
  let supplierId: string;

  async function createActor(): Promise<Actor> {
    const { id: restaurantId } = await prisma.restaurant.create({ data: { name: 'REST-181' } });
    restaurantIds.push(restaurantId);
    const role = await prisma.role.create({ data: { restaurantId, name: 'Owner', isOwner: true } });
    const user = await prisma.user.create({
      data: { restaurantId, roleId: role.id, name: 'Priya', email: `${restaurantId}@example.test` },
    });
    return {
      restaurantId,
      userId: user.id,
      roleId: role.id,
      role: 'Owner',
      isOwner: true,
      permissions: [],
      emailVerifiedAt: null,
      features: [],
      subscription: null,
    };
  }

  async function createItem(name: string): Promise<string> {
    const item = await inventory.createItem(actor, {
      name,
      sku: '',
      baseUnit: 'G',
      reorderLevel: '0',
      storageArea: null,
    });
    await inventory.openStock(actor, item.id, { quantity: '0', unitCost: '0', reason: 'Start' });
    return item.id;
  }

  const supplierInput = (name: string, extra: object = {}) =>
    createInventorySupplierSchema.parse({
      name,
      contactName: '',
      email: '',
      phone: '',
      address: '',
      ...extra,
    });

  const receipt = (
    unitCost: string,
    unit: InventorySupplyUnit = 'KG',
    stockItemId = paneer,
  ): CreateInventoryReceipt => ({
    idempotencyKey: randomUUID(),
    supplierId,
    notes: '',
    lines: [{ stockItemId, quantity: '10', unitCost, unit, batchNumber: '' }],
  });
  const receive = (unitCost: string, unit?: InventorySupplyUnit) =>
    inventory.receive(actor, receipt(unitCost, unit));
  const setPaneer = (unitCost: string) =>
    prices.setPrices(actor, supplierId, {
      source: 'MANUAL',
      prices: [{ stockItemId: paneer, unitCost, unit: 'KG' }],
    });
  const list = async (status: 'OPEN' | 'ALL' = 'OPEN') =>
    (await prices.priceChanges(actor, { status, page: 1, pageSize: 20 })).data;
  const setPrice = async () =>
    (await prices.priceList(actor, supplierId)).find(({ stockItem }) => stockItem.id === paneer)
      ?.setPrice;

  beforeEach(async () => {
    actor = await createActor();
    paneer = await createItem('Paneer');
    supplierId = (
      await inventory.createSupplier(
        actor,
        supplierInput('Sharma Dairy', {
          creditDays: 15,
          minimumOrder: '2000',
          prices: [{ stockItemId: paneer, unitCost: '380', unit: 'KG' }],
        }),
      )
    ).id;
  });

  afterEach(async () => {
    for (const restaurantId of restaurantIds.splice(0)) {
      await prisma.$transaction([
        prisma.stockMovement.deleteMany({ where: { restaurantId } }),
        prisma.stockBatch.deleteMany({ where: { restaurantId } }),
        prisma.inventoryReceiptLine.deleteMany({ where: { receipt: { restaurantId } } }),
        prisma.inventoryReceipt.deleteMany({ where: { restaurantId } }),
        prisma.inventoryPurchaseOrderLine.deleteMany({
          where: { purchaseOrder: { restaurantId } },
        }),
        prisma.inventoryPurchaseOrder.deleteMany({ where: { restaurantId } }),
        prisma.inventorySupplierPrice.deleteMany({ where: { restaurantId } }),
        prisma.inventorySupplier.deleteMany({ where: { restaurantId } }),
        prisma.stockItem.deleteMany({ where: { restaurantId } }),
        prisma.user.deleteMany({ where: { restaurantId } }),
        prisma.restaurant.delete({ where: { id: restaurantId } }),
      ]);
    }
  });

  afterAll(() => prisma.$disconnect());

  it('saves supplier terms and lists its counts', async () => {
    await receive('410');
    const { data } = await inventory.suppliers(actor, {
      page: 1,
      pageSize: 20,
      status: 'ACTIVE',
    });
    expect(data).toEqual([
      expect.objectContaining({
        creditDays: 15,
        minimumOrder: '2000.00',
        priceCount: 1,
        openPriceChanges: 1,
      }),
    ]);
    expect((await inventory.itemSummary(actor, {})).openPriceChanges).toBe(1);
  });

  it('values stock at the price paid and leaves the set price alone', async () => {
    await receive('410');
    expect((await setPrice())?.unitCost).toBe('380');
    const batch = await prisma.stockBatch.findFirstOrThrow({ where: { stockItemId: paneer } });
    expect(batch.unitCost.toFixed()).toBe('0.41');
    expect(await list()).toEqual([
      expect.objectContaining({
        review: 'OPEN',
        setPrice: { unitCost: '380', unit: 'KG', packageSize: null },
        paid: { unitCost: '410', unit: 'KG', packageSize: null },
        difference: { change: '30.00', changePercent: 7.9 },
      }),
    ]);
  });

  it('does not list a delivery at the set price in another unit', async () => {
    await receive('0.38', 'G');
    expect(await list('ALL')).toEqual([]);
  });

  it('lists a purchase order delivery billed at a different price', async () => {
    const order = await inventory.createPurchase(actor, {
      supplierId,
      notes: '',
      lines: [{ stockItemId: paneer, quantity: '10', unitCost: '380', unit: 'KG' }],
    });
    await inventory.updatePurchase(actor, order.id, { status: 'SENT' });
    await inventory.receive(actor, {
      idempotencyKey: randomUUID(),
      supplierId,
      purchaseOrderId: order.id,
      notes: '',
      lines: [
        {
          stockItemId: paneer,
          purchaseOrderLineId: order.lines[0]!.id,
          quantity: '10',
          unitCost: '395',
          batchNumber: '',
        },
      ],
    });
    expect((await list())[0]?.difference?.change).toBe('15.00');
  });

  it('accepts the paid price in the unit of the set price, and closes matching deliveries', async () => {
    await receive('0.41', 'G');
    await receive('410');
    await receive('420');
    const rows = await list();
    const accepted = rows.find(({ paid }) => paid.unit === 'G')!;

    const reviewed = await prices.review(actor, accepted.receiptLineId, { action: 'ACCEPT' });
    expect(reviewed).toEqual(
      expect.objectContaining({
        review: 'ACCEPTED',
        reviewedBy: 'Priya',
        setPrice: expect.objectContaining({ unitCost: '380' }),
      }),
    );
    expect(await setPrice()).toEqual(
      expect.objectContaining({ unitCost: '410', unit: 'KG', setBy: 'Priya' }),
    );
    // The other ₹410 delivery is settled too; ₹420 still differs from the new price.
    expect(await list()).toEqual([
      expect.objectContaining({
        paid: expect.objectContaining({ unitCost: '420' }),
        difference: expect.objectContaining({ change: '10.00' }),
      }),
    ]);
  });

  it('keeps the set price for one delivery only', async () => {
    await receive('420');
    await prices.review(actor, (await list())[0]!.receiptLineId, { action: 'KEEP' });
    expect(await list()).toEqual([]);
    expect((await setPrice())?.unitCost).toBe('380');
    await receive('420');
    expect(await list()).toHaveLength(1);
    expect((await list('ALL')).map(({ review }) => review)).toEqual(['OPEN', 'KEPT']);
  });

  it('sets a first price from a delivery, typed or accepted, but has none to keep', async () => {
    const butter = await createItem('Butter');
    await inventory.receive(actor, receipt('0.52', 'G', butter));
    const [row] = await list();
    expect(row).toEqual(expect.objectContaining({ setPrice: null, difference: null }));
    await expect(
      prices.review(actor, row!.receiptLineId, { action: 'KEEP' }),
    ).rejects.toMatchObject({ status: 400 });

    await prices.review(actor, row!.receiptLineId, {
      action: 'SET',
      price: { unitCost: '500', unit: 'KG' },
    });
    expect(await list()).toEqual([]);
    const history = await prices.itemHistory(actor, butter);
    expect(history.suppliers[0]).toEqual(
      expect.objectContaining({
        setPrice: { unitCost: '500', unit: 'KG', packageSize: null },
        difference: { change: '20.00', changePercent: 4 },
      }),
    );

    const cream = await createItem('Cream');
    await inventory.receive(actor, receipt('0.24', 'G', cream));
    await prices.review(actor, (await list())[0]!.receiptLineId, { action: 'ACCEPT' });
    expect((await prices.itemHistory(actor, cream)).suppliers[0]?.setPrice).toEqual({
      unitCost: '240',
      unit: 'KG',
      packageSize: null,
    });
  });

  it('lets only one of two people review a delivery', async () => {
    await receive('410');
    const id = (await list())[0]!.receiptLineId;
    const results = await Promise.allSettled([
      prices.review(actor, id, { action: 'ACCEPT' }),
      prices.review(actor, id, { action: 'KEEP' }),
    ]);
    const failed = results.filter((result) => result.status === 'rejected');
    expect(failed).toHaveLength(1);
    expect(failed[0]?.reason).toMatchObject({
      status: 409,
      message: 'This price was already reviewed',
    });
  });

  it('adds nothing when a receipt is retried', async () => {
    const input = receipt('410');
    await inventory.receive(actor, input);
    await inventory.receive(actor, input);
    expect(await list('ALL')).toHaveLength(1);
  });

  it('saves neither the supplier nor its prices when one price is wrong', async () => {
    await expect(
      inventory.createSupplier(
        actor,
        supplierInput('Verma Foods', {
          prices: [{ stockItemId: paneer, unitCost: '58', unit: 'L' }],
        }),
      ),
    ).rejects.toMatchObject({ status: 400 });
    expect(
      await prisma.inventorySupplier.count({ where: { restaurantId: actor.restaurantId } }),
    ).toBe(1);
  });

  it('keeps old set prices in the history and skips unchanged ones', async () => {
    expect(await setPaneer('380.00')).toEqual({ saved: 0, unchanged: 1 });
    expect(await setPaneer('395')).toEqual({ saved: 1, unchanged: 0 });
    await receive('410');
    const { suppliers } = await prices.itemHistory(actor, paneer);
    expect(suppliers).toHaveLength(1);
    expect(suppliers[0]?.changes).toEqual([
      expect.objectContaining({
        price: expect.objectContaining({ unitCost: '395' }),
        previous: expect.objectContaining({ unitCost: '380' }),
        source: 'MANUAL',
        actorName: 'Priya',
      }),
      expect.objectContaining({
        price: expect.objectContaining({ unitCost: '380' }),
        previous: null,
      }),
    ]);
    expect(suppliers[0]?.deliveries).toEqual([
      expect.objectContaining({
        setPrice: expect.objectContaining({ unitCost: '395' }),
        difference: expect.objectContaining({ change: '15.00' }),
      }),
    ]);
  });

  it('allows only one current price per supplier and ingredient', async () => {
    await expect(
      prisma.inventorySupplierPrice.create({
        data: {
          restaurantId: actor.restaurantId,
          supplierId,
          stockItemId: paneer,
          unitCost: '390',
          unit: 'KG',
          source: 'MANUAL',
          actorId: actor.userId,
        },
      }),
    ).rejects.toMatchObject({ code: 'P2002' });
  });

  it("hides one restaurant's prices from another", async () => {
    await receive('410');
    const id = (await list())[0]!.receiptLineId;
    const other = await createActor();
    const missing = { status: 404 };
    await expect(prices.priceList(other, supplierId)).rejects.toMatchObject(missing);
    await expect(prices.itemHistory(other, paneer)).rejects.toMatchObject(missing);
    await expect(prices.review(other, id, { action: 'ACCEPT' })).rejects.toMatchObject(missing);
    await expect(
      prices.setPrices(other, supplierId, {
        source: 'MANUAL',
        prices: [{ stockItemId: paneer, unitCost: '1', unit: 'KG' }],
      }),
    ).rejects.toMatchObject(missing);
    await expect(
      inventory.createSupplier(
        other,
        supplierInput('Mine', { prices: [{ stockItemId: paneer, unitCost: '1', unit: 'KG' }] }),
      ),
    ).rejects.toMatchObject(missing);
    expect(
      (await prices.priceChanges(other, { status: 'ALL', page: 1, pageSize: 20 })).data,
    ).toEqual([]);
    expect((await setPrice())?.unitCost).toBe('380');
  });
});
