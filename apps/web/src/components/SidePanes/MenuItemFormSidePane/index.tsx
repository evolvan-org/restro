'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import {
  type CategoryType,
  type CreateMenuItemRequest,
  createMenuItemRequestSchema,
  DIET_TYPE_LABELS,
  DIET_TYPES,
  MENU_ITEM_MAX_VARIANTS,
  type MenuItem,
  type Unit,
} from '@rms/api-contract';
import { Plus, Sparkles, Trash2 } from 'lucide-react';
import { type ReactElement, useEffect } from 'react';
import { Controller, useFieldArray, useForm } from 'react-hook-form';

import { Button } from '@/components/ui/button';
import { ContextualHelp } from '@/components/ui/contextual-help';
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import { SearchableSelect } from '@/components/ui/searchable-select';
import { SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Textarea } from '@/components/ui/textarea';
import { useMenuCategories } from '@/services/api/requests/menu-categories';
import {
  useCreateMenuItem,
  useStockItems,
  useUpdateMenuItem,
} from '@/services/api/requests/menu-items';
import { useHideSidePane } from '@/store/hooks/sidepane';

export type MenuItemFormSidePaneProps = {
  item?: MenuItem;
  onCancel?: () => void;
};

const FORM_ID = 'menu-item-form';

const ITEM_TYPE_OPTIONS: { value: CategoryType; label: string }[] = [
  { value: 'FOOD', label: 'Food' },
  { value: 'BAR', label: 'Bar' },
];

const UNIT_OPTIONS: { value: Unit; label: string }[] = [
  { value: 'G', label: 'g' },
  { value: 'KG', label: 'kg' },
  { value: 'ML', label: 'ml' },
  { value: 'L', label: 'l' },
  { value: 'UNIT', label: 'unit' },
];

const EMPTY_ROW = { stockItemId: '', quantity: '', unit: 'G' as Unit };

export default function MenuItemFormSidePane({
  item,
  onCancel,
}: MenuItemFormSidePaneProps): ReactElement {
  const {
    mutateAsync: createItem,
    isPending: isCreating,
    isSuccess: isCreated,
  } = useCreateMenuItem();
  const {
    mutateAsync: updateItem,
    isPending: isUpdating,
    isSuccess: isUpdated,
  } = useUpdateMenuItem();
  const hideSidePane = useHideSidePane();
  const categories = useMenuCategories(true);
  const stockItems = useStockItems(true);

  const form = useForm<CreateMenuItemRequest>({
    resolver: zodResolver(createMenuItemRequestSchema),
    defaultValues: item
      ? {
          categoryId: item.categoryId,
          name: item.name,
          description: item.description ?? '',
          price: Number(item.price),
          itemType: item.itemType,
          isAvailable: item.isAvailable,
          recipeRequired: item.recipeRequired,
          dietType: item.dietType ?? (item.isVeg === null ? null : item.isVeg ? 'VEG' : 'NON_VEG'),
          variants: item.variants.map((variant) => ({
            id: variant.id,
            name: variant.name,
            price: variant.price,
            portionFactor: variant.portionFactor,
          })),
          isVeg: item.isVeg,
          // Items imported during setup have no recipe yet; start one so the owner can add it.
          recipe:
            item.recipe.length || !item.recipeRequired
              ? item.recipe.map((row) => ({
                  stockItemId: row.stockItem.id,
                  quantity: row.quantity,
                  unit: row.unit,
                  wasteBufferPct: row.wasteBufferPct,
                }))
              : [{ ...EMPTY_ROW }],
        }
      : {
          categoryId: '',
          name: '',
          description: '',
          itemType: 'FOOD',
          isAvailable: true,
          recipeRequired: true,
          dietType: null,
          variants: [],
          isVeg: null,
          recipe: [{ ...EMPTY_ROW }],
        },
  });
  const variants = useFieldArray({ control: form.control, name: 'variants' });
  const { errors } = form.formState;
  const recipe = useFieldArray({ control: form.control, name: 'recipe' });
  const priceField = form.register('price', {
    setValueAs: (value: string | number) => (value === '' ? undefined : Number(value)),
  });

  useEffect(() => {
    if (isCreated || isUpdated) hideSidePane();
  }, [isCreated, isUpdated, hideSidePane]);

  const onSubmit = form.handleSubmit(async (values) => {
    const input = { ...values, description: values.description || undefined };
    try {
      if (item) {
        await updateItem({
          id: item.id,
          input: { ...input, description: values.description || null },
        });
      } else {
        await createItem(input);
      }
    } catch {
      // The mutation hook reports the error through useShowApiError; keep the form open.
    }
  });

  const isSaving = isCreating || isUpdating;
  // A soft-deleted-from-master or inactive category can't be picked, but an edited item may still sit in one.
  const categoryOptions = (categories.data ?? []).filter(
    (category) => category.isActive || category.id === item?.categoryId,
  );
  const stockOptions = (stockItems.data ?? []).map((stock) => ({
    value: stock.id,
    label: stock.name,
  }));
  const defaultBuffer = new Map(
    (stockItems.data ?? []).map((stock) => [stock.id, stock.wasteBufferPct]),
  );
  const unopened = new Set(
    (stockItems.data ?? []).filter((stock) => !stock.opened).map((stock) => stock.id),
  );
  const rows = form.watch('recipe');
  const pickedIds = new Set(rows.map((row) => row.stockItemId));
  const recipeRequired = form.watch('recipeRequired');
  const recipeError = errors.recipe?.root?.message ?? errors.recipe?.message;

  return (
    <>
      <SheetHeader>
        <SheetTitle>{item ? 'Edit menu item' : 'Add menu item'}</SheetTitle>
        <SheetDescription>
          A recipe built from your ingredient list lets stock go down as the item sells. Saving does
          not change stock.
        </SheetDescription>
      </SheetHeader>

      <form
        id={FORM_ID}
        onSubmit={onSubmit}
        noValidate
        className="flex-1 overflow-y-auto px-4 pb-48"
      >
        <FieldGroup>
          <Field data-invalid={Boolean(errors.name)}>
            <FieldLabel htmlFor="item-name">Name</FieldLabel>
            <Input
              id="item-name"
              autoComplete="off"
              aria-invalid={Boolean(errors.name)}
              {...form.register('name')}
            />
            <FieldError>{errors.name?.message}</FieldError>
          </Field>

          <Field data-invalid={Boolean(errors.categoryId)}>
            <FieldLabel htmlFor="item-category">Category</FieldLabel>
            <Controller
              control={form.control}
              name="categoryId"
              render={({ field }) => (
                <SearchableSelect
                  id="item-category"
                  placeholder="Search or select a category"
                  value={field.value}
                  onChange={field.onChange}
                  aria-invalid={Boolean(errors.categoryId)}
                  options={categoryOptions.map((category) => ({
                    value: category.id,
                    label: category.name,
                  }))}
                />
              )}
            />
            <FieldError>{errors.categoryId?.message}</FieldError>
          </Field>

          <Field data-invalid={Boolean(errors.description)}>
            <FieldLabel htmlFor="item-description">Description</FieldLabel>
            <Textarea
              id="item-description"
              rows={2}
              aria-invalid={Boolean(errors.description)}
              {...form.register('description')}
            />
            <FieldError>{errors.description?.message}</FieldError>
          </Field>

          <div className="grid grid-cols-2 gap-4">
            <Field data-invalid={Boolean(errors.price)}>
              <FieldLabel htmlFor="item-price">Price</FieldLabel>
              <Input
                id="item-price"
                type="text"
                inputMode="decimal"
                aria-invalid={Boolean(errors.price)}
                {...priceField}
              />
              <FieldError>{errors.price?.message}</FieldError>
            </Field>

            <Field data-invalid={Boolean(errors.itemType)}>
              <FieldLabel htmlFor="item-type">Type</FieldLabel>
              <NativeSelect
                id="item-type"
                aria-invalid={Boolean(errors.itemType)}
                {...form.register('itemType')}
              >
                {ITEM_TYPE_OPTIONS.map(({ value, label }) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </NativeSelect>
              <FieldError>{errors.itemType?.message}</FieldError>
            </Field>
          </div>

          <Field data-invalid={Boolean(errors.dietType)}>
            <FieldLabel htmlFor="item-diet">Veg / non-veg / egg</FieldLabel>
            <Controller
              control={form.control}
              name="dietType"
              render={({ field }) => (
                <NativeSelect
                  id="item-diet"
                  value={field.value ?? ''}
                  onChange={(event) => {
                    const diet = (event.target.value || null) as typeof field.value;
                    field.onChange(diet);
                    // One control for both markers: egg shows as non-veg on the guest menu.
                    form.setValue('isVeg', diet === null ? null : diet === 'VEG', {
                      shouldDirty: true,
                    });
                  }}
                >
                  <option value="">Not marked</option>
                  {DIET_TYPES.map((diet) => (
                    <option key={diet} value={diet}>
                      {DIET_TYPE_LABELS[diet]}
                    </option>
                  ))}
                </NativeSelect>
              )}
            />
            <span className="text-xs text-muted-foreground">
              Shown as the green / red marker on the guest QR menu (egg shows as non-veg).
            </span>
          </Field>

          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">
              Portions (optional){' '}
              <ContextualHelp topic="Portion recipe factor" besideLabel>
                {
                  'The factor scales recipe ingredient quantities for the selected portion. A factor of 0.5 uses half the recipe quantity.'
                }
              </ContextualHelp>
            </legend>
            <p className="text-xs text-muted-foreground">
              Half / Full prices. Captains pick a portion when ordering; the recipe is scaled by the
              factor (Half = 0.5).
            </p>
            {variants.fields.map((variant, index) => (
              <div
                key={variant.id}
                className="grid grid-cols-[1fr_90px_80px_auto] items-start gap-2"
              >
                <Input
                  aria-label={`Portion ${index + 1} name`}
                  placeholder="Half"
                  {...form.register(`variants.${index}.name`)}
                />
                <Input
                  aria-label={`Portion ${index + 1} price`}
                  inputMode="decimal"
                  placeholder="Price"
                  {...form.register(`variants.${index}.price`)}
                />
                <Input
                  aria-label={`Portion ${index + 1} recipe factor`}
                  inputMode="decimal"
                  placeholder="Factor"
                  {...form.register(`variants.${index}.portionFactor`, {
                    setValueAs: (value: string) => (value === '' ? undefined : value),
                  })}
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={`Remove portion ${index + 1}`}
                  onClick={() => variants.remove(index)}
                >
                  <Trash2 aria-hidden />
                </Button>
              </div>
            ))}
            <FieldError>{errors.variants?.root?.message ?? errors.variants?.message}</FieldError>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={variants.fields.length >= MENU_ITEM_MAX_VARIANTS}
              onClick={() =>
                variants.fields.length === 0
                  ? variants.append([
                      { name: 'Half', price: '', portionFactor: '0.5' },
                      {
                        name: 'Full',
                        price: String(form.getValues('price') ?? ''),
                        portionFactor: '1',
                      },
                    ])
                  : variants.append({ name: '', price: '', portionFactor: '1' })
              }
            >
              <Plus aria-hidden />
              {variants.fields.length === 0 ? 'Add Half / Full' : 'Add portion'}
            </Button>
          </fieldset>

          {item?.recipeSource === 'AI_DRAFT' && !item.recipeReviewedAt && (
            <p className="flex items-start gap-2 rounded-md border border-indigo-200 bg-indigo-50 p-3 text-sm text-indigo-950">
              <Sparkles className="mt-0.5 size-4 flex-none" aria-hidden />
              This recipe is an AI draft nobody has reviewed yet. Check the quantities; saving marks
              it as reviewed.
            </p>
          )}

          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" {...form.register('isAvailable')} />
            Available for ordering
          </label>

          <Controller
            control={form.control}
            name="recipeRequired"
            render={({ field }) => (
              <label className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={!field.value}
                  onChange={(event) => {
                    const notNeeded = event.target.checked;
                    field.onChange(!notNeeded);
                    // "No recipe needed" means nothing is deducted, so the recipe goes with it.
                    recipe.replace(notNeeded ? [] : [{ ...EMPTY_ROW }]);
                  }}
                />
                <span>
                  No recipe needed
                  <span className="block text-muted-foreground">
                    For items sold as bought, like bottled drinks. Stock isn&apos;t tracked for
                    them.
                  </span>
                </span>
              </label>
            )}
          />

          <fieldset className="space-y-3" hidden={!recipeRequired}>
            <div className="flex items-center justify-between">
              <legend className="text-sm font-medium">Recipe</legend>
              <Button
                type="button"
                variant="outline"
                size="sm"
                aria-label="Add ingredient"
                onClick={() => recipe.append({ ...EMPTY_ROW })}
              >
                <Plus aria-hidden />
                Add ingredient
              </Button>
            </div>
            <FieldDescription>
              Ingredients come from the stock list only. Buffer % is the prep waste each line allows
              (blank uses the ingredient&apos;s default); waste inside it is logged as In buffer.
            </FieldDescription>

            {recipe.fields.map((field, index) => {
              const rowErrors = errors.recipe?.[index];
              return (
                <div key={field.id} className="space-y-2 rounded-md border bg-muted/30 p-3">
                  <Controller
                    control={form.control}
                    name={`recipe.${index}.stockItemId`}
                    render={({ field: stockField }) => (
                      <SearchableSelect
                        aria-label={`Ingredient ${index + 1}`}
                        placeholder="Search ingredient…"
                        value={stockField.value}
                        onChange={stockField.onChange}
                        aria-invalid={Boolean(rowErrors?.stockItemId)}
                        options={stockOptions.filter(
                          (option) =>
                            option.value === stockField.value || !pickedIds.has(option.value),
                        )}
                      />
                    )}
                  />
                  <div className="grid grid-cols-[1fr_5rem_5.5rem_auto] items-start gap-2">
                    <Input
                      aria-label={`Quantity ${index + 1}`}
                      inputMode="decimal"
                      placeholder="Quantity"
                      autoComplete="off"
                      aria-invalid={Boolean(rowErrors?.quantity)}
                      {...form.register(`recipe.${index}.quantity`)}
                    />
                    <NativeSelect
                      aria-label={`Unit ${index + 1}`}
                      {...form.register(`recipe.${index}.unit`)}
                    >
                      {UNIT_OPTIONS.map(({ value, label }) => (
                        <option key={value} value={value}>
                          {label}
                        </option>
                      ))}
                    </NativeSelect>
                    <label className="relative block">
                      <span className="sr-only">Buffer percent {index + 1}</span>
                      <Input
                        inputMode="decimal"
                        autoComplete="off"
                        className="pr-6"
                        placeholder={Number(
                          defaultBuffer.get(rows[index]?.stockItemId ?? '') ?? 0,
                        ).toString()}
                        aria-invalid={Boolean(rowErrors?.wasteBufferPct)}
                        {...form.register(`recipe.${index}.wasteBufferPct`, {
                          setValueAs: (value: string | null | undefined) =>
                            value === '' || value === undefined || value === null
                              ? null
                              : String(value),
                        })}
                      />
                      <span className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 text-xs text-muted-foreground">
                        %
                      </span>
                    </label>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`Remove ingredient ${index + 1}`}
                      disabled={recipe.fields.length === 1}
                      onClick={() => recipe.remove(index)}
                    >
                      <Trash2 aria-hidden />
                    </Button>
                  </div>
                  <BufferHint
                    quantity={rows[index]?.quantity ?? ''}
                    unit={rows[index]?.unit ?? 'G'}
                    override={rows[index]?.wasteBufferPct ?? null}
                    fallback={defaultBuffer.get(rows[index]?.stockItemId ?? '') ?? null}
                    unopened={unopened.has(rows[index]?.stockItemId ?? '')}
                  />
                  <FieldError>
                    {rowErrors?.stockItemId?.message ??
                      rowErrors?.quantity?.message ??
                      rowErrors?.unit?.message ??
                      rowErrors?.wasteBufferPct?.message}
                  </FieldError>
                </div>
              );
            })}
            <FieldError>{recipeError}</FieldError>
          </fieldset>
        </FieldGroup>
      </form>

      <SheetFooter>
        <Button type="submit" form={FORM_ID} disabled={isSaving}>
          {isSaving ? 'Saving…' : item ? 'Save changes' : 'Create item'}
        </Button>
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
      </SheetFooter>
    </>
  );
}

const UNIT_SHORT: Record<Unit, string> = { G: 'g', KG: 'kg', ML: 'ml', L: 'l', UNIT: 'unit' };

/** "Buffer 5% (default) · allows 9 g per portion" under a recipe line (REST-102). */
function BufferHint({
  quantity,
  unit,
  override,
  fallback,
  unopened,
}: {
  quantity: string;
  unit: Unit;
  override: string | null;
  fallback: string | null;
  unopened: boolean;
}): ReactElement | null {
  const percent = Number(override ?? fallback ?? 0);
  const amount = Number(quantity);
  const allowance = Number.isFinite(amount) && amount > 0 ? (amount * percent) / 100 : null;
  return (
    <p className="text-xs text-muted-foreground">
      Buffer {percent}% {override === null ? '(default)' : '(edited)'}
      {allowance !== null &&
        percent > 0 &&
        ` · allows ${Number(allowance.toFixed(3))} ${UNIT_SHORT[unit]} per portion`}
      {unopened && (
        <span className="block text-amber-800">
          No opening stock yet: this dish can&apos;t be ordered until it&apos;s recorded in
          Inventory.
        </span>
      )}
    </p>
  );
}
