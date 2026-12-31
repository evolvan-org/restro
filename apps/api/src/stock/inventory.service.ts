import { createHash, randomUUID } from 'node:crypto';

import {
  BadRequestException,
  ConflictException,
  HttpException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type {
  AdjustInventoryStock,
  CreateInventoryItem,
  CreateInventoryPurchase,
  CreateInventoryReceipt,
  CreateInventorySupplier,
  InventoryBatch,
  InventoryBatchQuery,
  InventoryCsvImportResult,
  InventoryCsvItem,
  InventoryItem,
  InventoryItemFilter,
  InventoryItemQuery,
  InventoryItemSummary,
  InventoryItemSummaryQuery,
  InventoryListItem,
  InventoryMovement,
  InventoryMovementQuery,
  InventoryOptions,
  InventoryPurchase,
  InventoryPurchaseQuery,
  InventoryReceipt,
  InventoryReceiptQuery,
  InventorySupplier,
  InventorySupplierListItem,
  InventorySupplierQuery,
  OpeningInventoryStock,
  ReceiptChecksRequest,
  ReceiptChecksResponse,
  SupplierPrice,
  SupplierPriceQuery,
  UpdateInventoryItem,
  UpdateInventoryPurchaseStatus,
  UpdateInventorySupplier,
} from '@rms/api-contract';
import {
  API_ERROR_CODES,
  inventorySupplyMeasures,
  priceJumpPercent,
  supplierPriceDifference,
} from '@rms/api-contract';
import { Prisma, type StockItem } from '@rms/db';
import { buildPageMeta, type Paginated } from '@rms/shared';

import type { Actor } from '../common/auth/authenticated-request';
import { lockRestaurantInventory } from '../common/database/inventory-lock';
import { mapDatabaseError } from '../common/filters/http-exception.filter';
import {
  type InventoryPurchaseRecord,
  InventoryRepository,
  InventoryWriteContext,
} from './inventory.repository';
import { inventoryCsvItems, inventoryCsvStockChange, inventoryCsvString } from './inventory-csv';
import { expiringBy } from './inventory-filters';
import {
  toInventoryBatch,
  toInventoryItem,
  toInventoryListItem,
  toInventoryMovement,
  toInventoryPurchase,
  toInventoryReceipt,
  toInventorySupplier,
  toSupplyPrice,
} from './inventory-mappers';
import {
  inventoryStockQuantity,
  inventoryStockUnitCost,
  inventorySupplyTerms,
  matchesInventorySupply,
  resolveInventorySupply,
} from './inventory-supply';
import { addStock, Decimal, removeStock } from './stock-ledger';
import { SupplierPricesService } from './supplier-prices.service';

type Page = { page: number; pageSize: number };

/** A bottle size only makes sense for liquids (stocked in ml or as units). */
function assertUnitVolume(
  baseUnit: StockItem['baseUnit'] | undefined,
  unitVolumeMl?: string | null,
) {
  if (unitVolumeMl && baseUnit === 'G') {
    throw new BadRequestException('Only liquids (ml or unit) can have a size per unit');
  }
}

function paginate<T, U>(
  [rows, total]: [T[], number],
  query: Page,
  map: (row: T) => U,
): Paginated<U> {
  return { data: rows.map(map), meta: buildPageMeta(query.page, query.pageSize, total) };
}

function localDay(timezone: string): Date {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((entry) => entry.type === type)?.value;
  return new Date(`${part('year')}-${part('month')}-${part('day')}T00:00:00.000Z`);
}

@Injectable()
export class InventoryService {
  constructor(
    private readonly repository: InventoryRepository,
    private readonly config: ConfigService,
    private readonly supplierPrices: SupplierPricesService,
  ) {}

  async options(actor: Actor): Promise<InventoryOptions> {
    const [stock, suppliers] = await this.repository.options(actor.restaurantId);
    return {
      items: stock.flatMap(({ openedAt, baseUnit, ...item }) =>
        baseUnit ? [{ ...item, baseUnit, opened: openedAt !== null }] : [],
      ),
      suppliers,
    };
  }

  /** Last expiry date that counts as "expiring" today, in the restaurant's timezone. */
  private async expiringBy(restaurantId: string): Promise<Date> {
    const { timezone } = await this.repository.timezone(restaurantId);
    return expiringBy(localDay(timezone));
  }

  async items(actor: Actor, query: InventoryItemQuery): Promise<Paginated<InventoryListItem>> {
    const cutoff = await this.expiringBy(actor.restaurantId);
    const [rows, total] = await this.repository.items(actor.restaurantId, query, cutoff);
    const { expiring, suppliers } = await this.repository.itemListExtras(
      actor.restaurantId,
      rows.map(({ id }) => id),
      cutoff,
    );
    return paginate([rows, total], query, (row) =>
      toInventoryListItem(row, {
        expiringSoon: expiring.has(row.id),
        lastSupplier: suppliers.get(row.id) ?? null,
      }),
    );
  }

  async itemSummary(actor: Actor, query: InventoryItemSummaryQuery): Promise<InventoryItemSummary> {
    const cutoff = await this.expiringBy(actor.restaurantId);
    return this.repository.itemSummary(actor.restaurantId, query.q, cutoff);
  }

  async batches(actor: Actor, query: InventoryBatchQuery): Promise<Paginated<InventoryBatch>> {
    if (
      query.stockItemId &&
      !(await this.repository.scopedItemId(actor.restaurantId, query.stockItemId))
    ) {
      throw new NotFoundException('Ingredient not found');
    }
    const { timezone } = await this.repository.timezone(actor.restaurantId);
    const cutoff = localDay(timezone);
    return paginate(
      await this.repository.batches(actor.restaurantId, query, cutoff),
      query,
      (row) => toInventoryBatch(row, cutoff),
    );
  }

  async movements(
    actor: Actor,
    query: InventoryMovementQuery,
  ): Promise<Paginated<InventoryMovement>> {
    if (
      query.stockItemId &&
      !(await this.repository.scopedItemId(actor.restaurantId, query.stockItemId))
    ) {
      throw new NotFoundException('Ingredient not found');
    }
    return paginate(
      await this.repository.movements(actor.restaurantId, query),
      query,
      toInventoryMovement,
    );
  }

  async suppliers(
    actor: Actor,
    query: InventorySupplierQuery,
  ): Promise<Paginated<InventorySupplierListItem>> {
    const [rows, total] = await this.repository.suppliers(actor.restaurantId, query);
    const counts = await this.repository.supplierPriceCounts(
      actor.restaurantId,
      rows.map(({ id }) => id),
    );
    return paginate([rows, total], query, (row) => ({
      ...toInventorySupplier(row),
      ...(counts.get(row.id) ?? { priceCount: 0, openPriceChanges: 0 }),
    }));
  }

  async purchases(
    actor: Actor,
    query: InventoryPurchaseQuery,
  ): Promise<Paginated<InventoryPurchase>> {
    return paginate(
      await this.repository.purchases(actor.restaurantId, query),
      query,
      toInventoryPurchase,
    );
  }

  async receipts(actor: Actor, query: InventoryReceiptQuery): Promise<Paginated<InventoryReceipt>> {
    if (
      query.purchaseOrderId &&
      !(await this.repository.scopedPurchaseId(actor.restaurantId, query.purchaseOrderId))
    ) {
      throw new NotFoundException('Purchase order not found');
    }
    return paginate(
      await this.repository.receipts(actor.restaurantId, query),
      query,
      toInventoryReceipt,
    );
  }

  async exportCsv(actor: Actor, filters: InventoryItemFilter): Promise<string> {
    const cutoff = await this.expiringBy(actor.restaurantId);
    const items = await this.repository.exportItems(actor.restaurantId, filters, cutoff);
    return inventoryCsvString(items.map(toInventoryItem));
  }

  importCsv(actor: Actor, file: Buffer): Promise<InventoryCsvImportResult> {
    const rows = inventoryCsvItems(file);
    return this.repository.withWrite(actor.restaurantId, async (inventory) => {
      let created = 0;
      let updated = 0;
      let opened = 0;
      let adjusted = 0;
      for (const { line, item, stock, opening } of rows) {
        try {
          const result = await this.importItem(inventory, item);
          // A first count may repeat its quantity in on_hand; anything else there is checked.
          const openingOnly =
            opening &&
            !result.item.openedAt &&
            (!stock.onHand || Number(stock.onHand) === Number(opening.quantity));
          const change = openingOnly ? null : inventoryCsvStockChange(result.item, stock);
          if (opening) {
            await this.recordOpening(inventory, actor.userId, result.item, opening);
            opened += 1;
          }
          if (change) {
            const ready = await this.requireReadyItem(inventory, result.item.id);
            await this.recordAdjustment(inventory, actor.userId, ready, change);
            adjusted += 1;
          }
          if (result.created) created += 1;
          else updated += 1;
        } catch (error) {
          // Prefix client-attributable failures (validation or a DB constraint) with the row, so
          // the user can find which of up to 200 lines to fix.
          const mapped =
            error instanceof HttpException
              ? { status: error.getStatus(), message: error.message }
              : mapDatabaseError(error);
          if (mapped && mapped.status < 500) {
            throw new HttpException(`CSV line ${line}: ${mapped.message}`, mapped.status, {
              cause: error,
            });
          }
          throw error;
        }
      }
      return { created, updated, opened, adjusted };
    });
  }

  private async importItem(
    inventory: InventoryWriteContext,
    { id, name, sku, baseUnit, reorderLevel }: InventoryCsvItem,
  ): Promise<{ item: StockItem; created: boolean }> {
    if (!id) {
      if (!baseUnit) throw new BadRequestException('A new ingredient needs a base unit');
      const item = await this.insertItem(inventory, {
        name,
        sku: sku ?? '',
        baseUnit,
        reorderLevel,
      });
      return { item, created: true };
    }
    const existing = await this.requireItem(inventory, id);
    const item = await this.saveItem(inventory, existing, {
      name,
      sku: sku ?? existing.sku ?? '',
      baseUnit: baseUnit ?? existing.baseUnit,
      reorderLevel,
      isActive: existing.isActive,
    });
    return { item, created: false };
  }

  /**
   * Creates new ingredients, each with optional opening stock, inside the caller's transaction
   * (guided onboarding writes everything in one). Takes the same inventory lock as every other
   * stock write, so the usual name, unit and balance rules apply unchanged.
   */
  async createItemsInTransaction(
    tx: Prisma.TransactionClient,
    restaurantId: string,
    actorId: string,
    rows: readonly { item: CreateInventoryItem; opening?: OpeningInventoryStock }[],
  ): Promise<{ created: number; opened: number }> {
    await lockRestaurantInventory(tx, restaurantId);
    const inventory = new InventoryWriteContext(tx, restaurantId);
    let opened = 0;
    for (const { item, opening } of rows) {
      const created = await this.insertItem(inventory, item);
      if (opening) {
        await this.recordOpening(inventory, actorId, created, opening);
        opened += 1;
      }
    }
    return { created: rows.length, opened };
  }

  createItem(actor: Actor, input: CreateInventoryItem): Promise<InventoryItem> {
    return this.repository.withWrite(actor.restaurantId, async (inventory) =>
      toInventoryItem(await this.insertItem(inventory, input)),
    );
  }

  private async insertItem(
    inventory: InventoryWriteContext,
    input: CreateInventoryItem,
  ): Promise<StockItem> {
    if (await inventory.itemByName(input.name))
      throw new ConflictException('Ingredient name is already in use');
    assertUnitVolume(input.baseUnit, input.unitVolumeMl);
    return inventory.createItem({ ...input, sku: input.sku || null });
  }

  updateItem(actor: Actor, id: string, input: UpdateInventoryItem): Promise<InventoryItem> {
    return this.repository.withWrite(actor.restaurantId, async (inventory) => {
      const item = await this.requireItem(inventory, id);
      return toInventoryItem(await this.saveItem(inventory, item, input));
    });
  }

  private async saveItem(
    inventory: InventoryWriteContext,
    item: StockItem,
    input: Omit<UpdateInventoryItem, 'baseUnit'> & { baseUnit: StockItem['baseUnit'] },
  ): Promise<StockItem> {
    const duplicate = await inventory.itemByName(input.name);
    if (duplicate && duplicate.id !== item.id)
      throw new ConflictException('Ingredient name is already in use');
    if (item.baseUnit && input.baseUnit !== item.baseUnit) {
      throw new ConflictException('The base unit cannot change after an ingredient is configured');
    }
    assertUnitVolume(input.baseUnit, input.unitVolumeMl);
    const recipes = await inventory.recipeUnits(item.id);
    if (
      input.baseUnit &&
      recipes.some(({ unit }) => inventorySupplyMeasures[unit].baseUnit !== input.baseUnit)
    ) {
      throw new ConflictException('This base unit is incompatible with an existing recipe');
    }
    if (!input.isActive && item.isActive) {
      if (
        !item.currentStock.isZero() ||
        recipes.length ||
        (await inventory.openPurchasesForItem(item.id))
      ) {
        throw new ConflictException(
          'An ingredient with stock, recipe references, or open purchase orders cannot be archived',
        );
      }
    }
    return inventory.updateItem(item.id, { ...input, sku: input.sku || null });
  }

  openStock(actor: Actor, id: string, input: OpeningInventoryStock): Promise<InventoryItem> {
    return this.repository.withWrite(actor.restaurantId, async (inventory) => {
      const item = await this.requireItem(inventory, id);
      return toInventoryItem(await this.recordOpening(inventory, actor.userId, item, input));
    });
  }

  private async recordOpening(
    inventory: InventoryWriteContext,
    actorId: string,
    item: StockItem,
    input: OpeningInventoryStock,
  ): Promise<StockItem> {
    if (!item.isActive || !item.baseUnit)
      throw new ConflictException('Configure an active ingredient before opening stock');
    if (item.openedAt) throw new ConflictException('Opening stock has already been recorded');
    await addStock(inventory, actorId, item, {
      quantity: new Decimal(input.quantity),
      unitCost: new Decimal(input.unitCost),
      kind: 'OPENING',
      reason: input.reason,
      batchNumber: `OPEN-${randomUUID()}`,
    });
    return inventory.updateItem(item.id, { openedAt: new Date() });
  }

  adjust(actor: Actor, id: string, input: AdjustInventoryStock): Promise<InventoryItem> {
    return this.repository.withWrite(actor.restaurantId, async (inventory) => {
      const item = await this.requireReadyItem(inventory, id);
      return toInventoryItem(
        await this.recordAdjustment(inventory, actor.userId, item, {
          ...input,
          quantity: new Decimal(input.quantity),
        }),
      );
    });
  }

  private async recordAdjustment(
    inventory: InventoryWriteContext,
    actorId: string,
    item: StockItem,
    input: { quantity: Prisma.Decimal; reason: string; unitCost?: string },
  ): Promise<StockItem> {
    const { quantity, reason } = input;
    if (quantity.gt(0)) {
      const unitCost =
        input.unitCost === undefined ? item.averageUnitCost : new Decimal(input.unitCost);
      if (unitCost === null)
        throw new BadRequestException('Enter a unit cost when there is no average cost');
      return this.clearRecount(
        inventory,
        await addStock(inventory, actorId, item, {
          quantity,
          unitCost,
          kind: 'ADJUSTMENT',
          reason,
          batchNumber: `ADJ-${randomUUID()}`,
        }),
      );
    }
    if (input.unitCost !== undefined)
      throw new BadRequestException('Negative adjustments use batch costs');
    const { item: updated } = await removeStock(inventory, actorId, item, {
      quantity: quantity.abs(),
      reason,
      kind: 'ADJUSTMENT',
    });
    return this.clearRecount(inventory, updated);
  }

  /**
   * "Apply counts to stock" (REST-94): moves each counted ingredient by `delta` (counted minus the
   * system quantity when it was counted, so later sales still count) inside the caller's
   * transaction, with the same ADJUSTMENT movements and recount clearing as a manual adjustment.
   * A count is the truth on the shelf, so a removal may take the balance below zero.
   */
  async applyCountInTransaction(
    tx: Prisma.TransactionClient,
    restaurantId: string,
    actorId: string,
    rows: readonly { stockItemId: string; delta: Prisma.Decimal }[],
    reason: string,
  ): Promise<void> {
    await lockRestaurantInventory(tx, restaurantId);
    const inventory = new InventoryWriteContext(tx, restaurantId);
    for (const row of rows) {
      const item = await this.requireReadyItem(inventory, row.stockItemId);
      const delta = new Decimal(row.delta);
      let updated = item;
      if (delta.gt(0)) {
        if (item.averageUnitCost === null) {
          throw new ConflictException(
            `“${item.name}” has no average cost yet; adjust it in Inventory with a unit cost`,
          );
        }
        updated = await addStock(inventory, actorId, item, {
          quantity: delta,
          unitCost: item.averageUnitCost,
          kind: 'ADJUSTMENT',
          reason,
          batchNumber: `CNT-${randomUUID()}`,
        });
      } else if (delta.lt(0)) {
        ({ item: updated } = await removeStock(inventory, actorId, item, {
          quantity: delta.abs(),
          reason,
          kind: 'ADJUSTMENT',
          allowNegative: true,
        }));
      }
      await this.clearRecount(inventory, updated);
    }
  }

  /** A counted adjustment settles a "Recount needed" flag (a disputed waste entry sets it). */
  private async clearRecount(
    inventory: InventoryWriteContext,
    item: StockItem,
  ): Promise<StockItem> {
    if (!item.recountFlaggedAt) return item;
    return inventory.updateItem(item.id, { recountFlaggedAt: null });
  }

  createSupplier(actor: Actor, input: CreateInventorySupplier): Promise<InventorySupplier> {
    const { prices, ...fields } = input;
    return this.repository.withWrite(actor.restaurantId, async (inventory) => {
      if (await inventory.supplierByName(input.name))
        throw new ConflictException('Supplier name is already in use');
      if (input.gstin && (await inventory.supplierByGstin(input.gstin)))
        throw new ConflictException('Another supplier already has this GSTIN');
      const supplier = await inventory.createSupplier(fields);
      if (prices?.length) {
        await this.supplierPrices.setPricesInTransaction(
          inventory,
          actor,
          supplier.id,
          prices,
          'MANUAL',
        );
      }
      return toInventorySupplier(supplier);
    });
  }

  updateSupplier(
    actor: Actor,
    id: string,
    input: UpdateInventorySupplier,
  ): Promise<InventorySupplier> {
    return this.repository.withWrite(actor.restaurantId, async (inventory) => {
      const supplier = await this.requireSupplier(inventory, id);
      const duplicate = await inventory.supplierByName(input.name);
      if (duplicate && duplicate.id !== id)
        throw new ConflictException('Supplier name is already in use');
      if (input.gstin) {
        const sameGstin = await inventory.supplierByGstin(input.gstin);
        if (sameGstin && sameGstin.id !== id)
          throw new ConflictException('Another supplier already has this GSTIN');
      }
      if (!input.isActive && supplier.isActive && (await inventory.openPurchasesForSupplier(id))) {
        throw new ConflictException('A supplier with open purchase orders cannot be archived');
      }
      return toInventorySupplier(await inventory.updateSupplier(id, input));
    });
  }

  createPurchase(actor: Actor, input: CreateInventoryPurchase): Promise<InventoryPurchase> {
    return this.repository.withWrite(actor.restaurantId, async (inventory) => {
      const supplier = await this.requireSupplier(inventory, input.supplierId);
      if (!supplier.isActive) throw new ConflictException('Select an active supplier');
      const lines: Prisma.InventoryPurchaseOrderLineUncheckedCreateWithoutPurchaseOrderInput[] = [];
      for (const line of input.lines) {
        const item = await this.requireItem(inventory, line.stockItemId);
        if (!item.isActive || !item.baseUnit)
          throw new ConflictException('Select active ingredients with a configured base unit');
        const { factor, ...terms } = resolveInventorySupply(item.baseUnit, line);
        inventoryStockQuantity(line.quantity, factor);
        inventoryStockUnitCost(line.unitCost, factor);
        lines.push({
          stockItemId: item.id,
          quantity: line.quantity,
          unitCost: line.unitCost,
          ...terms,
        });
      }
      const last = await inventory.latestPurchaseNumber();
      return toInventoryPurchase(
        await inventory.createPurchase({
          supplierId: supplier.id,
          actorId: actor.userId,
          number: (last?.number ?? 0) + 1,
          expectedDate: input.expectedDate ? new Date(input.expectedDate) : undefined,
          notes: input.notes,
          lines: { create: lines },
        }),
      );
    });
  }

  updatePurchase(
    actor: Actor,
    id: string,
    input: UpdateInventoryPurchaseStatus,
  ): Promise<InventoryPurchase> {
    return this.repository.withWrite(actor.restaurantId, async (inventory) => {
      const purchase = await this.requirePurchase(inventory, id);
      if (purchase.status === input.status) return toInventoryPurchase(purchase);
      const allowed =
        purchase.status === 'DRAFT' || (purchase.status === 'SENT' && input.status === 'CANCELLED');
      if (!allowed) throw new ConflictException('This purchase order status change is unavailable');
      return toInventoryPurchase(await inventory.setPurchaseStatus(id, input.status));
    });
  }

  receive(actor: Actor, input: CreateInventoryReceipt): Promise<InventoryReceipt> {
    const requestHash = createHash('sha256').update(JSON.stringify(input)).digest('hex');
    return this.repository.withWrite(actor.restaurantId, async (inventory) => {
      const previous = await inventory.receiptForKey(input.idempotencyKey);
      if (previous) {
        if (previous.requestHash !== requestHash) {
          throw new ConflictException('This receipt key was already used with different details');
        }
        return toInventoryReceipt(previous);
      }
      const supplier = await this.resolveReceiptSupplier(inventory, input);
      if (!supplier.isActive) throw new ConflictException('Select an active supplier');
      const invoiceNumber = input.invoice?.supplierInvoiceNumber;
      if (invoiceNumber && !input.acknowledgeDuplicate) {
        const earlier = await inventory.receiptForSupplierInvoice(supplier.id, invoiceNumber);
        if (earlier) {
          throw new ConflictException({
            message: `Invoice ${invoiceNumber} was already recorded on ${earlier.createdAt.toISOString().slice(0, 10)} (GRN-${earlier.number}).`,
            error: 'Conflict',
            code: API_ERROR_CODES.RECEIPT_DUPLICATE_INVOICE,
          });
        }
      }
      const po = input.purchaseOrderId
        ? await this.requirePurchase(inventory, input.purchaseOrderId)
        : null;
      const items = new Map<string, StockItem>();
      for (const id of new Set(input.lines.map(({ stockItemId }) => stockItemId))) {
        items.set(id, await this.requireReadyItem(inventory, id));
      }
      const setPrices = new Map(
        (await inventory.currentSupplierPrices(supplier.id, [...items.keys()])).map((price) => [
          price.stockItemId,
          price,
        ]),
      );
      const orderLines = new Map(po?.lines.map((line) => [line.id, line]));
      const totals = this.receivedTotals(input, po, orderLines);
      const last = await inventory.latestReceiptNumber();
      const number = (last?.number ?? 0) + 1;
      const lines = input.lines.map((line, index) => {
        const item = items.get(line.stockItemId);
        if (!item) throw new NotFoundException('Ingredient not found');
        const orderLine = line.purchaseOrderLineId
          ? orderLines.get(line.purchaseOrderLineId)
          : undefined;
        const { unit, packageQuantity, packageUnit } = resolveInventorySupply(
          item.baseUnit,
          orderLine ? inventorySupplyTerms(orderLine) : line,
        );
        // Recorded on the line, so a later price change never rewrites what this delivery showed.
        const set = setPrices.get(line.stockItemId);
        const paid = toSupplyPrice({
          unitCost: new Decimal(line.unitCost),
          unit,
          packageQuantity: packageQuantity === null ? null : new Decimal(packageQuantity),
          packageUnit,
        });
        const needsReview = !set || supplierPriceDifference(toSupplyPrice(set), paid) !== null;
        return {
          stockItemId: line.stockItemId,
          purchaseOrderLineId: line.purchaseOrderLineId,
          quantity: line.quantity,
          unitCost: line.unitCost,
          batchNumber: line.batchNumber || `GRN-${number}-${index + 1}`,
          expiryDate: line.expiryDate ? new Date(line.expiryDate) : undefined,
          unit,
          packageQuantity,
          packageUnit,
          setUnitCost: set?.unitCost,
          setUnit: set?.unit,
          setPackageQuantity: set?.packageQuantity,
          setPackageUnit: set?.packageUnit,
          priceReview: needsReview ? ('OPEN' as const) : null,
        };
      });
      const receipt = await inventory.createReceipt({
        actorId: actor.userId,
        idempotencyKey: input.idempotencyKey,
        requestHash,
        number,
        supplierId: supplier.id,
        purchaseOrderId: po?.id,
        notes: input.notes,
        supplierInvoiceNumber: invoiceNumber ?? null,
        supplierInvoiceDate: input.invoice?.supplierInvoiceDate
          ? new Date(input.invoice.supplierInvoiceDate)
          : null,
        invoiceTotal: input.invoice?.invoiceTotal ?? null,
        taxBreakdown: input.invoice?.taxBreakdown ?? undefined,
        scanJobId: input.scanJobId ?? null,
        lines: { create: lines },
      });
      for (const line of receipt.lines) {
        const item = await this.requireReadyItem(inventory, line.stockItem.id);
        const { factor } = resolveInventorySupply(item.baseUnit, inventorySupplyTerms(line));
        await addStock(inventory, actor.userId, item, {
          quantity: inventoryStockQuantity(line.quantity, factor),
          unitCost: inventoryStockUnitCost(line.unitCost, factor),
          kind: 'RECEIPT',
          reason: `Goods receipt GRN-${number}`,
          batchNumber: line.batchNumber,
          expiryDate: line.expiryDate ?? undefined,
          receiptLineId: line.id,
          receiptId: receipt.id,
        });
      }
      if (po) {
        for (const [lineId, quantity] of totals)
          await inventory.setReceivedQuantity(po.id, lineId, quantity);
        const complete = po.lines.every((line) =>
          (totals.get(line.id) ?? line.quantityReceived).eq(line.quantity),
        );
        await inventory.setPurchaseStatus(po.id, complete ? 'RECEIVED' : 'PARTIALLY_RECEIVED');
      }
      return toInventoryReceipt(receipt);
    });
  }

  /**
   * The receipt's supplier: the one chosen, or for a scanned invoice the one with that GSTIN, then
   * that name (its GSTIN filled in), else a new supplier.
   */
  private async resolveReceiptSupplier(
    inventory: InventoryWriteContext,
    input: CreateInventoryReceipt,
  ): Promise<{ id: string; isActive: boolean }> {
    if (input.supplierId) return this.requireSupplier(inventory, input.supplierId);
    const wanted = input.newSupplier;
    if (!wanted) throw new BadRequestException('Select a supplier');
    if (wanted.gstin) {
      const byGstin = await inventory.supplierByGstin(wanted.gstin);
      if (byGstin) return byGstin;
    }
    const byName = await inventory.supplierByName(wanted.name);
    if (byName) {
      const supplier = await this.requireSupplier(inventory, byName.id);
      if (wanted.gstin && !supplier.gstin)
        await inventory.updateSupplier(supplier.id, { gstin: wanted.gstin });
      return supplier;
    }
    return inventory.createSupplier({
      name: wanted.name,
      gstin: wanted.gstin ?? null,
      contactName: '',
      email: '',
      phone: '',
      address: '',
    });
  }

  /** Warnings shown before saving a scanned invoice; reads only. */
  receiptChecks(actor: Actor, input: ReceiptChecksRequest): Promise<ReceiptChecksResponse> {
    return this.repository.withWrite(actor.restaurantId, async (inventory) => {
      let supplier: { id: string; name: string } | null = null;
      if (input.supplierId) {
        const found = await inventory.supplier(input.supplierId);
        supplier = found ? { id: found.id, name: found.name } : null;
      } else if (input.supplierGstin) {
        const found = await inventory.supplierByGstin(input.supplierGstin.toUpperCase());
        supplier = found ? { id: found.id, name: found.name } : null;
      }
      const earlier =
        supplier && input.supplierInvoiceNumber
          ? await inventory.receiptForSupplierInvoice(supplier.id, input.supplierInvoiceNumber)
          : null;
      const threshold = this.config.get<number>('AI_PRICE_JUMP_PERCENT') ?? 15;
      const previous = await inventory.lastPurchaseCosts(
        input.lines.map((line) => line.stockItemId),
      );
      const priceJumps = input.lines.flatMap((line) => {
        const before = previous.get(line.stockItemId);
        const change = before ? priceJumpPercent(before.toNumber(), Number(line.unitCost)) : null;
        if (change === null || Math.abs(change) < threshold) return [];
        return [
          {
            stockItemId: line.stockItemId,
            previousUnitCost: before!.toFixed(),
            unitCost: line.unitCost,
            changePercent: Math.round(change * 10) / 10,
          },
        ];
      });
      return {
        supplier,
        duplicate: earlier
          ? {
              receiptId: earlier.id,
              number: earlier.number,
              recordedAt: earlier.createdAt.toISOString(),
            }
          : null,
        priceJumps,
      };
    });
  }

  private receivedTotals(
    input: CreateInventoryReceipt,
    po: InventoryPurchaseRecord | null,
    linesById: ReadonlyMap<string, InventoryPurchaseRecord['lines'][number]>,
  ): Map<string, Prisma.Decimal> {
    const totals = new Map<string, Prisma.Decimal>();
    if (!po) return totals;
    if (po.supplier.id !== input.supplierId)
      throw new BadRequestException('The supplier must match the purchase order');
    if (po.status !== 'SENT' && po.status !== 'PARTIALLY_RECEIVED') {
      throw new ConflictException('Receive against a sent or partially received purchase order');
    }
    for (const receiptLine of input.lines) {
      const line =
        receiptLine.purchaseOrderLineId && linesById.get(receiptLine.purchaseOrderLineId);
      if (!line) throw new NotFoundException('Receipt line is outside this purchase order');
      if (line.stockItem.id !== receiptLine.stockItemId) {
        throw new BadRequestException('Receipt ingredient must match the purchase order line');
      }
      if (!matchesInventorySupply(receiptLine, inventorySupplyTerms(line))) {
        throw new BadRequestException(
          'Use the supplier unit and package size from the purchase order line',
        );
      }
      const quantity = new Decimal(totals.get(line.id) ?? line.quantityReceived).plus(
        receiptLine.quantity,
      );
      if (quantity.gt(line.quantity))
        throw new ConflictException('Receipt exceeds the remaining purchase order quantity');
      totals.set(line.id, quantity);
    }
    return totals;
  }

  async latestSupplierPrices(actor: Actor, query: SupplierPriceQuery): Promise<SupplierPrice[]> {
    const lines = await this.repository.latestSupplierPrices(
      actor.restaurantId,
      query.supplierId,
      query.stockItemIds,
    );
    return lines.flatMap((line) => {
      const unit = line.unit ?? line.stockItem.baseUnit;
      if (!unit) return [];
      return [
        {
          stockItemId: line.stockItemId,
          unitCost: line.unitCost.toFixed(),
          unit,
          packageSize:
            line.packageQuantity && line.packageUnit
              ? { quantity: line.packageQuantity.toFixed(), unit: line.packageUnit }
              : null,
          receivedAt: line.receipt.createdAt.toISOString(),
        },
      ];
    });
  }

  private async requireItem(inventory: InventoryWriteContext, id: string): Promise<StockItem> {
    const item = await inventory.item(id);
    if (!item) throw new NotFoundException('Ingredient not found');
    return item;
  }

  private async requireReadyItem(inventory: InventoryWriteContext, id: string): Promise<StockItem> {
    const item = await this.requireItem(inventory, id);
    if (!item.isActive || !item.baseUnit || !item.openedAt) {
      throw new ConflictException(
        `Record opening stock for active ingredient “${item.name}” first`,
      );
    }
    return item;
  }

  private async requirePurchase(
    inventory: InventoryWriteContext,
    id: string,
  ): Promise<InventoryPurchaseRecord> {
    const order = await inventory.purchase(id);
    if (!order) throw new NotFoundException('Purchase order not found');
    return order;
  }

  private async requireSupplier(inventory: InventoryWriteContext, id: string) {
    const supplier = await inventory.supplier(id);
    if (!supplier) throw new NotFoundException('Supplier not found');
    return supplier;
  }
}
