import { z } from 'zod';

import { paginatedResponseSchema, paginationQuerySchema } from './common';
import { menuCustomizationsSchema } from './menu-customizations';
import { servingTypeSchema } from './serving-types';
import { inventoryBaseUnitSchema, wasteBufferPctSchema } from './inventory';
import { stockItemSchema, unitSchema } from './stock-items';

export const menuItemNameSchema = z
  .string()
  .trim()
  .min(1, 'Name is required')
  .max(255, 'Name must be 255 characters or fewer');

export const menuItemDescriptionSchema = z
  .string()
  .trim()
  .max(255, 'Description must be 255 characters or fewer');

export const MAX_MENU_ITEM_PRICE = '999999.99';

const priceSchema = z
  .number({ invalid_type_error: 'Price must be a number' })
  .min(0, 'Price cannot be negative')
  .max(Number(MAX_MENU_ITEM_PRICE), `Price cannot exceed ${MAX_MENU_ITEM_PRICE}`)
  .refine((value) => Number.isFinite(value) && Math.round(value * 100) / 100 === value, {
    message: 'Price can have at most 2 decimal places',
  });

const decimalPricePattern = /^\d{1,10}(?:\.\d{1,2})?$/;

function priceInMinorUnits(value: string): bigint {
  const [whole = '0', fraction = ''] = value.split('.');
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
}

/** The focused price-edit path keeps money as a decimal string throughout. */
export const menuItemPriceSchema = z
  .string({
    required_error: 'Price is required',
    invalid_type_error: 'Price must be a decimal string',
  })
  .trim()
  .min(1, 'Price is required')
  .regex(decimalPricePattern, 'Price must be non-negative with at most 2 decimal places')
  .refine(
    (value) =>
      !decimalPricePattern.test(value) ||
      priceInMinorUnits(value) <= priceInMinorUnits(MAX_MENU_ITEM_PRICE),
    { message: `Price cannot exceed ${MAX_MENU_ITEM_PRICE}` },
  )
  .describe(
    `Non-negative decimal string with at most 2 decimal places; maximum ${MAX_MENU_ITEM_PRICE}`,
  );

/**
 * Recipe quantities are decimal strings end to end (never JS floats): the column is
 * Decimal(12,3), so at most 9 integer digits and 3 fraction digits, and strictly positive.
 */
export const recipeQuantitySchema = z
  .string({ invalid_type_error: 'Quantity must be a decimal string' })
  .trim()
  .regex(/^\d{1,9}(\.\d{1,3})?$/, 'Quantity must be a number with up to 3 decimal places')
  .refine((value) => Number(value) > 0, 'Quantity must be greater than 0');

export const recipeRowSchema = z
  .object({
    stockItemId: z.string({ required_error: 'Ingredient is required' }).uuid('Pick an ingredient'),
    quantity: recipeQuantitySchema,
    unit: unitSchema,
    /** Buffer override for this line; null or absent inherits the ingredient's default. */
    wasteBufferPct: wasteBufferPctSchema.nullable().optional(),
  })
  .strict();

/** May be empty only for a combo (`recipeRequired: false`) or when every portion has its own. */
export const recipeSchema = z
  .array(recipeRowSchema)
  .refine(
    (rows) => new Set(rows.map((row) => row.stockItemId)).size === rows.length,
    'An ingredient can only appear once in a recipe',
  );

/** Veg / non-veg / egg marker (drawn as circle / triangle / ring, never colour alone). */
export const DIET_TYPES = ['VEG', 'NON_VEG', 'EGG'] as const;
export const dietTypeSchema = z.enum(DIET_TYPES, {
  errorMap: () => ({ message: 'Choose veg, non-veg or egg' }),
});
export const DIET_TYPE_LABELS: Record<DietType, string> = {
  VEG: 'Veg',
  NON_VEG: 'Non-veg',
  EGG: 'Egg',
};

export const recipeSourceSchema = z.enum(['MANUAL', 'AI_DRAFT']);

export const MENU_ITEM_MAX_VARIANTS = 6;
export const portionFactorSchema = z
  .string()
  .trim()
  .regex(/^\d{1,2}(?:\.\d{1,3})?$/, 'Portion factor must be a number with up to 3 decimals')
  .refine((value) => Number(value) > 0, 'Portion factor must be greater than 0');

export const menuItemVariantInputSchema = z
  .object({
    id: z.string().uuid().optional(),
    name: z
      .string()
      .trim()
      .min(1, 'Portion name is required')
      .max(50, 'Portion name must be 50 characters or fewer'),
    price: menuItemPriceSchema,
    portionFactor: portionFactorSchema.optional(),
    /**
     * REST-151: this portion's own recipe, used instead of the base recipe × `portionFactor` (e.g.
     * Paneer vs Chicken). Empty uses the base recipe; absent on an update keeps what is stored.
     */
    recipe: z.lazy(() => recipeSchema).optional(),
  })
  .strict();

export const menuItemVariantsInputSchema = z
  .array(menuItemVariantInputSchema)
  .max(MENU_ITEM_MAX_VARIANTS, `At most ${MENU_ITEM_MAX_VARIANTS} portions`)
  .refine(
    (rows) => new Set(rows.map((row) => row.name.toLowerCase())).size === rows.length,
    'Two portions have the same name',
  )
  .refine((rows) => rows.length !== 1, 'Add at least two portions, or none');

export const menuItemVariantSchema = z
  .object({
    id: z.string().uuid(),
    name: z.string(),
    price: z.string(),
    portionFactor: z.string(),
    sortOrder: z.number().int(),
    isActive: z.boolean(),
    /** Its own recipe (REST-151); empty means the base recipe × `portionFactor`. */
    recipe: z.lazy(() => z.array(recipeItemSchema)).default([]),
  })
  .strict();

export const recipeItemSchema = z
  .object({
    stockItem: stockItemSchema,
    quantity: z.string(),
    unit: unitSchema,
    /** Line override; null inherits `stockItem.wasteBufferPct`. */
    wasteBufferPct: z.string().nullable(),
  })
  .strict();

/**
 * Why a dish can't be ordered yet (REST-102): an AI-drafted recipe nobody reviewed, a required
 * recipe that is missing, or an ingredient without opening stock.
 */
export const MENU_SETUP_ISSUES = [
  'RECIPE_UNREVIEWED',
  'RECIPE_MISSING',
  'INGREDIENT_NOT_STOCKED',
] as const;
export const menuSetupIssueSchema = z.enum(MENU_SETUP_ISSUES);
export type MenuSetupIssue = z.infer<typeof menuSetupIssueSchema>;
export const MENU_SETUP_ISSUE_LABELS: Record<MenuSetupIssue, string> = {
  RECIPE_UNREVIEWED: 'Review the AI-drafted recipe',
  RECIPE_MISSING: 'Add a recipe',
  INGREDIENT_NOT_STOCKED: 'Record opening stock for every ingredient',
};

/**
 * Shared by the API (ordering guard) and the web (Needs setup badge). REST-151: every dish needs a
 * recipe so each sale deducts stock; only a combo goes without one (its parts carry the recipes).
 * A dish whose every portion has its own recipe needs no base recipe. `ingredients` lists every
 * ingredient any of its recipes uses (base, portions, add-ons), for the opening-stock check.
 *
 * REST-167: these are all stock checks, so they apply only when the restaurant's package includes
 * inventory (`tracksStock`). Without it a dish needs no recipe and is never blocked from sale.
 */
export function menuSetupIssues(
  item: {
    isCombo: boolean;
    recipeSource: 'MANUAL' | 'AI_DRAFT';
    recipeReviewedAt: string | Date | null;
    recipe: readonly unknown[];
    portionsHaveOwnRecipes?: boolean;
    ingredients: readonly { opened: boolean }[];
  },
  { tracksStock = true }: { tracksStock?: boolean } = {},
): MenuSetupIssue[] {
  if (item.isCombo || !tracksStock) return [];
  const issues: MenuSetupIssue[] = [];
  if (item.recipe.length === 0 && !item.portionsHaveOwnRecipes) issues.push('RECIPE_MISSING');
  if (item.recipeSource === 'AI_DRAFT' && item.recipeReviewedAt === null)
    issues.push('RECIPE_UNREVIEWED');
  if (item.ingredients.some((line) => !line.opened)) issues.push('INGREDIENT_NOT_STOCKED');
  return issues;
}

/** REST-151: replace every add-on's ingredients at once; an add-on left out uses none. */
export const updateAddOnRecipesRequestSchema = z
  .object({
    addOns: z
      .array(z.object({ modifierId: z.string().uuid(), recipe: recipeSchema }).strict())
      .max(200),
  })
  .strict()
  .refine(
    (value) => new Set(value.addOns.map((entry) => entry.modifierId)).size === value.addOns.length,
    'An add-on can only appear once',
  );
export type UpdateAddOnRecipesRequest = z.infer<typeof updateAddOnRecipesRequestSchema>;

export const menuItemSchema = z
  .object({
    id: z.string().uuid(),
    categoryId: z.string().uuid(),
    name: z.string(),
    description: z.string().nullable(),
    price: z.string().describe('Decimal string with 2 fraction digits'),
    itemType: servingTypeSchema,
    isAvailable: z.boolean(),
    isActive: z.boolean(),
    /** False only for a combo: its parts carry the recipes (REST-151). */
    recipeRequired: z.boolean(),
    /** Veg / non-veg marker on the guest QR menu; null shows no marker. */
    isVeg: z.boolean().nullable(),
    recipe: z.array(recipeItemSchema),
    customizations: menuCustomizationsSchema.optional(),
    dietType: dietTypeSchema.nullable(),
    variants: z.array(menuItemVariantSchema),
    /** Ingredients each add-on uses on top of the dish (REST-151), by modifier id. */
    addOnRecipes: z
      .array(
        z.object({ modifierId: z.string().uuid(), recipe: z.array(recipeItemSchema) }).strict(),
      )
      .default([]),
    recipeSource: recipeSourceSchema,
    /** Null for an AI-drafted recipe nobody has reviewed yet. */
    recipeReviewedAt: z.string().datetime().nullable(),
    /** Empty when the dish can be ordered; see `menuSetupIssues`. */
    setupIssues: z.array(menuSetupIssueSchema),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
  })
  .strict();

/** `?activeOnly=true` hides deactivated items; anything but `true`/`false` is a 400. */
const activeOnlySchema = z
  .enum(['true', 'false'])
  .default('false')
  .transform((value) => value === 'true');

export const menuItemListQuerySchema = z.object({
  categoryId: z.string().uuid('categoryId must be a UUID').optional(),
  itemType: servingTypeSchema.optional(),
  activeOnly: activeOnlySchema,
});

export const menuItemListResponseSchema = z.array(menuItemSchema);

export const menuItemSearchQuerySchema = paginationQuerySchema.extend({
  recipeStatus: z
    .enum(['ai-unreviewed'])
    .optional()
    .describe('`ai-unreviewed`: AI-drafted recipes nobody has reviewed yet'),
  q: z
    .string()
    .trim()
    .max(100, 'Search must be 100 characters or fewer')
    .optional()
    .describe('Case-insensitive match on name or description'),
  categoryId: z.string().uuid('categoryId must be a UUID').optional(),
  itemType: servingTypeSchema.optional(),
  isAvailable: z
    .enum(['true', 'false'], { invalid_type_error: 'isAvailable must be true or false' })
    .optional()
    .transform((value) => (value === undefined ? undefined : value === 'true')),
  activeOnly: activeOnlySchema,
});

export const menuItemSearchResponseSchema = paginatedResponseSchema(menuItemSchema);

export const updateMenuItemAvailabilityRequestSchema = z
  .object({
    isAvailable: z.boolean(),
  })
  .strict();

export const updateMenuItemPriceRequestSchema = z
  .object({
    price: menuItemPriceSchema,
  })
  .strict();

export const updateMenuItemClassificationRequestSchema = z
  .object({
    itemType: servingTypeSchema,
  })
  .strict();

export const createMenuItemRequestSchema = z
  .object({
    categoryId: z.string().uuid('Category is required'),
    name: menuItemNameSchema,
    description: menuItemDescriptionSchema.optional(),
    price: priceSchema,
    itemType: servingTypeSchema,
    isAvailable: z.boolean().optional().default(true),
    recipeRequired: z.boolean().optional().default(true),
    isVeg: z.boolean().nullable().optional(),
    recipe: recipeSchema,
    dietType: dietTypeSchema.nullable().optional(),
    variants: menuItemVariantsInputSchema.optional(),
  })
  .strict()
  .refine(
    (value) =>
      !value.recipeRequired || value.recipe.length > 0 || portionsHaveOwnRecipes(value.variants),
    { message: 'A recipe needs at least one ingredient', path: ['recipe'] },
  )
  .describe(
    '`recipe` may be empty only when `recipeRequired` is false (a combo) or every portion has its own recipe',
  );

/** Partial update; `recipe`, when present, fully replaces the stored recipe. */
export const updateMenuItemRequestSchema = z
  .object({
    categoryId: z.string().uuid().optional(),
    name: menuItemNameSchema.optional(),
    description: menuItemDescriptionSchema.nullable().optional(),
    price: priceSchema.optional(),
    itemType: servingTypeSchema.optional(),
    isAvailable: z.boolean().optional(),
    isActive: z.boolean().optional(),
    recipeRequired: z.boolean().optional(),
    isVeg: z.boolean().nullable().optional(),
    recipe: recipeSchema.optional(),
    dietType: dietTypeSchema.nullable().optional(),
    /** Replaces the item's portions; an empty list removes them. */
    variants: menuItemVariantsInputSchema.optional(),
    /** Marks an AI-drafted recipe as reviewed without changing it. */
    recipeReviewed: z.literal(true).optional(),
  })
  .strict()
  .refine((value) => Object.values(value).some((field) => field !== undefined), {
    message: 'At least one field is required',
  })
  .refine(
    (value) =>
      value.recipe?.length !== 0 ||
      value.recipeRequired === false ||
      portionsHaveOwnRecipes(value.variants),
    { message: 'A recipe needs at least one ingredient', path: ['recipe'] },
  )
  .describe(
    'An empty `recipe` is accepted only with `recipeRequired: false` (a combo) or when every portion has its own recipe',
  );

/** REST-151: every portion carries its own recipe, so the base recipe may stay empty. */
function portionsHaveOwnRecipes(
  variants: readonly { recipe?: readonly unknown[] | undefined }[] | undefined,
): boolean {
  return Boolean(variants?.length) && variants!.every((variant) => Boolean(variant.recipe?.length));
}

/**
 * The menu items page's side panel (REST-152): the fields it edits, as the form holds them.
 * `price` is used when `variants` is empty; the panel sends only the changed fields as an update.
 */
export const menuItemDetailsFormSchema = z.object({
  name: menuItemNameSchema,
  description: menuItemDescriptionSchema,
  categoryId: z.string().uuid('Category is required'),
  dietType: dietTypeSchema.nullable(),
  price: menuItemPriceSchema,
  variants: menuItemVariantsInputSchema,
});

export type MenuItemDetailsForm = z.infer<typeof menuItemDetailsFormSchema>;

/** One recipe line with the stock behind it (REST-152). */
export const menuItemStockLineSchema = z
  .object({
    stockItemId: z.string().uuid(),
    name: z.string(),
    /** Recipe quantity per portion, in the recipe's own unit. */
    quantity: z.string(),
    unit: unitSchema,
    /** The buffer percent the line uses: its override, else the ingredient's default. */
    bufferPct: z.string(),
    /** Amount one portion uses in the ingredient's base unit, buffer included; null without a base unit. */
    perPortion: z.string().nullable(),
    baseUnit: inventoryBaseUnitSchema.nullable(),
    /** Opening stock has been recorded. */
    opened: z.boolean(),
    /** Stock on hand in the base unit; null when the caller can't see stock. */
    currentStock: z.string().nullable(),
    /** At or below the reorder level; null when the caller can't see stock. */
    lowStock: z.boolean().nullable(),
    /** Whole portions this ingredient's stock covers; null when hidden or not computable. */
    portions: z.number().int().nullable(),
  })
  .strict();

export const menuItemStockSchema = z
  .object({
    menuItemId: z.string().uuid(),
    recipeRequired: z.boolean(),
    /** The caller holds `stock:read`; without it, stock fields are null. */
    stockVisible: z.boolean(),
    /** Whole portions the current stock can make (the lowest line); null when unknown or hidden. */
    portions: z.number().int().nullable(),
    /** The ingredient that sets `portions`. */
    limitingStockItemId: z.string().uuid().nullable(),
    lines: z.array(menuItemStockLineSchema),
  })
  .strict();

export type MenuItemStockLine = z.infer<typeof menuItemStockLineSchema>;
export type MenuItemStock = z.infer<typeof menuItemStockSchema>;

export type RecipeRow = z.infer<typeof recipeRowSchema>;
export type RecipeItem = z.infer<typeof recipeItemSchema>;
export type MenuItem = z.infer<typeof menuItemSchema>;
export type MenuItemListQuery = z.infer<typeof menuItemListQuerySchema>;
export type MenuItemListResponse = z.infer<typeof menuItemListResponseSchema>;
export type MenuItemSearchQuery = z.infer<typeof menuItemSearchQuerySchema>;
export type MenuItemSearchResponse = z.infer<typeof menuItemSearchResponseSchema>;
export type CreateMenuItemRequest = z.infer<typeof createMenuItemRequestSchema>;
export type UpdateMenuItemRequest = z.infer<typeof updateMenuItemRequestSchema>;
export type UpdateMenuItemAvailabilityRequest = z.infer<
  typeof updateMenuItemAvailabilityRequestSchema
>;
export type UpdateMenuItemPriceRequest = z.infer<typeof updateMenuItemPriceRequestSchema>;
export type UpdateMenuItemClassificationRequest = z.infer<
  typeof updateMenuItemClassificationRequestSchema
>;

/** Post-onboarding "Import from photo": reviewed rows become live items in one transaction. */
export const MENU_BULK_IMPORT_MAX_ROWS = 300;
export const bulkImportMenuItemRowSchema = z
  .object({
    category: z.string().trim().min(1, 'Category is required').max(150),
    itemType: servingTypeSchema,
    name: menuItemNameSchema,
    description: menuItemDescriptionSchema.optional(),
    price: menuItemPriceSchema,
    dietType: dietTypeSchema.nullable().optional(),
    variants: menuItemVariantsInputSchema.optional(),
  })
  .strict();
export const bulkImportMenuItemsRequestSchema = z
  .object({
    scanJobId: z.string().uuid().optional(),
    rows: z.array(bulkImportMenuItemRowSchema).min(1).max(MENU_BULK_IMPORT_MAX_ROWS),
  })
  .strict();
export const bulkImportMenuItemsResponseSchema = z
  .object({
    created: z.number().int().nonnegative(),
    categoriesCreated: z.number().int().nonnegative(),
    /** Rows left out because the live menu already has an item with that name in that category. */
    skippedDuplicates: z.array(z.object({ name: z.string(), category: z.string() }).strict()),
  })
  .strict();

export type DietType = z.infer<typeof dietTypeSchema>;
export type RecipeSource = z.infer<typeof recipeSourceSchema>;
export type MenuItemVariant = z.infer<typeof menuItemVariantSchema>;
export type MenuItemVariantInput = z.infer<typeof menuItemVariantInputSchema>;
export type BulkImportMenuItemRow = z.infer<typeof bulkImportMenuItemRowSchema>;
export type BulkImportMenuItemsRequest = z.infer<typeof bulkImportMenuItemsRequestSchema>;
export type BulkImportMenuItemsResponse = z.infer<typeof bulkImportMenuItemsResponseSchema>;
