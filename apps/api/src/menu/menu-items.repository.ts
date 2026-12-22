import { Injectable } from '@nestjs/common';
import {
  type CategoryType,
  type DietType,
  inventorySupplyMeasures,
  type MenuCustomizations,
  menuCustomizationsSchema,
  type MenuHistoryReason,
  type MenuItemVariantInput,
  portionFactorForVariant,
  type RecipeRow,
  type ServingType,
} from '@rms/api-contract';
import { Prisma } from '@rms/db';

import {
  INVENTORY_LOCK_WAITER_TIMEOUT_MS,
  lockRestaurantInventory,
} from '../common/database/inventory-lock';
import { assertOrderable, menuSetupSelect, setupIssuesOf } from '../common/database/menu-setup';
import { PrismaService } from '../common/database/prisma.service';
import { StockItemsRepository } from '../stock/stock-items.repository';
import { type MenuItemStockRecord, menuItemStockSelect } from './menu-item-stock';
import { toMenuItem } from './menu-items.mapper';

const menuItemSelect = {
  id: true,
  categoryId: true,
  name: true,
  description: true,
  price: true,
  itemType: true,
  isAvailable: true,
  isActive: true,
  recipeRequired: true,
  dietType: true,
  recipeSource: true,
  recipeReviewedAt: true,
  isVeg: true,
  customizations: true,
  createdAt: true,
  updatedAt: true,
  variants: {
    where: { isActive: true },
    select: {
      id: true,
      name: true,
      price: true,
      portionFactor: true,
      sortOrder: true,
      isActive: true,
      // REST-151: the portion's own recipe, used instead of the base × portion factor.
      recipeItems: {
        where: { isActive: true },
        select: {
          quantity: true,
          unit: true,
          wasteBufferPct: true,
          stockItem: { select: { id: true, name: true, wasteBufferPct: true, openedAt: true } },
        },
        orderBy: { createdAt: 'asc' },
      },
    },
    orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
  },
  recipeItems: {
    where: { isActive: true, variantId: null },
    select: {
      quantity: true,
      unit: true,
      wasteBufferPct: true,
      stockItem: { select: { id: true, name: true, wasteBufferPct: true, openedAt: true } },
    },
    orderBy: { createdAt: 'asc' },
  },
  modifierRecipeItems: {
    select: {
      modifierId: true,
      quantity: true,
      unit: true,
      stockItem: { select: { id: true, name: true, wasteBufferPct: true, openedAt: true } },
    },
    orderBy: { createdAt: 'asc' },
  },
} satisfies Prisma.MenuItemSelect;

export type MenuItemRecord = Prisma.MenuItemGetPayload<{ select: typeof menuItemSelect }>;

const revisionSelect = {
  id: true,
  menuItemId: true,
  revision: true,
  reason: true,
  snapshot: true,
  createdAt: true,
  recordedBy: { select: { id: true, name: true } },
} satisfies Prisma.MenuItemRevisionSelect;

export type MenuItemRevisionRecord = Prisma.MenuItemRevisionGetPayload<{
  select: typeof revisionSelect;
}>;

/** Recipe writes wait on the restaurant's inventory lock, which a CSV import can hold for seconds. */
const recipeTransactionOptions = { timeout: INVENTORY_LOCK_WAITER_TIMEOUT_MS };

export type NewMenuItem = {
  categoryId: string;
  name: string;
  description?: string;
  price: number;
  itemType: CategoryType;
  isAvailable: boolean;
  recipeRequired: boolean;
  dietType?: DietType | null;
  isVeg?: boolean | null;
};

export type MenuItemChanges = Partial<Omit<NewMenuItem, 'description'>> & {
  description?: string | null;
  isActive?: boolean;
  recipeReviewedAt?: Date;
};

export class InactiveRecipeIngredientError extends Error {}
export class IncompatibleRecipeUnitError extends Error {}

export type MenuCustomizationContext = {
  current: MenuItemRecord | null;
  findItem: (id: string) => Promise<MenuItemRecord | null>;
  save: (config: MenuCustomizations) => Promise<MenuItemRecord>;
};

@Injectable()
export class MenuItemsRepository {
  constructor(
    private readonly prisma: PrismaService,
    private readonly stockItems: StockItemsRepository,
  ) {}

  withLockedCustomizations<T>(
    restaurantId: string,
    id: string,
    recordedByUserId: string,
    tracksStock: boolean,
    action: (context: MenuCustomizationContext) => Promise<T>,
  ): Promise<T> {
    return this.prisma.$transaction(async (tx) => {
      // Serialises graph changes, including opposing combo edits, within one restaurant.
      await lockRestaurantInventory(tx, restaurantId);
      const current = await this.lockItem(tx, restaurantId, id);
      return action({
        current,
        findItem: (itemId) =>
          tx.menuItem.findFirst({
            where: { id: itemId, restaurantId },
            select: menuItemSelect,
          }),
        save: async (customizations) => {
          if (!current) throw new Error('Cannot update an unavailable menu item context');
          await this.ensureBaseline(tx, restaurantId, current, recordedByUserId);
          await tx.menuItem.update({ where: { id, restaurantId }, data: { customizations } });
          // Turning a combo back into a plain dish needs a recipe of its own (REST-151).
          await this.switchOffWithoutRecipe(tx, restaurantId, id, tracksStock);
          const updated = await tx.menuItem.findFirstOrThrow({
            where: { id, restaurantId },
            select: menuItemSelect,
          });
          await this.appendRevision(tx, restaurantId, updated, recordedByUserId, 'UPDATED');
          return updated;
        },
      });
    }, recipeTransactionOptions);
  }

  findAll(
    restaurantId: string,
    activeOnly: boolean,
    categoryId?: string,
    itemType?: ServingType,
  ): Promise<MenuItemRecord[]> {
    return this.prisma.menuItem.findMany({
      where: {
        restaurantId,
        ...(activeOnly && { isActive: true }),
        ...(categoryId && { categoryId }),
        ...(itemType && { itemType }),
      },
      select: menuItemSelect,
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    });
  }

  /** Case-insensitive, partial match on name/description, combined (AND) with the other filters. */
  async findSearchPage(
    restaurantId: string,
    filters: {
      activeOnly: boolean;
      q?: string;
      categoryId?: string;
      itemType?: ServingType;
      isAvailable?: boolean;
      recipeStatus?: 'ai-unreviewed';
      skip: number;
      take: number;
    },
  ): Promise<{ items: MenuItemRecord[]; total: number }> {
    const where: Prisma.MenuItemWhereInput = {
      restaurantId,
      ...(filters.activeOnly && { isActive: true }),
      ...(filters.categoryId && { categoryId: filters.categoryId }),
      ...(filters.itemType && { itemType: filters.itemType }),
      ...(filters.isAvailable !== undefined && { isAvailable: filters.isAvailable }),
      ...(filters.recipeStatus === 'ai-unreviewed' && {
        recipeSource: 'AI_DRAFT',
        recipeReviewedAt: null,
      }),
      ...(filters.q && {
        OR: [
          { name: { contains: filters.q, mode: 'insensitive' } },
          { description: { contains: filters.q, mode: 'insensitive' } },
        ],
      }),
    };

    const [items, total] = await this.prisma.$transaction([
      this.prisma.menuItem.findMany({
        where,
        select: menuItemSelect,
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        skip: filters.skip,
        take: filters.take,
      }),
      this.prisma.menuItem.count({ where }),
    ]);

    return { items, total };
  }

  /** The item's active recipe lines with each ingredient's stock, scoped to the restaurant. */
  findStock(restaurantId: string, id: string): Promise<MenuItemStockRecord | null> {
    return this.prisma.menuItem.findFirst({
      where: { id, restaurantId },
      select: menuItemStockSelect,
    });
  }

  findById(restaurantId: string, id: string): Promise<MenuItemRecord | null> {
    return this.prisma.menuItem.findFirst({
      where: { id, restaurantId },
      select: menuItemSelect,
    });
  }

  findCategory(
    restaurantId: string,
    categoryId: string,
  ): Promise<{ categoryType: ServingType } | null> {
    return this.prisma.menuCategory.findFirst({
      where: { id: categoryId, restaurantId },
      select: { categoryType: true },
    });
  }

  async categoryExists(restaurantId: string, categoryId: string): Promise<boolean> {
    const category = await this.prisma.menuCategory.findFirst({
      where: { id: categoryId, restaurantId },
      select: { id: true },
    });
    return category !== null;
  }

  async isNameTaken(
    restaurantId: string,
    categoryId: string,
    name: string,
    excludeItemId?: string,
  ): Promise<boolean> {
    const existing = await this.prisma.menuItem.findFirst({
      where: {
        restaurantId,
        categoryId,
        name: { equals: name, mode: 'insensitive' },
        ...(excludeItemId && { id: { not: excludeItemId } }),
      },
      select: { id: true },
    });
    return existing !== null;
  }

  /** Creates the item and its recipe in one transaction so a half-written recipe never persists. */
  create(
    restaurantId: string,
    item: NewMenuItem,
    recipe: RecipeRow[],
    recordedByUserId: string,
    variants: readonly MenuItemVariantInput[] | undefined,
    tracksStock: boolean,
  ): Promise<MenuItemRecord> {
    return this.prisma.$transaction(async (tx) => {
      await this.requireRecipeIngredients(tx, restaurantId, recipe);
      for (const variant of variants ?? []) {
        if (variant.recipe?.length)
          await this.requireRecipeIngredients(tx, restaurantId, variant.recipe);
      }
      const created = await tx.menuItem.create({
        data: { restaurantId, ...item, recipeItems: { create: recipe } },
        select: { id: true },
      });
      if (variants?.length) await this.replaceVariants(tx, restaurantId, created.id, variants);
      await this.switchOffWithoutRecipe(tx, restaurantId, created.id, tracksStock);
      const saved = await tx.menuItem.findFirstOrThrow({
        where: { id: created.id, restaurantId },
        select: menuItemSelect,
      });
      await this.appendRevision(tx, restaurantId, saved, recordedByUserId, 'CREATED');
      return saved;
    }, recipeTransactionOptions);
  }

  /**
   * Makes the item's active portions exactly `variants`. Portions are matched by id, then by name;
   * dropped ones are deactivated (never deleted), since past orders reference them.
   */
  async replaceVariants(
    tx: Prisma.TransactionClient,
    restaurantId: string,
    menuItemId: string,
    variants: readonly MenuItemVariantInput[],
  ): Promise<void> {
    const existing = await tx.menuItemVariant.findMany({
      where: { menuItemId, restaurantId },
      select: { id: true, name: true },
    });
    const kept = new Set<string>();
    for (const [sortOrder, variant] of variants.entries()) {
      const match =
        existing.find((row) => variant.id && row.id === variant.id) ??
        existing.find((row) => row.name.toLowerCase() === variant.name.toLowerCase());
      const data = {
        name: variant.name,
        price: new Prisma.Decimal(variant.price),
        portionFactor: new Prisma.Decimal(
          variant.portionFactor ?? portionFactorForVariant(variant.name),
        ),
        sortOrder,
        isActive: true,
      };
      let variantId: string;
      if (match) {
        variantId = match.id;
        await tx.menuItemVariant.update({ where: { id: match.id }, data });
      } else {
        const created = await tx.menuItemVariant.create({
          data: { ...data, restaurantId, menuItemId },
          select: { id: true },
        });
        variantId = created.id;
      }
      kept.add(variantId);
      if (variant.recipe !== undefined) {
        await this.replaceRecipe(tx, restaurantId, menuItemId, variantId, variant.recipe);
      }
    }
    await tx.menuItemVariant.updateMany({
      where: { menuItemId, restaurantId, id: { notIn: [...kept] } },
      data: { isActive: false },
    });
  }

  /** Updates fields and (when given) replaces the whole recipe atomically. */
  async update(
    restaurantId: string,
    id: string,
    changes: MenuItemChanges,
    recipe: RecipeRow[] | undefined,
    recordedByUserId: string,
    variants: readonly MenuItemVariantInput[] | undefined,
    tracksStock: boolean,
  ): Promise<MenuItemRecord | null> {
    return this.prisma.$transaction(async (tx) => {
      if (recipe) await this.requireRecipeIngredients(tx, restaurantId, recipe);
      for (const variant of variants ?? []) {
        if (variant.recipe?.length)
          await this.requireRecipeIngredients(tx, restaurantId, variant.recipe);
      }
      const before = await this.lockItem(tx, restaurantId, id);
      if (!before) return null;
      await this.ensureBaseline(tx, restaurantId, before, recordedByUserId);
      const { count } = await tx.menuItem.updateMany({
        where: { id, restaurantId },
        // updatedAt keeps `data` non-empty for recipe-only edits (an empty update matches nothing).
        data: { ...changes, updatedAt: new Date() },
      });
      if (count === 0) return null;

      if (recipe) await this.replaceRecipe(tx, restaurantId, id, null, recipe);
      if (variants) await this.replaceVariants(tx, restaurantId, id, variants);
      await this.switchOffWithoutRecipe(tx, restaurantId, id, tracksStock);

      const updated = await tx.menuItem.findFirstOrThrow({
        where: { id, restaurantId },
        select: menuItemSelect,
      });
      await this.appendRevision(tx, restaurantId, updated, recordedByUserId, 'UPDATED');
      return updated;
    }, recipeTransactionOptions);
  }

  /**
   * Makes the base recipe (`variantId` null) or one portion's own recipe exactly `recipe`. Lines are
   * deactivated, never deleted: past sales and waste reference them through the revision history.
   */
  private async replaceRecipe(
    tx: Prisma.TransactionClient,
    restaurantId: string,
    menuItemId: string,
    variantId: string | null,
    recipe: readonly RecipeRow[],
  ): Promise<void> {
    await tx.recipeItem.updateMany({
      where: { menuItemId, variantId, menuItem: { restaurantId } },
      data: { isActive: false },
    });
    for (const { stockItemId, ...row } of recipe) {
      const existing = await tx.recipeItem.findFirst({
        where: { menuItemId, variantId, stockItemId },
        select: { id: true },
      });
      if (existing) {
        await tx.recipeItem.update({
          where: { id: existing.id },
          data: { ...row, isActive: true },
        });
      } else {
        await tx.recipeItem.create({ data: { menuItemId, variantId, stockItemId, ...row } });
      }
    }
  }

  /**
   * REST-151: a dish that can't deduct stock can't be sold. Without a recipe (and not a combo, and
   * not every portion with its own), the item is switched off until one is added. REST-167: only
   * when the package includes inventory; otherwise a recipe-less dish stays on sale.
   */
  private async switchOffWithoutRecipe(
    tx: Prisma.TransactionClient,
    restaurantId: string,
    menuItemId: string,
    tracksStock: boolean,
  ): Promise<void> {
    if (!tracksStock) return;
    const item = await tx.menuItem.findFirst({
      where: { id: menuItemId, restaurantId },
      select: menuSetupSelect,
    });
    if (item && setupIssuesOf(item, tracksStock).includes('RECIPE_MISSING')) {
      await tx.menuItem.updateMany({
        where: { id: menuItemId, restaurantId, isAvailable: true },
        data: { isAvailable: false },
      });
    }
  }

  /**
   * REST-151: replaces every add-on's ingredients for one dish. Rows for add-ons no longer in the
   * dish's customizations are dropped.
   */
  async replaceAddOnRecipes(
    restaurantId: string,
    menuItemId: string,
    addOns: readonly { modifierId: string; recipe: readonly RecipeRow[] }[],
    recordedByUserId: string,
  ): Promise<MenuItemRecord | null> {
    return this.prisma.$transaction(async (tx) => {
      const rows = addOns.flatMap((entry) => entry.recipe);
      if (rows.length) await this.requireRecipeIngredients(tx, restaurantId, rows);
      const current = await this.lockItem(tx, restaurantId, menuItemId);
      if (!current) return null;
      const modifierIds = new Set(
        menuCustomizationsSchema
          .parse(current.customizations)
          .groups.flatMap((group) => group.modifiers.map((modifier) => modifier.id)),
      );
      await this.ensureBaseline(tx, restaurantId, current, recordedByUserId);
      await tx.modifierRecipeItem.deleteMany({ where: { menuItemId, restaurantId } });
      await tx.modifierRecipeItem.createMany({
        data: addOns
          .filter((entry) => modifierIds.has(entry.modifierId))
          .flatMap((entry) =>
            entry.recipe.map(({ stockItemId, quantity, unit }) => ({
              restaurantId,
              menuItemId,
              modifierId: entry.modifierId,
              stockItemId,
              quantity,
              unit,
            })),
          ),
      });
      const updated = await tx.menuItem.findFirstOrThrow({
        where: { id: menuItemId, restaurantId },
        select: menuItemSelect,
      });
      await this.appendRevision(tx, restaurantId, updated, recordedByUserId, 'UPDATED');
      return updated;
    }, recipeTransactionOptions);
  }

  private async requireRecipeIngredients(
    tx: Prisma.TransactionClient,
    restaurantId: string,
    recipe: RecipeRow[],
  ): Promise<void> {
    await lockRestaurantInventory(tx, restaurantId);
    const ids = [...new Set(recipe.map(({ stockItemId }) => stockItemId))];
    const active = await this.stockItems.findActiveBaseUnits(restaurantId, ids, tx);
    if (active.length !== ids.length) throw new InactiveRecipeIngredientError();

    // Unconfigured ingredients (no base unit yet) accept any unit; saving a base unit later is
    // rejected if it clashes with existing recipes (InventoryService.saveItem).
    const baseUnits = new Map(active.map(({ id, baseUnit }) => [id, baseUnit]));
    const mismatched = recipe.some(({ stockItemId, unit }) => {
      const baseUnit = baseUnits.get(stockItemId);
      return baseUnit != null && inventorySupplyMeasures[unit].baseUnit !== baseUnit;
    });
    if (mismatched) throw new IncompatibleRecipeUnitError();
  }

  /** Sets the explicit target; repeated requests leave the item and its timestamp unchanged. */
  async updateAvailability(
    restaurantId: string,
    id: string,
    isAvailable: boolean,
    tracksStock: boolean,
  ): Promise<MenuItemRecord | null> {
    return this.prisma.$transaction(async (tx) => {
      if (isAvailable) {
        const item = await tx.menuItem.findFirst({
          where: { id, restaurantId, isActive: true },
          select: { name: true, ...menuSetupSelect },
        });
        // REST-151: a dish that isn't set up stays off; the message says what is missing.
        if (item) assertOrderable(item, item.name, tracksStock);
      }
      await tx.menuItem.updateMany({
        where: { id, restaurantId, isActive: true, isAvailable: { not: isAvailable } },
        data: { isAvailable },
      });

      return tx.menuItem.findFirst({
        where: { id, restaurantId, isActive: true },
        select: menuItemSelect,
      });
    });
  }

  /** Updates only the price, using decimal arithmetic and a tenant-scoped write/read transaction. */
  async updatePrice(
    restaurantId: string,
    id: string,
    price: string,
    recordedByUserId: string,
  ): Promise<MenuItemRecord | null> {
    return this.prisma.$transaction(async (tx) => {
      const before = await this.lockItem(tx, restaurantId, id);
      if (!before?.isActive) return null;
      if (before.price.equals(price)) return before;
      await this.ensureBaseline(tx, restaurantId, before, recordedByUserId);
      const { count } = await tx.menuItem.updateMany({
        where: { id, restaurantId, isActive: true },
        data: { price: new Prisma.Decimal(price) },
      });
      if (count === 0) return null;

      const updated = await tx.menuItem.findFirstOrThrow({
        where: { id, restaurantId, isActive: true },
        select: menuItemSelect,
      });
      await this.appendRevision(tx, restaurantId, updated, recordedByUserId, 'PRICE_CHANGED');
      return updated;
    });
  }

  async history(
    restaurantId: string,
    menuItemId: string,
    skip: number,
    take: number,
  ): Promise<{ items: MenuItemRevisionRecord[]; total: number }> {
    const where = { restaurantId, menuItemId };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.menuItemRevision.findMany({
        where,
        select: revisionSelect,
        orderBy: { revision: 'desc' },
        skip,
        take,
      }),
      this.prisma.menuItemRevision.count({ where }),
    ]);
    return { items, total };
  }

  private async lockItem(
    tx: Prisma.TransactionClient,
    restaurantId: string,
    id: string,
  ): Promise<MenuItemRecord | null> {
    await tx.$queryRaw`SELECT id FROM menu_items
      WHERE id = ${id}::uuid AND restaurant_id = ${restaurantId}::uuid FOR UPDATE`;
    return tx.menuItem.findFirst({ where: { id, restaurantId }, select: menuItemSelect });
  }

  private async ensureBaseline(
    tx: Prisma.TransactionClient,
    restaurantId: string,
    item: MenuItemRecord,
    recordedByUserId: string,
  ): Promise<void> {
    const exists = await tx.menuItemRevision.findFirst({
      where: { restaurantId, menuItemId: item.id },
      select: { id: true },
    });
    if (!exists) await this.appendRevision(tx, restaurantId, item, recordedByUserId, 'BASELINE');
  }

  private async appendRevision(
    tx: Prisma.TransactionClient,
    restaurantId: string,
    item: MenuItemRecord,
    recordedByUserId: string,
    reason: MenuHistoryReason,
  ): Promise<void> {
    const previous = await tx.menuItemRevision.findFirst({
      where: { restaurantId, menuItemId: item.id },
      orderBy: { revision: 'desc' },
      select: { revision: true },
    });
    await tx.menuItemRevision.create({
      data: {
        restaurantId,
        menuItemId: item.id,
        recordedByUserId,
        revision: (previous?.revision ?? 0) + 1,
        reason,
        // History keeps the REST-151 view of the dish, whatever the package at the time.
        snapshot: toMenuItem(item, true),
      },
    });
  }

  /** The relation predicate protects the service's expected category type at write time. */
  async updateClassification(
    restaurantId: string,
    id: string,
    itemType: ServingType,
  ): Promise<MenuItemRecord | null> {
    return this.prisma.$transaction(async (tx) => {
      const { count } = await tx.menuItem.updateMany({
        where: {
          id,
          restaurantId,
          isActive: true,
          category: { restaurantId, categoryType: itemType },
        },
        data: { itemType },
      });
      if (count === 0) return null;

      return tx.menuItem.findFirst({
        where: { id, restaurantId, isActive: true },
        select: menuItemSelect,
      });
    });
  }
}
