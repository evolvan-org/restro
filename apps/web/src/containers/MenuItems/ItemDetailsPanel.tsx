'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import {
  DIET_TYPE_LABELS,
  DIET_TYPES,
  MENU_ITEM_MAX_VARIANTS,
  type MenuCategory,
  type MenuItem,
  type MenuItemDetailsForm,
  menuItemDetailsFormSchema,
  type UpdateMenuItemRequest,
} from '@rms/api-contract';
import { cn } from 'cn';
import { ChevronRight, Plus, Trash2, X } from 'lucide-react';
import { type ReactElement, type ReactNode } from 'react';
import { Controller, useFieldArray, useForm } from 'react-hook-form';
import { toast } from 'sonner';

import { DietMarker } from '@/components/AiScan/markers';
import { Button } from '@/components/ui/button';
import { Field, FieldError, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { SearchableSelect } from '@/components/ui/searchable-select';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { useUpdateMenuItem } from '@/services/api/requests/menu-items';
import { useShowMenuItemStatusModal } from '@/store/hooks/modal';

import IngredientStock from './IngredientStock';
import { blockedFromSale, choicesSummary, recipeSummary, type RecipeTone } from './menu-items-view';

type ItemDetailsPanelProps = {
  item: MenuItem;
  categories: readonly MenuCategory[];
  canWrite: boolean;
  /** The package includes inventory: show the recipe row and ingredient stock. */
  showRecipe: boolean;
  /** The availability switch is saving. */
  pending: boolean;
  onClose: () => void;
  onToggle: (item: MenuItem, isAvailable: boolean) => void;
  onOpenRecipe: () => void;
  onOpenChoices: () => void;
  onOpenHistory: () => void;
};

const RECIPE_TONE: Record<RecipeTone, string> = {
  default: 'text-foreground',
  muted: 'text-muted-foreground',
  warning: 'text-amber-800',
  ai: 'text-indigo-800',
};

function formDefaults(item: MenuItem): MenuItemDetailsForm {
  return {
    name: item.name,
    description: item.description ?? '',
    categoryId: item.categoryId,
    dietType: item.dietType ?? (item.isVeg === null ? null : item.isVeg ? 'VEG' : 'NON_VEG'),
    price: item.price,
    variants: item.variants.map((variant) => ({
      id: variant.id,
      name: variant.name,
      price: variant.price,
      portionFactor: variant.portionFactor,
    })),
  };
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** Only the fields that differ from the item as loaded. */
function changedFields(
  values: MenuItemDetailsForm,
  initial: MenuItemDetailsForm,
): UpdateMenuItemRequest {
  const input: UpdateMenuItemRequest = {};
  if (values.name !== initial.name) input.name = values.name;
  if (values.description !== initial.description) input.description = values.description || null;
  if (values.categoryId !== initial.categoryId) input.categoryId = values.categoryId;
  if (values.dietType !== initial.dietType) {
    input.dietType = values.dietType;
    // One control for both markers: egg shows as non-veg on the guest menu.
    input.isVeg = values.dietType === null ? null : values.dietType === 'VEG';
  }
  if (!same(values.variants, initial.variants)) input.variants = values.variants;
  if (values.variants.length === 0 && values.price !== initial.price) {
    input.price = Number(values.price);
  }
  return input;
}

/** Edit panel beside the item list (REST-152): availability, details, prices and the editors. */
export default function ItemDetailsPanel({
  item,
  categories,
  canWrite,
  showRecipe,
  pending,
  onClose,
  onToggle,
  onOpenRecipe,
  onOpenChoices,
  onOpenHistory,
}: ItemDetailsPanelProps): ReactElement {
  const initial = formDefaults(item);
  const form = useForm<MenuItemDetailsForm>({
    resolver: zodResolver(menuItemDetailsFormSchema),
    defaultValues: initial,
  });
  const variants = useFieldArray({ control: form.control, name: 'variants', keyName: 'key' });
  const { errors, isDirty } = form.formState;
  const { mutateAsync: updateItem, isPending: isSaving } = useUpdateMenuItem();
  const showStatus = useShowMenuItemStatusModal();
  const readOnly = !canWrite;

  const category = categories.find((c) => c.id === item.categoryId);
  // An inactive category can't be picked, but the item may still sit in one.
  const categoryOptions = categories
    .filter((c) => c.isActive || c.id === item.categoryId)
    .map((c) => ({ value: c.id, label: c.name }));
  const recipe = recipeSummary(item);
  const sizeRowError = variants.fields
    .map((_, index) => {
      const row = errors.variants?.[index];
      return row?.name?.message ?? row?.price?.message;
    })
    .find(Boolean);

  const onSubmit = form.handleSubmit(async (values) => {
    const input = changedFields(values, initial);
    if (Object.keys(input).length === 0) return;
    try {
      await updateItem({ id: item.id, input });
      form.reset(values);
      toast.success(`${values.name} saved`);
    } catch {
      // The mutation hook reports the error through useShowApiError; keep the edits.
    }
  });

  const addSize = (): void => {
    if (variants.fields.length === 0) {
      // The contract takes no sizes or at least two, so the current price becomes "Regular".
      variants.append([
        { name: 'Regular', price: form.getValues('price'), portionFactor: '1' },
        { name: '', price: '', portionFactor: '1' },
      ]);
    } else {
      variants.append({ name: '', price: '', portionFactor: '1' });
    }
  };

  const removeSize = (index: number): void => {
    if (variants.fields.length === 2) {
      // One size left is just the item's price.
      const remaining = form.getValues(`variants.${index === 0 ? 1 : 0}.price`);
      if (remaining) form.setValue('price', remaining, { shouldDirty: true });
      variants.replace([]);
      return;
    }
    variants.remove(index);
  };

  return (
    <aside aria-label="Item details" className="flex min-h-full flex-col bg-card">
      <div className="flex flex-col gap-2.5 border-b px-5 pt-3 pb-3.5">
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <p className="text-xs text-muted-foreground">
              {category?.name ?? 'Uncategorised'} ·{' '}
              {(category?.categoryType ?? item.itemType) === 'BAR' ? 'Bar' : 'Kitchen'}
            </p>
            <h2 className="mt-0.5 text-xl font-bold break-words">{item.name}</h2>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Close details"
            onClick={onClose}
          >
            <X aria-hidden />
          </Button>
        </div>
        <div className="flex items-center justify-between gap-3 rounded-lg bg-muted px-3 py-2.5">
          <div className="text-sm">
            <b>{!item.isActive ? 'Inactive' : item.isAvailable ? 'Available' : 'Sold out'}</b>
            <p className="text-xs text-muted-foreground">
              {!item.isActive
                ? 'Not on any menu. Activate it to sell it again.'
                : (blockedFromSale(item) ?? 'On POS, captain app and QR menu')}
            </p>
          </div>
          {canWrite && item.isActive && (
            <Switch
              checked={item.isAvailable}
              disabled={pending || blockedFromSale(item) !== null}
              aria-label={`${item.name} available`}
              onCheckedChange={(next) => onToggle(item, next)}
            />
          )}
          {canWrite && !item.isActive && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="bg-card"
              onClick={() => showStatus(item, 'activate')}
            >
              Activate
            </Button>
          )}
        </div>
      </div>

      <form
        onSubmit={onSubmit}
        noValidate
        aria-label={`Edit ${item.name}`}
        className="flex flex-1 flex-col"
      >
        <fieldset disabled={readOnly} className="flex flex-col gap-4 px-5 py-4">
          <Field data-invalid={Boolean(errors.name)}>
            <FieldLabel htmlFor="panel-item-name">Name</FieldLabel>
            <Input
              id="panel-item-name"
              autoComplete="off"
              aria-invalid={Boolean(errors.name)}
              {...form.register('name')}
            />
            <FieldError>{errors.name?.message}</FieldError>
          </Field>

          <Field data-invalid={Boolean(errors.description)}>
            <FieldLabel htmlFor="panel-item-description">Description</FieldLabel>
            <Textarea
              id="panel-item-description"
              rows={2}
              aria-invalid={Boolean(errors.description)}
              {...form.register('description')}
            />
            <FieldError>{errors.description?.message}</FieldError>
          </Field>

          <Field data-invalid={Boolean(errors.categoryId)}>
            <FieldLabel htmlFor="panel-item-category">Category</FieldLabel>
            <Controller
              control={form.control}
              name="categoryId"
              render={({ field }) => (
                <SearchableSelect
                  id="panel-item-category"
                  placeholder="Search or select a category"
                  value={field.value}
                  onChange={field.onChange}
                  disabled={readOnly}
                  aria-invalid={Boolean(errors.categoryId)}
                  options={categoryOptions}
                />
              )}
            />
            <FieldError>{errors.categoryId?.message}</FieldError>
          </Field>

          <div className="flex flex-col gap-1.5">
            <span id="panel-item-diet" className="text-sm font-medium">
              Diet
            </span>
            <Controller
              control={form.control}
              name="dietType"
              render={({ field }) => (
                <div role="group" aria-labelledby="panel-item-diet" className="flex gap-1.5">
                  {DIET_TYPES.map((diet) => {
                    const pressed = field.value === diet;
                    return (
                      <button
                        key={diet}
                        type="button"
                        aria-pressed={pressed}
                        onClick={() => field.onChange(pressed ? null : diet)}
                        className={cn(
                          'inline-flex min-h-[38px] flex-1 items-center justify-center gap-1.5 rounded-md border text-[13px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-60',
                          pressed ? 'border-primary bg-accent' : 'bg-card hover:bg-muted',
                        )}
                      >
                        <DietMarker diet={diet} showLabel={false} size={14} />
                        {DIET_TYPE_LABELS[diet]}
                      </button>
                    );
                  })}
                </div>
              )}
            />
          </div>

          <fieldset className="flex flex-col gap-1.5">
            <legend className="mb-1.5 text-sm font-medium">Prices</legend>
            <div className="divide-y overflow-hidden rounded-lg border">
              {variants.fields.length === 0 ? (
                <div className="flex items-center gap-2.5 px-3 py-2">
                  <span className="flex-1 text-sm">Regular</span>
                  <Input
                    aria-label="Price"
                    inputMode="decimal"
                    autoComplete="off"
                    className="w-28 text-right"
                    aria-invalid={Boolean(errors.price)}
                    {...form.register('price')}
                  />
                </div>
              ) : (
                variants.fields.map((variant, index) => (
                  <div key={variant.key} className="flex items-center gap-2 px-3 py-2">
                    <Input
                      aria-label={`Size ${index + 1} name`}
                      placeholder="Size name"
                      autoComplete="off"
                      className="min-w-0 flex-1"
                      aria-invalid={Boolean(errors.variants?.[index]?.name)}
                      {...form.register(`variants.${index}.name`)}
                    />
                    <Input
                      aria-label={`Size ${index + 1} price`}
                      placeholder="Price"
                      inputMode="decimal"
                      autoComplete="off"
                      className="w-24 text-right"
                      aria-invalid={Boolean(errors.variants?.[index]?.price)}
                      {...form.register(`variants.${index}.price`)}
                    />
                    {canWrite && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`Remove size ${index + 1}`}
                        onClick={() => removeSize(index)}
                      >
                        <Trash2 aria-hidden />
                      </Button>
                    )}
                  </div>
                ))
              )}
            </div>
            <FieldError>
              {errors.price?.message ??
                errors.variants?.root?.message ??
                errors.variants?.message ??
                sizeRowError}
            </FieldError>
            {canWrite && (
              <Button
                type="button"
                variant="link"
                className="h-auto self-start p-0"
                disabled={variants.fields.length >= MENU_ITEM_MAX_VARIANTS}
                onClick={addSize}
              >
                <Plus aria-hidden />
                Add a size
              </Button>
            )}
          </fieldset>
        </fieldset>

        {showRecipe && <IngredientStock itemId={item.id} />}

        {canWrite && (
          <div className="mx-5 mb-4 divide-y overflow-hidden rounded-lg border">
            {showRecipe && (
              <EditorRow label="Recipe" onClick={onOpenRecipe}>
                <span className={cn('font-medium', RECIPE_TONE[recipe.tone])}>{recipe.text}</span>
              </EditorRow>
            )}
            {item.isActive && (
              <EditorRow label="Choices" onClick={onOpenChoices}>
                {choicesSummary(item)}
              </EditorRow>
            )}
            <EditorRow label="History" onClick={onOpenHistory}>
              View changes
            </EditorRow>
          </div>
        )}

        {canWrite && (
          <div className="sticky bottom-0 mt-auto flex flex-col gap-1.5 border-t bg-card px-5 pt-3 pb-3">
            <Button type="submit" className="min-h-11 w-full" disabled={!isDirty || isSaving}>
              {isSaving ? 'Saving…' : 'Save changes'}
            </Button>
            {item.isActive && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="self-center text-destructive hover:text-destructive"
                onClick={() => showStatus(item, 'deactivate')}
              >
                Deactivate item
              </Button>
            )}
          </div>
        )}
      </form>
    </aside>
  );
}

function EditorRow({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: ReactNode;
}): ReactElement {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex min-h-12 w-full items-center gap-3 bg-card px-3 text-left text-sm hover:bg-muted"
    >
      <span className="w-[72px] flex-none text-muted-foreground">{label}</span>
      <span className="min-w-0 flex-1 truncate">{children}</span>
      <ChevronRight className="size-4 flex-none text-muted-foreground" aria-hidden />
    </button>
  );
}
