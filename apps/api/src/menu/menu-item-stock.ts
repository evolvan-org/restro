import type { MenuItemStock, MenuItemStockLine } from '@rms/api-contract';
import { Prisma } from '@rms/db';

import { effectiveBufferPct, toBaseDecimal } from '../stock/stock-consumption.service';

export const menuItemStockSelect = {
  id: true,
  recipeRequired: true,
  // The base recipe; a portion's own recipe lines (REST-151) aren't shown here.
  recipeItems: {
    where: { isActive: true, variantId: null },
    select: {
      quantity: true,
      unit: true,
      wasteBufferPct: true,
      stockItem: {
        select: {
          id: true,
          name: true,
          wasteBufferPct: true,
          baseUnit: true,
          openedAt: true,
          isActive: true,
          currentStock: true,
          reorderLevel: true,
        },
      },
    },
    orderBy: { createdAt: 'asc' },
  },
} satisfies Prisma.MenuItemSelect;

export type MenuItemStockRecord = Prisma.MenuItemGetPayload<{
  select: typeof menuItemStockSelect;
}>;

/**
 * A dish's ingredients with the stock behind them (REST-152). One portion uses the recipe quantity
 * in the ingredient's base unit plus its prep-waste buffer, so "can make" errs on the low side.
 * Stock numbers are left out unless the caller can see stock.
 */
export function toMenuItemStock(record: MenuItemStockRecord, stockVisible: boolean): MenuItemStock {
  const lines: MenuItemStockLine[] = record.recipeItems.map((line) => {
    const stock = line.stockItem;
    const bufferPct = effectiveBufferPct(line, stock);
    const perPortion = stock.baseUnit
      ? toBaseDecimal(line.quantity, line.unit)
          .mul(bufferPct.add(100))
          .div(100)
          .toDecimalPlaces(3, Prisma.Decimal.ROUND_HALF_UP)
      : null;
    const opened = stock.openedAt !== null;
    let portions: number | null = null;
    if (stockVisible && perPortion?.gt(0)) {
      // An ingredient without opening stock can't be sold from, whatever the balance says.
      portions = opened
        ? Prisma.Decimal.max(stock.currentStock, 0).div(perPortion).floor().toNumber()
        : 0;
    }
    return {
      stockItemId: stock.id,
      name: stock.name,
      quantity: line.quantity.toFixed(),
      unit: line.unit,
      bufferPct: bufferPct.toFixed(),
      perPortion: perPortion?.toFixed() ?? null,
      baseUnit: stock.baseUnit,
      opened,
      currentStock: stockVisible ? stock.currentStock.toFixed() : null,
      lowStock: stockVisible
        ? stock.isActive && opened && stock.currentStock.lte(stock.reorderLevel)
        : null,
      portions,
    };
  });

  let limiting: MenuItemStockLine | null = null;
  if (record.recipeRequired) {
    for (const line of lines) {
      if (line.portions === null) continue;
      if (!limiting || line.portions < (limiting.portions ?? Infinity)) limiting = line;
    }
  }

  return {
    menuItemId: record.id,
    recipeRequired: record.recipeRequired,
    stockVisible,
    portions: limiting?.portions ?? null,
    limitingStockItemId: limiting?.stockItemId ?? null,
    lines,
  };
}
