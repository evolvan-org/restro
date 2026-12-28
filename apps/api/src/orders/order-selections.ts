import { createHash } from 'node:crypto';

import { BadRequestException, NotFoundException } from '@nestjs/common';
import {
  type AddOrderItemRequest,
  inventorySupplyMeasures,
  MAX_MENU_ITEM_PRICE,
  menuCustomizationsSchema,
  type OrderSelectionSnapshot,
} from '@rms/api-contract';
import { Prisma } from '@rms/db';

import { assertOrderable } from '../common/database/menu-setup';
import type { NewOrderLine, OrderingMenuRecord } from './orders.repository';

const MAX_QUANTITY = 2147483647;

function multiplyQuantity(left: number, right: number): number {
  if (right > Math.floor(MAX_QUANTITY / left)) {
    throw new BadRequestException('Combo quantity exceeds the supported maximum');
  }
  return left * right;
}

export const recipeObservationSelect = {
  id: true,
  recipeRequired: true,
  recipeItems: {
    where: { isActive: true },
    select: {
      quantity: true,
      unit: true,
      variantId: true,
      stockItem: { select: { id: true, name: true, baseUnit: true, averageUnitCost: true } },
    },
    orderBy: { stockItemId: 'asc' },
  },
} satisfies Prisma.MenuItemSelect;

/** All cost facts are observed at ordering time; unknown cost is retained as null. */
export function recipeObservation(
  item: Prisma.MenuItemGetPayload<{ select: typeof recipeObservationSelect }>,
  portionFactor?: Prisma.Decimal,
  variantId?: string | null,
) {
  // REST-151: a portion with its own recipe uses it at one portion, else the base × its factor.
  const own = variantId ? item.recipeItems.filter((line) => line.variantId === variantId) : [];
  const lines = own.length ? own : item.recipeItems.filter((line) => line.variantId === null);
  if (own.length) portionFactor = undefined;
  let known = lines.length > 0;
  let cost = new Prisma.Decimal(0);
  const ingredients = lines.map((line) => {
    const measure = inventorySupplyMeasures[line.unit];
    const average = line.stockItem.averageUnitCost;
    const compatible = measure.baseUnit === line.stockItem.baseUnit;
    const amount =
      average !== null && compatible
        ? line.quantity
            .mul(measure.factor)
            .mul(portionFactor ?? 1)
            .mul(average)
        : null;
    if (amount === null) known = false;
    else cost = cost.plus(amount);
    return {
      stockItemId: line.stockItem.id,
      name: line.stockItem.name,
      quantity: line.quantity.toFixed(3),
      unit: line.unit,
      averageBaseUnitCost: average?.toFixed(8) ?? null,
      cost: amount?.toFixed(8) ?? null,
    };
  });
  return {
    menuItemId: item.id,
    recipeRequired: item.recipeRequired,
    ...(portionFactor && { portionFactor: portionFactor.toString() }),
    ingredients,
    cost: known ? cost.toFixed(8) : null,
  };
}

export async function buildOrderLine(
  menuItem: OrderingMenuRecord,
  input: AddOrderItemRequest,
  findItem: (id: string) => Promise<OrderingMenuRecord | null>,
  /** The package includes inventory, so combo parts must be set up (REST-102, REST-167). */
  tracksStock: boolean,
): Promise<NewOrderLine> {
  const config = menuCustomizationsSchema.parse(menuItem.customizations);
  const portion = menuItem.variants.find((candidate) => candidate.id === input.variantId);
  const variant = portion && {
    id: portion.id,
    name: portion.name,
    price: portion.price.toFixed(2),
  };
  if (!input.variantId && menuItem.variants.length) {
    throw new BadRequestException('Choose a portion for this item');
  }
  if (input.variantId && !variant)
    throw new BadRequestException('The selected size is unavailable');
  const ids = input.modifierIds ?? [];
  if (new Set(ids).size !== ids.length)
    throw new BadRequestException('Select each option only once');
  const selected = new Set(ids);
  const modifiers = config.groups.flatMap((group) => {
    const choices = group.modifiers.filter((option) => selected.has(option.id));
    if (choices.length < group.minSelect || choices.length > group.maxSelect) {
      throw new BadRequestException(
        `Choose ${group.minSelect} to ${group.maxSelect} options for ${group.name}`,
      );
    }
    return choices;
  });
  if (modifiers.length !== selected.size) {
    throw new BadRequestException('One or more options do not belong to this menu item');
  }
  const price = modifiers.reduce(
    (total, option) => total.plus(option.priceAdjustment),
    new Prisma.Decimal(variant?.price ?? menuItem.price),
  );
  if (price.isNegative() || price.greaterThan(MAX_MENU_ITEM_PRICE)) {
    throw new BadRequestException(
      `The selected item price must be between 0 and ${MAX_MENU_ITEM_PRICE}`,
    );
  }

  const components: OrderSelectionSnapshot['components'] = [];
  const recipes: Prisma.InputJsonObject[] = [];
  let visited = 0;
  const expand = async (id: string, quantity: number, path: ReadonlySet<string>): Promise<void> => {
    if (++visited > 1000 || path.size >= 20 || path.has(id)) {
      throw new BadRequestException('Combo configuration is cyclic or too large');
    }
    const component = await findItem(id);
    if (!component) throw new NotFoundException('Combo component not found');
    if (!component.isAvailable) throw new BadRequestException(`${component.name} is unavailable`);
    const children = menuCustomizationsSchema.parse(component.customizations).components;
    if (children.length > 0) {
      const next = new Set([...path, id]);
      for (const child of children) {
        await expand(child.menuItemId, multiplyQuantity(quantity, child.quantity), next);
      }
    } else {
      assertOrderable(component, component.name, tracksStock);
      multiplyQuantity(quantity, input.quantity);
      components.push({
        menuItemId: component.id,
        name: component.name,
        itemType: component.itemType,
        quantity,
      });
      recipes.push({ ...recipeObservation(component), quantity });
    }
  };
  for (const component of config.components) {
    await expand(component.menuItemId, component.quantity, new Set([menuItem.id]));
  }

  const selectionSnapshot: OrderSelectionSnapshot = {
    version: 1,
    basePrice: menuItem.price.toFixed(2),
    unitPrice: price.toFixed(2),
    variant: variant ?? null,
    modifiers,
    components,
  };
  const recipeSnapshot: Prisma.InputJsonObject = {
    version: 1,
    menu: recipeObservation(menuItem, portion?.portionFactor, portion?.id),
    components: recipes,
    // Extras and substitutions do not establish their ingredient quantities.
    customizationCostKnown: modifiers.length === 0,
  };
  const names = [
    menuItem.name,
    ...(variant ? [variant.name] : []),
    ...modifiers.map((option) => option.name),
  ];
  return {
    menuItemId: menuItem.id,
    variantId: portion?.id ?? null,
    variantName: portion?.name ?? null,
    quantity: input.quantity,
    specialInstructions: input.specialInstructions?.trim() || null,
    unitPrice: price,
    nameSnapshot: names.join(' · '),
    itemTypeSnapshot: menuItem.itemType,
    taxClassSnapshot: menuItem.category.taxClass,
    servingGroup: menuItem.category.servingGroup,
    selectionSnapshot,
    recipeSnapshot,
    configurationKey: createHash('sha256')
      .update(JSON.stringify({ selectionSnapshot, recipeSnapshot, names }))
      .digest('hex'),
  };
}
