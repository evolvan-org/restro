import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type {
  CreateMenuItemRequest,
  DietType,
  MenuItem,
  MenuItemListQuery,
  MenuItemSearchQuery,
  MenuItemSearchResponse,
  UpdateMenuItemAvailabilityRequest,
  UpdateMenuItemClassificationRequest,
  UpdateMenuItemPriceRequest,
  UpdateMenuItemRequest,
} from '@rms/api-contract';
import { menuSetupIssues } from '@rms/api-contract';
import { buildPageMeta } from '@rms/shared';

import type { Actor } from '../common/auth/authenticated-request';
import {
  InactiveRecipeIngredientError,
  IncompatibleRecipeUnitError,
  type MenuItemRecord,
  MenuItemsRepository,
} from './menu-items.repository';

const NAME_IN_USE_MESSAGE = 'A menu item with this name already exists in the category';

@Injectable()
export class MenuItemsService {
  constructor(private readonly repository: MenuItemsRepository) {}

  async list(actor: Actor, query: MenuItemListQuery): Promise<MenuItem[]> {
    const items = await this.repository.findAll(
      actor.restaurantId,
      query.activeOnly,
      query.categoryId,
      query.itemType,
    );
    return items.map(toMenuItem);
  }

  async search(actor: Actor, query: MenuItemSearchQuery): Promise<MenuItemSearchResponse> {
    const { page, pageSize, q, categoryId, itemType, isAvailable, activeOnly, recipeStatus } =
      query;
    const { items, total } = await this.repository.findSearchPage(actor.restaurantId, {
      q,
      categoryId,
      itemType,
      isAvailable,
      activeOnly,
      recipeStatus,
      skip: (page - 1) * pageSize,
      take: pageSize,
    });
    return { data: items.map(toMenuItem), meta: buildPageMeta(page, pageSize, total) };
  }

  async create(actor: Actor, input: CreateMenuItemRequest): Promise<MenuItem> {
    const { restaurantId } = actor;
    await this.assertCategoryExists(restaurantId, input.categoryId);
    await this.assertNameAvailable(restaurantId, input.categoryId, input.name);

    const { recipe, variants, ...fields } = input;
    const created = await this.repository
      .create(restaurantId, withVegMarkers(withVariantPrice(fields, variants)), recipe, variants)
      .catch(translateRecipeError);
    return toMenuItem(created);
  }

  async update(actor: Actor, id: string, input: UpdateMenuItemRequest): Promise<MenuItem> {
    const { restaurantId } = actor;
    const existing = await this.repository.findById(restaurantId, id);
    if (!existing) throw new NotFoundException('Menu item not found');

    const categoryId = input.categoryId ?? existing.categoryId;
    const name = input.name ?? existing.name;
    if (input.categoryId !== undefined && input.categoryId !== existing.categoryId) {
      await this.assertCategoryExists(restaurantId, input.categoryId);
    }
    if (categoryId !== existing.categoryId || name.toLowerCase() !== existing.name.toLowerCase()) {
      await this.assertNameAvailable(restaurantId, categoryId, name, id);
    }

    const { recipe, variants, recipeReviewed, ...fields } = input;
    // Editing a recipe (or confirming it) is a review of an AI draft.
    const reviewed = recipe !== undefined || recipeReviewed ? { recipeReviewedAt: new Date() } : {};
    const updated = await this.repository
      .update(
        restaurantId,
        id,
        { ...withVegMarkers(withVariantPrice(fields, variants), existing), ...reviewed },
        recipe,
        variants,
      )
      .catch(translateRecipeError);
    if (!updated) throw new NotFoundException('Menu item not found');
    return toMenuItem(updated);
  }

  async updateAvailability(
    actor: Actor,
    id: string,
    input: UpdateMenuItemAvailabilityRequest,
  ): Promise<MenuItem> {
    const updated = await this.repository.updateAvailability(
      actor.restaurantId,
      id,
      input.isAvailable,
    );
    if (!updated) throw new NotFoundException('Menu item not found');
    return toMenuItem(updated);
  }

  async updatePrice(
    actor: Actor,
    id: string,
    input: UpdateMenuItemPriceRequest,
  ): Promise<MenuItem> {
    const updated = await this.repository.updatePrice(actor.restaurantId, id, input.price);
    if (!updated) throw new NotFoundException('Menu item not found');
    return toMenuItem(updated);
  }

  async updateClassification(
    actor: Actor,
    id: string,
    input: UpdateMenuItemClassificationRequest,
  ): Promise<MenuItem> {
    const existing = await this.repository.findById(actor.restaurantId, id);
    // Inactive items are read-only until reactivated.
    if (!existing?.isActive) throw new NotFoundException('Menu item not found');
    const category = await this.repository.findCategory(actor.restaurantId, existing.categoryId);
    if (!category) throw new NotFoundException('Menu category not found');
    if (input.itemType !== category.categoryType) {
      throw new BadRequestException('Item classification must match its category classification');
    }
    const updated = await this.repository.updateClassification(
      actor.restaurantId,
      id,
      input.itemType,
    );
    if (!updated) {
      if (!(await this.repository.findById(actor.restaurantId, id))) {
        throw new NotFoundException('Menu item not found');
      }
      throw new ConflictException(
        'The item or category changed. Refresh before updating classification.',
      );
    }
    return toMenuItem(updated);
  }

  private async assertCategoryExists(restaurantId: string, categoryId: string): Promise<void> {
    if (!(await this.repository.categoryExists(restaurantId, categoryId))) {
      throw new NotFoundException('Menu category not found');
    }
  }

  private async assertNameAvailable(
    restaurantId: string,
    categoryId: string,
    name: string,
    excludeItemId?: string,
  ): Promise<void> {
    if (await this.repository.isNameTaken(restaurantId, categoryId, name, excludeItemId)) {
      throw new ConflictException(NAME_IN_USE_MESSAGE);
    }
  }
}

function translateRecipeError(error: unknown): never {
  if (error instanceof InactiveRecipeIngredientError) {
    throw new BadRequestException('Recipe contains an ingredient that is not in the stock list');
  }
  if (error instanceof IncompatibleRecipeUnitError) {
    throw new BadRequestException(
      "A recipe unit doesn't measure the same quantity as its ingredient's base unit",
    );
  }
  throw error;
}

/**
 * Keeps the two veg markers in step: the veg / non-veg / egg type (REST-89) and the guest menu's
 * veg flag (REST-88). Whichever the caller sends decides the other; egg counts as non-veg.
 */
export function withVegMarkers<T extends { dietType?: DietType | null; isVeg?: boolean | null }>(
  fields: T,
  current?: { dietType: DietType | null },
): T {
  if (fields.dietType !== undefined && fields.isVeg === undefined) {
    return { ...fields, isVeg: fields.dietType === null ? null : fields.dietType === 'VEG' };
  }
  if (fields.isVeg !== undefined && fields.dietType === undefined) {
    const keepEgg = fields.isVeg === false && current?.dietType === 'EGG';
    return {
      ...fields,
      dietType: fields.isVeg === null ? null : fields.isVeg ? 'VEG' : keepEgg ? 'EGG' : 'NON_VEG',
    };
  }
  return fields;
}

/** An item with portions shows its most expensive portion as its own price. */
function withVariantPrice<T extends { price?: number }>(
  fields: T,
  variants: readonly { price: string }[] | undefined,
): T {
  if (!variants?.length) return fields;
  return { ...fields, price: Math.max(...variants.map((variant) => Number(variant.price))) };
}

export function toMenuItem(record: MenuItemRecord): MenuItem {
  const { recipeItems, variants, price, createdAt, updatedAt, recipeReviewedAt, ...rest } = record;
  const recipe = recipeItems.map((row) => ({
    stockItem: {
      id: row.stockItem.id,
      name: row.stockItem.name,
      wasteBufferPct: row.stockItem.wasteBufferPct.toFixed(),
      opened: row.stockItem.openedAt !== null,
    },
    quantity: row.quantity.toFixed(3),
    unit: row.unit,
    wasteBufferPct: row.wasteBufferPct?.toFixed() ?? null,
  }));
  return {
    ...rest,
    price: price.toFixed(2),
    variants: variants.map((variant) => ({
      ...variant,
      price: variant.price.toFixed(2),
      portionFactor: variant.portionFactor.toFixed(3).replace(/\.?0+$/, ''),
    })),
    recipeReviewedAt: recipeReviewedAt?.toISOString() ?? null,
    recipe,
    setupIssues: menuSetupIssues({ ...rest, recipeReviewedAt, recipe }),
    createdAt: createdAt.toISOString(),
    updatedAt: updatedAt.toISOString(),
  };
}
