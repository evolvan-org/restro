import { Injectable } from '@nestjs/common';
import { Prisma, type Unit } from '@rms/db';

import { lockRestaurantInventory } from '../common/database/inventory-lock';
import { InventoryWriteContext } from './inventory.repository';
import { Decimal, removeStock, ZERO } from './stock-ledger';

const UNIT_FACTOR: Record<Unit, number> = { G: 1, KG: 1000, ML: 1, L: 1000, UNIT: 1 };

/** Quantity in the ingredient's base unit (g, ml or unit), rounded to the stored 3 places. */
export function toBaseDecimal(quantity: Prisma.Decimal.Value, unit: Unit): Prisma.Decimal {
  return new Decimal(quantity).mul(UNIT_FACTOR[unit]).toDecimalPlaces(3, Decimal.ROUND_HALF_UP);
}

/** The buffer percent a recipe line uses: its own override, else the ingredient's default. */
export function effectiveBufferPct(
  line: { wasteBufferPct: Prisma.Decimal | null },
  stockItem: { wasteBufferPct: Prisma.Decimal },
): Prisma.Decimal {
  return new Decimal(line.wasteBufferPct ?? stockItem.wasteBufferPct);
}

const recipeMenuSelect = {
  recipeRequired: true,
  recipeItems: {
    where: { isActive: true },
    select: {
      quantity: true,
      unit: true,
      wasteBufferPct: true,
      stockItem: { select: { id: true, wasteBufferPct: true, baseUnit: true } },
    },
  },
} satisfies Prisma.MenuItemSelect;

const kotItemSelect = {
  id: true,
  quantity: true,
  voidedQuantity: true,
  componentMenuItemId: true,
  componentMenuItem: { select: recipeMenuSelect },
  orderItem: {
    select: {
      menuItemId: true,
      variant: { select: { portionFactor: true } },
      menuItem: { select: recipeMenuSelect },
    },
  },
} satisfies Prisma.KotItemSelect;

/**
 * Sales deduction (REST-102): when a kitchen or bar ticket leaves PENDING, each of its lines deducts
 * its recipe × quantity × portion factor, oldest batch first, exactly once (`stock_deducted_at`).
 * Short stock never blocks the kitchen: the balance may go negative and is flagged for a recount.
 */
@Injectable()
export class StockConsumptionService {
  /** Runs inside the caller's transaction, after it has locked the ticket. */
  async consumeKot(
    tx: Prisma.TransactionClient,
    restaurantId: string,
    actorId: string,
    kot: { id: string; kotNumber: string },
  ): Promise<void> {
    const lines = await tx.kotItem.findMany({
      where: {
        kotId: kot.id,
        kot: { restaurantId },
        orderItem: { status: 'ACTIVE' },
        stockDeductedAt: null,
      },
      select: kotItemSelect,
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    if (lines.length === 0) return;
    await lockRestaurantInventory(tx, restaurantId);
    const inventory = new InventoryWriteContext(tx, restaurantId);
    const reason = `Sale · KOT ${kot.kotNumber}`;
    for (const line of lines) {
      const menuItem = line.componentMenuItem ?? line.orderItem.menuItem;
      const isComboComponent =
        line.componentMenuItemId !== null && line.componentMenuItemId !== line.orderItem.menuItemId;
      const portionFactor = isComboComponent ? 1 : (line.orderItem.variant?.portionFactor ?? 1);
      // Units voided while the ticket was still pending were never cooked (REST-115).
      const portions = new Decimal(line.quantity - line.voidedQuantity).mul(portionFactor);
      if (menuItem.recipeRequired && portions.gt(ZERO)) {
        for (const recipe of menuItem.recipeItems) {
          if (!recipe.stockItem.baseUnit) continue;
          const quantity = toBaseDecimal(recipe.quantity, recipe.unit)
            .mul(portions)
            .toDecimalPlaces(3, Decimal.ROUND_HALF_UP);
          if (quantity.lte(ZERO)) continue;
          const item = await inventory.item(recipe.stockItem.id);
          if (!item) continue;
          const bufferQuantity = quantity
            .mul(effectiveBufferPct(recipe, recipe.stockItem))
            .div(100)
            .toDecimalPlaces(3, Decimal.ROUND_HALF_UP);
          await removeStock(inventory, actorId, item, {
            quantity,
            reason,
            kind: 'SALE',
            allowNegative: true,
            kotItemId: line.id,
            ...(bufferQuantity.gt(0) && { bufferQuantity }),
          });
        }
      }
      await tx.kotItem.update({ where: { id: line.id }, data: { stockDeductedAt: new Date() } });
    }
  }
}
