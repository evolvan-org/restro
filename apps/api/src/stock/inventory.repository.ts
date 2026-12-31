import { Injectable } from '@nestjs/common';
import {
  type InventoryBatchQuery,
  type InventoryItemFilter,
  type InventoryItemQuery,
  type InventoryItemStatusFilter,
  inventoryItemStatusFilterSchema,
  type InventoryMovementQuery,
  type InventoryPurchaseQuery,
  type InventoryReceiptQuery,
  type InventorySupplierQuery,
  type PriceChangeQuery,
} from '@rms/api-contract';
import { Prisma, type Unit } from '@rms/db';

import {
  INVENTORY_WRITE_TIMEOUT_MS,
  lockRestaurantInventory,
} from '../common/database/inventory-lock';
import { PrismaService } from '../common/database/prisma.service';
import { itemStatusWhere } from './inventory-filters';

type Page = { page: number; pageSize: number };
const paging = ({ page, pageSize }: Page) => ({ skip: (page - 1) * pageSize, take: pageSize });

const stockIdentity = { id: true, name: true, baseUnit: true } as const;
const supplierIdentity = { id: true, name: true } as const;
const batchInclude = { stockItem: { select: stockIdentity } } as const;
const movementInclude = {
  stockItem: { select: stockIdentity },
  actor: { select: { name: true } },
  batch: { select: { batchNumber: true } },
} as const;
const purchaseInclude = {
  supplier: { select: supplierIdentity },
  lines: {
    include: { stockItem: { select: stockIdentity } },
    orderBy: [{ stockItem: { name: 'asc' } }, { id: 'asc' }],
  },
} satisfies Prisma.InventoryPurchaseOrderInclude;
const receiptInclude = {
  supplier: { select: supplierIdentity },
  purchaseOrder: { select: { id: true, number: true } },
  lines: {
    include: { stockItem: { select: stockIdentity } },
    orderBy: [{ stockItem: { name: 'asc' } }, { id: 'asc' }],
  },
} satisfies Prisma.InventoryReceiptInclude;

const priceTerms = {
  unitCost: true,
  unit: true,
  packageQuantity: true,
  packageUnit: true,
} as const;
const setPriceInclude = {
  stockItem: { select: stockIdentity },
  actor: { select: { name: true } },
} satisfies Prisma.InventorySupplierPriceInclude;
const pricedLineSelect = {
  id: true,
  stockItemId: true,
  ...priceTerms,
  setUnitCost: true,
  setUnit: true,
  setPackageQuantity: true,
  setPackageUnit: true,
  priceReview: true,
  priceReviewedAt: true,
  priceReviewedBy: { select: { name: true } },
  stockItem: { select: stockIdentity },
  receipt: {
    select: {
      number: true,
      createdAt: true,
      supplier: { select: supplierIdentity },
      actor: { select: { name: true } },
    },
  },
} satisfies Prisma.InventoryReceiptLineSelect;
const newestReceiptFirst = [
  { receipt: { createdAt: 'desc' } },
  { receipt: { number: 'desc' } },
  { id: 'desc' },
] satisfies Prisma.InventoryReceiptLineOrderByWithRelationInput[];

/** Deliveries waiting for a review; an archived ingredient's come back when it is restored. */
function openReviewWhere(
  restaurantId: string,
  supplierId?: string,
): Prisma.InventoryReceiptLineWhereInput {
  return {
    priceReview: 'OPEN',
    receipt: { restaurantId, supplierId },
    stockItem: { restaurantId, isActive: true },
  };
}

export type SetPriceRecord = Prisma.InventorySupplierPriceGetPayload<{
  include: typeof setPriceInclude;
}>;
export type PricedLineRecord = Prisma.InventoryReceiptLineGetPayload<{
  select: typeof pricedLineSelect;
}>;
export type InventoryBatchRecord = Prisma.StockBatchGetPayload<{ include: typeof batchInclude }>;
export type InventoryMovementRecord = Prisma.StockMovementGetPayload<{
  include: typeof movementInclude;
}>;
export type InventoryPurchaseRecord = Prisma.InventoryPurchaseOrderGetPayload<{
  include: typeof purchaseInclude;
}>;
export type InventoryReceiptRecord = Prisma.InventoryReceiptGetPayload<{
  include: typeof receiptInclude;
}>;

@Injectable()
export class InventoryRepository {
  constructor(private readonly prisma: PrismaService) {}

  withWrite<T>(
    restaurantId: string,
    fn: (context: InventoryWriteContext) => Promise<T>,
  ): Promise<T> {
    return this.prisma.$transaction(
      async (tx) => {
        await lockRestaurantInventory(tx, restaurantId);
        return fn(new InventoryWriteContext(tx, restaurantId));
      },
      { timeout: INVENTORY_WRITE_TIMEOUT_MS },
    );
  }

  timezone(restaurantId: string): Promise<{ timezone: string }> {
    return this.prisma.restaurant.findUniqueOrThrow({
      where: { id: restaurantId },
      select: { timezone: true },
    });
  }

  options(restaurantId: string) {
    return this.prisma.$transaction([
      this.prisma.stockItem.findMany({
        where: { restaurantId, isActive: true, baseUnit: { not: null } },
        select: { ...stockIdentity, openedAt: true },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
      }),
      this.prisma.inventorySupplier.findMany({
        where: { restaurantId, isActive: true },
        select: supplierIdentity,
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
      }),
    ]);
  }

  /** The latest delivery of each ingredient (or of the given ones) from this supplier. */
  latestSupplierPrices(restaurantId: string, supplierId: string, stockItemIds?: string[]) {
    return this.prisma.inventoryReceiptLine.findMany({
      where: {
        stockItemId: { in: stockItemIds },
        stockItem: { restaurantId },
        receipt: { restaurantId, supplierId },
      },
      orderBy: [
        { receipt: { createdAt: 'desc' } },
        { receipt: { number: 'desc' } },
        { id: 'desc' },
      ],
      distinct: ['stockItemId'],
      select: {
        stockItemId: true,
        unitCost: true,
        unit: true,
        packageUnit: true,
        packageQuantity: true,
        receipt: { select: { createdAt: true } },
        stockItem: { select: { ...stockIdentity, isActive: true } },
      },
    });
  }

  scopedSupplierId(restaurantId: string, id: string): Promise<{ id: string } | null> {
    return this.prisma.inventorySupplier.findUnique({
      where: { id, restaurantId },
      select: { id: true },
    });
  }

  /** Current set prices of active ingredients. */
  currentSetPrices(
    restaurantId: string,
    filter: { supplierIds: string[]; stockItemIds?: string[] },
  ): Promise<SetPriceRecord[]> {
    return this.prisma.inventorySupplierPrice.findMany({
      where: {
        restaurantId,
        supplierId: { in: filter.supplierIds },
        stockItemId: filter.stockItemIds && { in: filter.stockItemIds },
        supersededAt: null,
        stockItem: { isActive: true },
      },
      include: setPriceInclude,
    });
  }

  /** Set price and open review counts per supplier, for the supplier list. */
  async supplierPriceCounts(
    restaurantId: string,
    supplierIds: string[],
  ): Promise<Map<string, { priceCount: number; openPriceChanges: number }>> {
    const [prices, open] = await Promise.all([
      this.prisma.inventorySupplierPrice.groupBy({
        by: ['supplierId'],
        where: {
          restaurantId,
          supplierId: { in: supplierIds },
          supersededAt: null,
          stockItem: { isActive: true },
        },
        _count: { _all: true },
      }),
      this.prisma.$transaction(
        supplierIds.map((id) =>
          this.prisma.inventoryReceiptLine.count({ where: openReviewWhere(restaurantId, id) }),
        ),
      ),
    ]);
    const priceCounts = new Map(prices.map((row) => [row.supplierId, row._count._all]));
    return new Map(
      supplierIds.map((id, index) => [
        id,
        { priceCount: priceCounts.get(id) ?? 0, openPriceChanges: open[index] ?? 0 },
      ]),
    );
  }

  priceChanges(restaurantId: string, query: PriceChangeQuery) {
    const where: Prisma.InventoryReceiptLineWhereInput =
      query.status === 'OPEN'
        ? openReviewWhere(restaurantId)
        : { priceReview: { not: null }, receipt: { restaurantId }, stockItem: { restaurantId } };
    return this.prisma.$transaction(
      [
        this.prisma.inventoryReceiptLine.findMany({
          where,
          ...paging(query),
          select: pricedLineSelect,
          orderBy: newestReceiptFirst,
        }),
        this.prisma.inventoryReceiptLine.count({ where }),
      ],
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }

  /** Suppliers that have delivered this ingredient or have a set price for it. */
  suppliersOfItem(restaurantId: string, stockItemId: string) {
    return this.prisma.inventorySupplier.findMany({
      where: {
        restaurantId,
        OR: [
          { prices: { some: { stockItemId } } },
          { receipts: { some: { lines: { some: { stockItemId } } } } },
        ],
      },
      select: supplierIdentity,
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    });
  }

  itemDeliveries(
    restaurantId: string,
    supplierId: string,
    stockItemId: string,
    since: Date,
    take: number,
  ): Promise<PricedLineRecord[]> {
    return this.prisma.inventoryReceiptLine.findMany({
      where: {
        stockItemId,
        stockItem: { restaurantId },
        receipt: { restaurantId, supplierId, createdAt: { gte: since } },
      },
      select: pricedLineSelect,
      orderBy: newestReceiptFirst,
      take,
    });
  }

  /** Set prices of one ingredient from one supplier, newest first, whatever their age. */
  itemSetPrices(
    restaurantId: string,
    supplierId: string,
    stockItemId: string,
    take: number,
  ): Promise<SetPriceRecord[]> {
    return this.prisma.inventorySupplierPrice.findMany({
      where: { restaurantId, supplierId, stockItemId },
      include: setPriceInclude,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take,
    });
  }

  private itemFilters(
    restaurantId: string,
    { q, status }: InventoryItemFilter,
    expiringByDate: Date,
  ): Prisma.StockItemWhereInput {
    return {
      restaurantId,
      AND: [
        itemStatusWhere(status, expiringByDate, this.prisma.stockItem.fields.reorderLevel),
        ...(q
          ? [
              {
                OR: [
                  { name: { contains: q, mode: 'insensitive' as const } },
                  { sku: { contains: q, mode: 'insensitive' as const } },
                ],
              },
            ]
          : []),
      ],
    };
  }

  exportItems(restaurantId: string, filters: InventoryItemFilter, expiringByDate: Date) {
    return this.prisma.stockItem.findMany({
      where: this.itemFilters(restaurantId, filters, expiringByDate),
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    });
  }

  items(restaurantId: string, query: InventoryItemQuery, expiringByDate: Date) {
    const where = this.itemFilters(restaurantId, query, expiringByDate);
    return this.prisma.$transaction(
      [
        this.prisma.stockItem.findMany({
          where,
          ...paging(query),
          orderBy: [{ name: 'asc' }, { id: 'asc' }],
        }),
        this.prisma.stockItem.count({ where }),
      ],
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }

  /** Ingredient count per status chip (after the search), open orders and open price reviews. */
  async itemSummary(
    restaurantId: string,
    q: string | undefined,
    expiringByDate: Date,
  ): Promise<{
    counts: Record<InventoryItemStatusFilter, number>;
    openPurchaseOrders: number;
    openPriceChanges: number;
  }> {
    const statuses = inventoryItemStatusFilterSchema.options;
    const results = await this.prisma.$transaction(
      [
        ...statuses.map((status) =>
          this.prisma.stockItem.count({
            where: this.itemFilters(restaurantId, { q, status }, expiringByDate),
          }),
        ),
        this.prisma.inventoryPurchaseOrder.count({
          where: { restaurantId, status: { in: ['DRAFT', 'SENT', 'PARTIALLY_RECEIVED'] } },
        }),
        this.prisma.inventoryReceiptLine.count({ where: openReviewWhere(restaurantId) }),
      ],
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
    const counts = Object.fromEntries(
      statuses.map((status, index) => [status, results[index] ?? 0]),
    ) as Record<InventoryItemStatusFilter, number>;
    return {
      counts,
      openPurchaseOrders: results[statuses.length] ?? 0,
      openPriceChanges: results[statuses.length + 1] ?? 0,
    };
  }

  /** Which of these ingredients are expiring, and the supplier of each one's latest receipt. */
  async itemListExtras(
    restaurantId: string,
    ids: string[],
    expiringByDate: Date,
  ): Promise<{ expiring: Set<string>; suppliers: Map<string, { id: string; name: string }> }> {
    if (ids.length === 0) return { expiring: new Set(), suppliers: new Map() };
    const [batches, lines] = await Promise.all([
      this.prisma.stockBatch.findMany({
        where: {
          restaurantId,
          stockItemId: { in: ids },
          quantityRemaining: { gt: 0 },
          expiryDate: { not: null, lte: expiringByDate },
        },
        select: { stockItemId: true },
        distinct: ['stockItemId'],
      }),
      this.prisma.inventoryReceiptLine.findMany({
        where: { stockItemId: { in: ids }, receipt: { restaurantId } },
        orderBy: [
          { receipt: { createdAt: 'desc' } },
          { receipt: { number: 'desc' } },
          { id: 'desc' },
        ],
        distinct: ['stockItemId'],
        select: {
          stockItemId: true,
          receipt: { select: { supplier: { select: supplierIdentity } } },
        },
      }),
    ]);
    return {
      expiring: new Set(batches.map(({ stockItemId }) => stockItemId)),
      suppliers: new Map(lines.map((line) => [line.stockItemId, line.receipt.supplier])),
    };
  }

  batches(restaurantId: string, query: InventoryBatchQuery, expiryCutoff: Date) {
    const where: Prisma.StockBatchWhereInput = {
      restaurantId,
      ...(query.status !== 'ALL' && { quantityRemaining: { gt: 0 } }),
      ...(query.status === 'EXPIRED' && { expiryDate: { lt: expiryCutoff } }),
      ...(query.stockItemId && { stockItemId: query.stockItemId }),
    };
    // One ingredient's batches are listed in use-first order: earliest expiry, then oldest.
    const orderBy: Prisma.StockBatchOrderByWithRelationInput[] = query.stockItemId
      ? [{ expiryDate: { sort: 'asc', nulls: 'last' } }, { receivedAt: 'asc' }, { id: 'asc' }]
      : [{ receivedAt: 'desc' }, { id: 'desc' }];
    return this.prisma.$transaction(
      [
        this.prisma.stockBatch.findMany({
          where,
          ...paging(query),
          include: batchInclude,
          orderBy,
        }),
        this.prisma.stockBatch.count({ where }),
      ],
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }

  scopedItemId(restaurantId: string, id: string): Promise<{ id: string } | null> {
    return this.prisma.stockItem.findUnique({ where: { id, restaurantId }, select: { id: true } });
  }

  movements(restaurantId: string, query: InventoryMovementQuery) {
    const where = { restaurantId, stockItemId: query.stockItemId, kind: query.kind };
    return this.prisma.$transaction(
      [
        this.prisma.stockMovement.findMany({
          where,
          ...paging(query),
          include: movementInclude,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        }),
        this.prisma.stockMovement.count({ where }),
      ],
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }

  suppliers(restaurantId: string, query: InventorySupplierQuery) {
    const where: Prisma.InventorySupplierWhereInput = {
      restaurantId,
      isActive: query.status === 'ACTIVE',
      ...(query.q && { name: { contains: query.q, mode: 'insensitive' } }),
    };
    return this.prisma.$transaction(
      [
        this.prisma.inventorySupplier.findMany({
          where,
          ...paging(query),
          orderBy: [{ name: 'asc' }, { id: 'asc' }],
        }),
        this.prisma.inventorySupplier.count({ where }),
      ],
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }

  purchases(restaurantId: string, query: InventoryPurchaseQuery) {
    const where = { restaurantId, status: query.status };
    return this.prisma.$transaction(
      [
        this.prisma.inventoryPurchaseOrder.findMany({
          where,
          ...paging(query),
          include: purchaseInclude,
          orderBy: { number: 'desc' },
        }),
        this.prisma.inventoryPurchaseOrder.count({ where }),
      ],
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }

  scopedPurchaseId(restaurantId: string, id: string): Promise<{ id: string } | null> {
    return this.prisma.inventoryPurchaseOrder.findUnique({
      where: { id, restaurantId },
      select: { id: true },
    });
  }

  receipts(restaurantId: string, query: InventoryReceiptQuery) {
    const where = { restaurantId, purchaseOrderId: query.purchaseOrderId };
    return this.prisma.$transaction(
      [
        this.prisma.inventoryReceipt.findMany({
          where,
          ...paging(query),
          include: receiptInclude,
          orderBy: { number: query.purchaseOrderId ? 'asc' : 'desc' },
        }),
        this.prisma.inventoryReceipt.count({ where }),
      ],
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }
}

/** Bound once to the tenant and transaction so service operations share the same lock and connection. */
export class InventoryWriteContext {
  constructor(
    private readonly tx: Prisma.TransactionClient,
    private readonly restaurantId: string,
  ) {}

  item(id: string) {
    return this.tx.stockItem.findUnique({ where: { id, restaurantId: this.restaurantId } });
  }

  items(ids: string[]) {
    return this.tx.stockItem.findMany({
      where: { id: { in: ids }, restaurantId: this.restaurantId },
    });
  }

  currentSupplierPrices(supplierId: string, stockItemIds: string[]) {
    return this.tx.inventorySupplierPrice.findMany({
      where: {
        restaurantId: this.restaurantId,
        supplierId,
        stockItemId: { in: stockItemIds },
        supersededAt: null,
      },
    });
  }

  supersedeSupplierPrice(id: string, at: Date) {
    return this.tx.inventorySupplierPrice.update({
      where: { id, restaurantId: this.restaurantId },
      data: { supersededAt: at },
    });
  }

  createSupplierPrice(
    data: Omit<Prisma.InventorySupplierPriceUncheckedCreateInput, 'restaurantId'>,
  ) {
    return this.tx.inventorySupplierPrice.create({
      data: { ...data, restaurantId: this.restaurantId },
    });
  }

  receiptLineForReview(id: string): Promise<PricedLineRecord | null> {
    return this.tx.inventoryReceiptLine.findFirst({
      where: { id, receipt: { restaurantId: this.restaurantId } },
      select: pricedLineSelect,
    });
  }

  openReviewLines(supplierId: string, stockItemIds: string[]): Promise<PricedLineRecord[]> {
    return this.tx.inventoryReceiptLine.findMany({
      where: {
        priceReview: 'OPEN',
        stockItemId: { in: stockItemIds },
        receipt: { restaurantId: this.restaurantId, supplierId },
      },
      select: pricedLineSelect,
    });
  }

  /** Closes the reviews that are still open; already closed ones keep who closed them. */
  closeReview(ids: string[], review: 'ACCEPTED' | 'KEPT', actorId: string, at: Date) {
    return this.tx.inventoryReceiptLine.updateMany({
      where: {
        id: { in: ids },
        priceReview: 'OPEN',
        receipt: { restaurantId: this.restaurantId },
      },
      data: { priceReview: review, priceReviewedById: actorId, priceReviewedAt: at },
    });
  }

  itemByName(name: string) {
    return this.tx.stockItem.findFirst({
      where: { restaurantId: this.restaurantId, name: { equals: name, mode: 'insensitive' } },
      select: { id: true },
    });
  }

  createItem(data: Omit<Prisma.StockItemUncheckedCreateInput, 'restaurantId'>) {
    return this.tx.stockItem.create({ data: { ...data, restaurantId: this.restaurantId } });
  }

  updateItem(id: string, data: Prisma.StockItemUpdateInput) {
    return this.tx.stockItem.update({ where: { id, restaurantId: this.restaurantId }, data });
  }

  /** Units every recipe using the ingredient measures it in: dishes, portions and add-ons. */
  async recipeUnits(stockItemId: string): Promise<{ unit: Unit }[]> {
    const [dishes, addOns] = await Promise.all([
      this.tx.recipeItem.findMany({
        where: { stockItemId, isActive: true, menuItem: { restaurantId: this.restaurantId } },
        select: { unit: true },
        distinct: ['unit'],
      }),
      this.tx.modifierRecipeItem.findMany({
        where: { stockItemId, restaurantId: this.restaurantId },
        select: { unit: true },
        distinct: ['unit'],
      }),
    ]);
    return [...dishes, ...addOns];
  }

  openPurchasesForItem(stockItemId: string) {
    return this.tx.inventoryPurchaseOrderLine.count({
      where: {
        stockItemId,
        purchaseOrder: {
          restaurantId: this.restaurantId,
          status: { in: ['DRAFT', 'SENT', 'PARTIALLY_RECEIVED'] },
        },
      },
    });
  }

  batch(id: string) {
    return this.tx.stockBatch.findUnique({ where: { id, restaurantId: this.restaurantId } });
  }

  onHandBatches(stockItemId: string) {
    return this.tx.stockBatch.findMany({
      where: { restaurantId: this.restaurantId, stockItemId, quantityRemaining: { gt: 0 } },
      orderBy: [{ receivedAt: 'asc' }, { id: 'asc' }],
    });
  }

  /** Unit cost of the newest batch, for pricing a shortfall when there is no average cost yet. */
  async latestBatchCost(stockItemId: string): Promise<Prisma.Decimal | null> {
    const latest = await this.tx.stockBatch.findFirst({
      where: { restaurantId: this.restaurantId, stockItemId },
      orderBy: [{ receivedAt: 'desc' }, { id: 'desc' }],
      select: { unitCost: true },
    });
    return latest?.unitCost ?? null;
  }

  createBatch(data: Omit<Prisma.StockBatchUncheckedCreateInput, 'restaurantId'>) {
    return this.tx.stockBatch.create({ data: { ...data, restaurantId: this.restaurantId } });
  }

  updateBatch(id: string, remaining: Prisma.Decimal) {
    return this.tx.stockBatch.update({
      where: { id, restaurantId: this.restaurantId },
      data: { quantityRemaining: remaining },
    });
  }

  addMovement(data: Omit<Prisma.StockMovementUncheckedCreateInput, 'restaurantId'>) {
    return this.tx.stockMovement.create({ data: { ...data, restaurantId: this.restaurantId } });
  }

  supplier(id: string) {
    return this.tx.inventorySupplier.findUnique({ where: { id, restaurantId: this.restaurantId } });
  }

  supplierByName(name: string) {
    return this.tx.inventorySupplier.findFirst({
      where: { restaurantId: this.restaurantId, name: { equals: name, mode: 'insensitive' } },
      select: { id: true },
    });
  }

  supplierByGstin(gstin: string) {
    return this.tx.inventorySupplier.findFirst({
      where: { restaurantId: this.restaurantId, gstin },
      select: { id: true, name: true, isActive: true },
    });
  }

  /** An earlier receipt of the same supplier invoice (duplicate warning). */
  receiptForSupplierInvoice(supplierId: string, supplierInvoiceNumber: string) {
    return this.tx.inventoryReceipt.findFirst({
      where: {
        restaurantId: this.restaurantId,
        supplierId,
        supplierInvoiceNumber: { equals: supplierInvoiceNumber, mode: 'insensitive' },
      },
      select: { id: true, number: true, createdAt: true },
      orderBy: { createdAt: 'desc' },
    });
  }

  /** Latest real purchase cost per base unit of each ingredient. */
  async lastPurchaseCosts(stockItemIds: readonly string[]): Promise<Map<string, Prisma.Decimal>> {
    const batches = await this.tx.stockBatch.findMany({
      where: { restaurantId: this.restaurantId, stockItemId: { in: [...stockItemIds] } },
      select: { stockItemId: true, unitCost: true },
      orderBy: { receivedAt: 'desc' },
    });
    const costs = new Map<string, Prisma.Decimal>();
    for (const batch of batches)
      if (!costs.has(batch.stockItemId)) costs.set(batch.stockItemId, batch.unitCost);
    return costs;
  }

  createSupplier(data: Omit<Prisma.InventorySupplierUncheckedCreateInput, 'restaurantId'>) {
    return this.tx.inventorySupplier.create({ data: { ...data, restaurantId: this.restaurantId } });
  }

  updateSupplier(id: string, data: Prisma.InventorySupplierUpdateInput) {
    return this.tx.inventorySupplier.update({
      where: { id, restaurantId: this.restaurantId },
      data,
    });
  }

  openPurchasesForSupplier(supplierId: string) {
    return this.tx.inventoryPurchaseOrder.count({
      where: {
        restaurantId: this.restaurantId,
        supplierId,
        status: { in: ['DRAFT', 'SENT', 'PARTIALLY_RECEIVED'] },
      },
    });
  }

  purchase(id: string): Promise<InventoryPurchaseRecord | null> {
    return this.tx.inventoryPurchaseOrder.findUnique({
      where: { id, restaurantId: this.restaurantId },
      include: purchaseInclude,
    });
  }

  latestPurchaseNumber(): Promise<{ number: number } | null> {
    return this.tx.inventoryPurchaseOrder.findFirst({
      where: { restaurantId: this.restaurantId },
      orderBy: { number: 'desc' },
      select: { number: true },
    });
  }

  createPurchase(data: Omit<Prisma.InventoryPurchaseOrderUncheckedCreateInput, 'restaurantId'>) {
    return this.tx.inventoryPurchaseOrder.create({
      data: { ...data, restaurantId: this.restaurantId },
      include: purchaseInclude,
    });
  }

  setPurchaseStatus(id: string, status: InventoryPurchaseRecord['status']) {
    return this.tx.inventoryPurchaseOrder.update({
      where: { id, restaurantId: this.restaurantId },
      data: { status },
      include: purchaseInclude,
    });
  }

  setReceivedQuantity(purchaseOrderId: string, id: string, quantityReceived: Prisma.Decimal) {
    return this.tx.inventoryPurchaseOrderLine.update({
      where: { id, purchaseOrderId, purchaseOrder: { restaurantId: this.restaurantId } },
      data: { quantityReceived },
    });
  }

  receiptForKey(idempotencyKey: string): Promise<InventoryReceiptRecord | null> {
    return this.tx.inventoryReceipt.findUnique({
      where: { restaurantId_idempotencyKey: { restaurantId: this.restaurantId, idempotencyKey } },
      include: receiptInclude,
    });
  }

  latestReceiptNumber(): Promise<{ number: number } | null> {
    return this.tx.inventoryReceipt.findFirst({
      where: { restaurantId: this.restaurantId },
      orderBy: { number: 'desc' },
      select: { number: true },
    });
  }

  createReceipt(data: Omit<Prisma.InventoryReceiptUncheckedCreateInput, 'restaurantId'>) {
    return this.tx.inventoryReceipt.create({
      data: { ...data, restaurantId: this.restaurantId },
      include: receiptInclude,
    });
  }
}
