import { Injectable } from '@nestjs/common';
import { orderSelectionSnapshotSchema } from '@rms/api-contract';
import { Prisma, type Unit } from '@rms/db';

import { lockRestaurantInventory } from '../common/database/inventory-lock';
import { InventoryWriteContext } from './inventory.repository';
import { dishRecipeLines, dishRecipeSelect, scaleNeed } from './recipe-lines';
import { Decimal, removeStock, ZERO } from './stock-ledger';

/** The add-ons chosen on an order line (REST-151). */
function modifierIdsOf(snapshot: Prisma.JsonValue | null): string[] {
  if (snapshot == null) return [];
  const parsed = orderSelectionSnapshotSchema.safeParse(snapshot);
  return parsed.success ? parsed.data.modifiers.map((modifier) => modifier.id) : [];
}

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

const kotItemSelect = {
  id: true,
  quantity: true,
  voidedQuantity: true,
  componentMenuItemId: true,
  componentMenuItem: { select: dishRecipeSelect },
  orderItem: {
    select: {
      menuItemId: true,
      variantId: true,
      selectionSnapshot: true,
      variant: { select: { portionFactor: true } },
      menuItem: { select: dishRecipeSelect },
    },
  },
} satisfies Prisma.KotItemSelect;

/**
 * Sales deduction (REST-102): when the kitchen or bar starts a dish (REST-182), its ticket line deducts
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
    kot: { id: string; kotNumber: string; itemIds: readonly string[] },
  ): Promise<void> {
    const lines = await tx.kotItem.findMany({
      where: {
        id: { in: [...kot.itemIds] },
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
      const isComboComponent =
        line.componentMenuItemId !== null && line.componentMenuItemId !== line.orderItem.menuItemId;
      const dish = (isComboComponent && line.componentMenuItem) || line.orderItem.menuItem;
      // REST-151: a portion's own recipe or base × portion factor, plus the chosen add-ons. A combo
      // part is its own dish at one portion.
      const needs = isComboComponent
        ? dishRecipeLines(dish)
        : dishRecipeLines(dish, {
            variantId: line.orderItem.variantId,
            portionFactor: line.orderItem.variant?.portionFactor,
            modifierIds: modifierIdsOf(line.orderItem.selectionSnapshot),
          });
      // Units voided before the dish was started were never cooked (REST-115).
      const units = line.quantity - line.voidedQuantity;
      let used = false;
      if (units > 0) {
        for (const need of needs) {
          const { quantity, bufferQuantity } = scaleNeed(need, units);
          if (quantity.lte(ZERO)) continue;
          const item = await inventory.item(need.stockItemId);
          if (!item) continue;
          await removeStock(inventory, actorId, item, {
            quantity,
            reason,
            kind: 'SALE',
            allowNegative: true,
            kotItemId: line.id,
            ...(bufferQuantity.gt(0) && { bufferQuantity }),
          });
          used = true;
        }
      }
      if (units > 0 && !used) {
        await tx.kotItem.update({
          where: { id: line.id },
          data: { stockUsageIssue: 'No recipe, so no stock was used for this dish.' },
        });
      }
      await tx.kotItem.update({ where: { id: line.id }, data: { stockDeductedAt: new Date() } });
    }
  }
}
