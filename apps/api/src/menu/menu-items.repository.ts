import { Injectable } from '@nestjs/common';
import {
  type CategoryType,
  type DietType,
  inventorySupplyMeasures,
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
import { PrismaService } from '../common/database/prisma.service';
import { StockItemsRepository } from '../stock/stock-items.repository';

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
    },
    orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
  },
  recipeItems: {
    select: {
      quantity: true,
      unit: true,
      wasteBufferPct: true,
      stockItem: { select: { id: true, name: true, wasteBufferPct: true, openedAt: true } },
    },
    orderBy: { createdAt: 'asc' },
  },
} satisfies Prisma.MenuItemSelect;

export type MenuItemRecord = Prisma.MenuItemGetPayload<{ select: typeof menuItemSelect }>;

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

@Injectable()
export class MenuItemsRepository {
  constructor(
    private readonly prisma: PrismaService,
    private readonly stockItems: StockItemsRepository,
  ) {}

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
    variants: readonly MenuItemVariantInput[] = [],
  ): Promise<MenuItemRecord> {
    return this.prisma.$transaction(async (tx) => {
      await this.requireRecipeIngredients(tx, restaurantId, recipe);
      const created = await tx.menuItem.create({
        data: { restaurantId, ...item, recipeItems: { create: recipe } },
        select: { id: true },
      });
      if (variants.length) await this.replaceVariants(tx, restaurantId, created.id, variants);
      return tx.menuItem.findFirstOrThrow({ where: { id: created.id }, select: menuItemSelect });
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
      if (match) {
        kept.add(match.id);
        await tx.menuItemVariant.update({ where: { id: match.id }, data });
      } else {
        const created = await tx.menuItemVariant.create({
          data: { ...data, restaurantId, menuItemId },
          select: { id: true },
        });
        kept.add(created.id);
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
    recipe?: RecipeRow[],
    variants?: readonly MenuItemVariantInput[],
  ): Promise<MenuItemRecord | null> {
    return this.prisma.$transaction(async (tx) => {
      if (recipe) await this.requireRecipeIngredients(tx, restaurantId, recipe);
      const { count } = await tx.menuItem.updateMany({
        where: { id, restaurantId },
        // updatedAt keeps `data` non-empty for recipe-only edits (an empty update matches nothing).
        data: { ...changes, updatedAt: new Date() },
      });
      if (count === 0) return null;

      if (recipe) {
        await tx.recipeItem.deleteMany({ where: { menuItemId: id } });
        await tx.recipeItem.createMany({
          data: recipe.map((row) => ({ menuItemId: id, ...row })),
        });
      }
      if (variants) await this.replaceVariants(tx, restaurantId, id, variants);

      return tx.menuItem.findFirst({ where: { id, restaurantId }, select: menuItemSelect });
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
  ): Promise<MenuItemRecord | null> {
    return this.prisma.$transaction(async (tx) => {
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
  ): Promise<MenuItemRecord | null> {
    return this.prisma.$transaction(async (tx) => {
      const { count } = await tx.menuItem.updateMany({
        where: { id, restaurantId, isActive: true },
        data: { price: new Prisma.Decimal(price) },
      });
      if (count === 0) return null;

      return tx.menuItem.findFirst({
        where: { id, restaurantId, isActive: true },
        select: menuItemSelect,
      });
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
