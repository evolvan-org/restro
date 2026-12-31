import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type {
  ItemPriceHistory,
  PriceChange,
  PriceChangeQuery,
  ReviewPriceChange,
  SetSupplierPrices,
  SetSupplierPricesResult,
  SupplierPriceList,
  SupplierSetPriceInput,
  SupplyPrice,
} from '@rms/api-contract';
import { convertSupplyPrice, displaySupplyPrice, supplierPriceDifference } from '@rms/api-contract';
import type { SupplierPriceSource } from '@rms/db';
import { buildPageMeta, type Paginated } from '@rms/shared';

import type { Actor } from '../common/auth/authenticated-request';
import {
  InventoryRepository,
  type InventoryWriteContext,
  type PricedLineRecord,
} from './inventory.repository';
import {
  toPaidPrice,
  toPriceChange,
  toSetPriceAtReceipt,
  toSupplyPrice,
} from './inventory-mappers';
import { inventoryStockUnitCost, resolveInventorySupply } from './inventory-supply';
import { Decimal } from './stock-ledger';

const HISTORY_MONTHS = 12;
const HISTORY_ROWS = 200;

const pairKey = (supplierId: string, stockItemId: string) => `${supplierId}:${stockItemId}`;

function samePrice(a: SupplyPrice, b: SupplyPrice): boolean {
  if (a.unit !== b.unit || !new Decimal(a.unitCost).eq(b.unitCost)) return false;
  if (!a.packageSize || !b.packageSize) return a.packageSize === b.packageSize;
  return (
    a.packageSize.unit === b.packageSize.unit &&
    new Decimal(a.packageSize.quantity).eq(b.packageSize.quantity)
  );
}

/** Set (agreed) supplier prices, their history, and the review of deliveries billed differently. */
@Injectable()
export class SupplierPricesService {
  constructor(private readonly repository: InventoryRepository) {}

  /**
   * Saves set prices inside the caller's transaction. The old price is closed, not overwritten, and
   * open reviews from this supplier that now match the new price are closed as accepted.
   */
  async setPricesInTransaction(
    inventory: InventoryWriteContext,
    actor: Actor,
    supplierId: string,
    prices: readonly SupplierSetPriceInput[],
    source: SupplierPriceSource,
  ): Promise<SetSupplierPricesResult> {
    const ids = prices.map(({ stockItemId }) => stockItemId);
    const items = new Map((await inventory.items(ids)).map((item) => [item.id, item]));
    const current = new Map(
      (await inventory.currentSupplierPrices(supplierId, ids)).map((row) => [row.stockItemId, row]),
    );
    const at = new Date();
    const saved = new Map<string, SupplyPrice>();
    for (const input of prices) {
      const item = items.get(input.stockItemId);
      if (!item) throw new NotFoundException('Ingredient not found');
      if (!item.isActive || !item.baseUnit) {
        throw new ConflictException(
          `“${item.name}” must be an active ingredient with a base unit to have a set price`,
        );
      }
      const { factor, ...terms } = resolveInventorySupply(item.baseUnit, input);
      inventoryStockUnitCost(input.unitCost, factor);
      const price: SupplyPrice = {
        unitCost: input.unitCost,
        unit: input.unit,
        packageSize: input.packageSize ?? null,
      };
      const previous = current.get(item.id);
      if (previous && samePrice(toSupplyPrice(previous), price)) continue;
      if (previous) await inventory.supersedeSupplierPrice(previous.id, at);
      await inventory.createSupplierPrice({
        supplierId,
        stockItemId: item.id,
        unitCost: input.unitCost,
        ...terms,
        source,
        actorId: actor.userId,
        createdAt: at,
      });
      saved.set(item.id, price);
    }
    if (saved.size) {
      const open = await inventory.openReviewLines(supplierId, [...saved.keys()]);
      const matching = open.filter((line) => {
        const price = saved.get(line.stockItemId);
        return price && supplierPriceDifference(price, toPaidPrice(line)) === null;
      });
      if (matching.length) {
        await inventory.closeReview(
          matching.map(({ id }) => id),
          'ACCEPTED',
          actor.userId,
          at,
        );
      }
    }
    return { saved: saved.size, unchanged: prices.length - saved.size };
  }

  setPrices(
    actor: Actor,
    supplierId: string,
    input: SetSupplierPrices,
  ): Promise<SetSupplierPricesResult> {
    return this.repository.withWrite(actor.restaurantId, async (inventory) => {
      const supplier = await inventory.supplier(supplierId);
      if (!supplier) throw new NotFoundException('Supplier not found');
      if (!supplier.isActive) {
        throw new ConflictException('Restore this supplier before changing its prices');
      }
      return this.setPricesInTransaction(inventory, actor, supplierId, input.prices, input.source);
    });
  }

  /** Every active ingredient this supplier has a set price for or has ever delivered, by name. */
  async priceList(actor: Actor, supplierId: string): Promise<SupplierPriceList> {
    const { restaurantId } = actor;
    if (!(await this.repository.scopedSupplierId(restaurantId, supplierId))) {
      throw new NotFoundException('Supplier not found');
    }
    const [setPrices, deliveries] = await Promise.all([
      this.repository.currentSetPrices(restaurantId, { supplierIds: [supplierId] }),
      this.repository.latestSupplierPrices(restaurantId, supplierId),
    ]);
    const rows = new Map<string, SupplierPriceList[number]>();
    for (const row of setPrices) {
      rows.set(row.stockItemId, {
        stockItem: row.stockItem,
        setPrice: {
          ...toSupplyPrice(row),
          setAt: row.createdAt.toISOString(),
          setBy: row.actor.name,
        },
        lastPaid: null,
        difference: null,
      });
    }
    for (const line of deliveries) {
      const { isActive, ...stockItem } = line.stockItem;
      if (!isActive) continue;
      const setPrice = rows.get(line.stockItemId)?.setPrice ?? null;
      const paid = toPaidPrice(line);
      rows.set(line.stockItemId, {
        stockItem,
        setPrice,
        lastPaid: { ...paid, receivedAt: line.receipt.createdAt.toISOString() },
        difference: setPrice && supplierPriceDifference(setPrice, paid),
      });
    }
    return [...rows.values()].sort((a, b) => a.stockItem.name.localeCompare(b.stockItem.name));
  }

  async priceChanges(actor: Actor, query: PriceChangeQuery): Promise<Paginated<PriceChange>> {
    const [lines, total] = await this.repository.priceChanges(actor.restaurantId, query);
    const open = lines.filter(({ priceReview }) => priceReview === 'OPEN');
    const current = new Map(
      (open.length
        ? await this.repository.currentSetPrices(actor.restaurantId, {
            supplierIds: [...new Set(open.map(({ receipt }) => receipt.supplier.id))],
            stockItemIds: [...new Set(open.map(({ stockItemId }) => stockItemId))],
          })
        : []
      ).map((row) => [pairKey(row.supplierId, row.stockItemId), toSupplyPrice(row)]),
    );
    const setPriceFor = (line: PricedLineRecord): SupplyPrice | null =>
      line.priceReview === 'OPEN'
        ? (current.get(pairKey(line.receipt.supplier.id, line.stockItemId)) ?? null)
        : toSetPriceAtReceipt(line);
    return {
      data: lines.map((line) => toPriceChange(line, setPriceFor(line))),
      meta: buildPageMeta(query.page, query.pageSize, total),
    };
  }

  review(actor: Actor, receiptLineId: string, input: ReviewPriceChange): Promise<PriceChange> {
    return this.repository.withWrite(actor.restaurantId, async (inventory) => {
      const line = await inventory.receiptLineForReview(receiptLineId);
      if (!line) throw new NotFoundException('Delivery not found');
      if (line.priceReview !== 'OPEN') {
        throw new ConflictException('This price was already reviewed');
      }
      const supplierId = line.receipt.supplier.id;
      const [row] = await inventory.currentSupplierPrices(supplierId, [line.stockItemId]);
      const current = row ? toSupplyPrice(row) : null;
      if (input.action === 'KEEP') {
        if (!current) throw new BadRequestException('There is no set price to keep');
      } else {
        const price =
          input.action === 'SET' ? input.price : this.acceptedPrice(toPaidPrice(line), current);
        await this.setPricesInTransaction(
          inventory,
          actor,
          supplierId,
          [{ ...price, stockItemId: line.stockItemId }],
          input.action === 'SET' ? 'MANUAL' : 'ACCEPTED',
        );
      }
      await inventory.closeReview(
        [line.id],
        input.action === 'KEEP' ? 'KEPT' : 'ACCEPTED',
        actor.userId,
        new Date(),
      );
      const closed = await inventory.receiptLineForReview(line.id);
      if (!closed) throw new NotFoundException('Delivery not found');
      return toPriceChange(closed, toSetPriceAtReceipt(closed));
    });
  }

  /** The paid price, in the set price's unit so the price list keeps reading the same way. */
  private acceptedPrice(
    paid: SupplyPrice,
    current: SupplyPrice | null,
  ): Omit<SupplierSetPriceInput, 'stockItemId'> {
    const price = current ? convertSupplyPrice(paid, current) : displaySupplyPrice(paid);
    if (!(Number(price.unitCost) > 0)) {
      throw new BadRequestException("A free delivery can't become the set price; enter a price");
    }
    return { ...price, packageSize: price.packageSize ?? undefined };
  }

  async itemHistory(actor: Actor, stockItemId: string): Promise<ItemPriceHistory> {
    const { restaurantId } = actor;
    if (!(await this.repository.scopedItemId(restaurantId, stockItemId))) {
      throw new NotFoundException('Ingredient not found');
    }
    const since = new Date();
    since.setMonth(since.getMonth() - HISTORY_MONTHS);
    const suppliers = await this.repository.suppliersOfItem(restaurantId, stockItemId);
    return {
      suppliers: await Promise.all(
        suppliers.map(async (supplier) => {
          const [deliveries, setPrices, [latest]] = await Promise.all([
            this.repository.itemDeliveries(
              restaurantId,
              supplier.id,
              stockItemId,
              since,
              HISTORY_ROWS,
            ),
            // One more than shown, so the oldest change still knows the price before it.
            this.repository.itemSetPrices(restaurantId, supplier.id, stockItemId, HISTORY_ROWS + 1),
            this.repository.latestSupplierPrices(restaurantId, supplier.id, [stockItemId]),
          ]);
          const currentRow = setPrices.find(({ supersededAt }) => supersededAt === null);
          const setPrice = currentRow ? toSupplyPrice(currentRow) : null;
          const lastPaid = latest ? toPaidPrice(latest) : null;
          return {
            supplier,
            setPrice,
            lastPaid,
            difference: setPrice && lastPaid && supplierPriceDifference(setPrice, lastPaid),
            deliveries: deliveries.map((line) => {
              const paid = toPaidPrice(line);
              const setThen = toSetPriceAtReceipt(line);
              return {
                receiptLineId: line.id,
                receivedAt: line.receipt.createdAt.toISOString(),
                paid,
                setPrice: setThen,
                difference: setThen && supplierPriceDifference(setThen, paid),
                actorName: line.receipt.actor.name,
              };
            }),
            changes: setPrices.slice(0, HISTORY_ROWS).flatMap((row, index) => {
              if (row.createdAt < since) return [];
              const previous = setPrices[index + 1];
              return [
                {
                  id: row.id,
                  at: row.createdAt.toISOString(),
                  price: toSupplyPrice(row),
                  previous: previous ? toSupplyPrice(previous) : null,
                  source: row.source,
                  actorName: row.actor.name,
                },
              ];
            }),
          };
        }),
      ),
    };
  }
}
