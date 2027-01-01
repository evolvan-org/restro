'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import {
  type MenuCustomizations,
  menuCustomizationsSchema,
  type MenuItem,
} from '@rms/api-contract';
import { Feature } from '@rms/entitlements';
import { type ReactElement, useEffect, useState } from 'react';
import {
  type Control,
  useFieldArray,
  useForm,
  type UseFormRegister,
  useWatch,
} from 'react-hook-form';

import { Button } from '@/components/ui/button';
import { ContextualHelp } from '@/components/ui/contextual-help';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { SearchableSelect } from '@/components/ui/searchable-select';
import { TomSelect } from '@/components/ui/tom-select';
import useShowApiError from '@/hooks/api/useShowApiError';
import useFeatures from '@/hooks/auth/useFeatures';
import {
  useConfigureMenuItem,
  useMenuCustomizationOptions,
  useStockItems,
  useUpdateAddOnRecipes,
} from '@/services/api/requests/menu-items';

import { getMenuCustomizationDefaults } from './mappers';

type Props = { item: MenuItem; onClose: () => void };
type Unit = 'G' | 'KG' | 'ML' | 'L' | 'UNIT';
type AddOnRow = { stockItemId: string; quantity: string; unit: Unit };
/** modifier id → the ingredients that add-on uses (REST-151). */
type AddOnRecipes = Record<string, AddOnRow[]>;
type StockOption = { value: string; label: string };

const UNITS: { value: Unit; label: string }[] = [
  { value: 'G', label: 'g' },
  { value: 'KG', label: 'kg' },
  { value: 'ML', label: 'ml' },
  { value: 'L', label: 'L' },
  { value: 'UNIT', label: 'unit' },
];

type GroupProps = {
  index: number;
  control: Control<MenuCustomizations>;
  register: UseFormRegister<MenuCustomizations>;
  disabled: boolean;
  addOns: AddOnRecipes;
  onAddOn: (modifierId: string, rows: AddOnRow[]) => void;
  stockOptions: StockOption[];
  /** The package includes inventory, so add-ons can carry ingredients (REST-167). */
  showIngredients: boolean;
};

/**
 * What an add-on takes from stock on top of the dish (REST-151), e.g. Extra cheese = 30 g cheese.
 * Left empty, the add-on uses no ingredients.
 */
function AddOnIngredients({
  label,
  rows,
  onChange,
  stockOptions,
  disabled,
}: {
  label: string;
  rows: AddOnRow[];
  onChange: (rows: AddOnRow[]) => void;
  stockOptions: StockOption[];
  disabled: boolean;
}): ReactElement {
  const set = (index: number, patch: Partial<AddOnRow>): void =>
    onChange(rows.map((row, at) => (at === index ? { ...row, ...patch } : row)));
  return (
    <div className="space-y-2">
      <p className="text-sm">
        Ingredients used{' '}
        <span className="text-muted-foreground">
          (optional, taken from stock on top of the dish)
        </span>
      </p>
      {rows.map((row, index) => (
        <div key={index} className="grid grid-cols-[1fr_5rem_5rem_auto] items-start gap-2">
          <SearchableSelect
            aria-label={`${label} ingredient ${index + 1}`}
            placeholder="Ingredient…"
            value={row.stockItemId}
            onChange={(stockItemId) => set(index, { stockItemId })}
            options={stockOptions}
          />
          <Input
            aria-label={`${label} quantity ${index + 1}`}
            inputMode="decimal"
            placeholder="Qty"
            disabled={disabled}
            value={row.quantity}
            onChange={(event) => set(index, { quantity: event.target.value })}
          />
          <TomSelect
            aria-label={`${label} unit ${index + 1}`}
            disabled={disabled}
            value={row.unit}
            onChange={(event) => set(index, { unit: event.target.value as Unit })}
          >
            {UNITS.map((unit) => (
              <option key={unit.value} value={unit.value}>
                {unit.label}
              </option>
            ))}
          </TomSelect>
          <Button
            type="button"
            variant="ghost"
            disabled={disabled}
            aria-label={`Remove ${label} ingredient ${index + 1}`}
            onClick={() => onChange(rows.filter((_, at) => at !== index))}
          >
            Remove
          </Button>
        </div>
      ))}
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={disabled}
        onClick={() => onChange([...rows, { stockItemId: '', quantity: '', unit: 'G' }])}
      >
        Add ingredient
      </Button>
    </div>
  );
}

function ModifierGroupFields({
  index,
  control,
  register,
  disabled,
  addOns,
  onAddOn,
  stockOptions,
  showIngredients,
}: GroupProps): ReactElement {
  // keyName keeps the modifier's own `id` on the field (react-hook-form replaces `id` otherwise).
  const modifiers = useFieldArray({
    control,
    name: `groups.${index}.modifiers`,
    keyName: 'fieldKey',
  });
  const names = useWatch({ control, name: `groups.${index}.modifiers` });
  return (
    <div className="space-y-3">
      <label className="block text-sm">
        Choice group name
        <Input disabled={disabled} {...register(`groups.${index}.name`)} />
      </label>
      <div className="grid grid-cols-2 gap-3">
        <label className="text-sm">
          Minimum choices
          <Input
            type="number"
            min={0}
            max={20}
            disabled={disabled}
            {...register(`groups.${index}.minSelect`, { valueAsNumber: true })}
          />
        </label>
        <label className="text-sm">
          Maximum choices
          <Input
            type="number"
            min={1}
            max={20}
            disabled={disabled}
            {...register(`groups.${index}.maxSelect`, { valueAsNumber: true })}
          />
        </label>
      </div>
      <p className="text-sm text-muted-foreground">
        A minimum above zero makes this group required.
      </p>
      {modifiers.fields.map((field, optionIndex) => (
        <fieldset key={field.fieldKey} className="space-y-2 rounded border p-3">
          <legend className="text-sm">Option {optionIndex + 1}</legend>
          <label className="block text-sm">
            Option name
            <Input
              disabled={disabled}
              {...register(`groups.${index}.modifiers.${optionIndex}.name`)}
            />
          </label>
          <label className="block text-sm">
            Price adjustment
            <Input
              inputMode="decimal"
              disabled={disabled}
              {...register(`groups.${index}.modifiers.${optionIndex}.priceAdjustment`)}
            />
          </label>
          <label className="block text-sm">
            Kitchen note for an extra or substitution
            <Input
              maxLength={255}
              disabled={disabled}
              {...register(`groups.${index}.modifiers.${optionIndex}.kitchenNote`)}
            />
          </label>
          {showIngredients && (
            <AddOnIngredients
              label={names[optionIndex]?.name || `Option ${optionIndex + 1}`}
              rows={addOns[field.id] ?? []}
              onChange={(rows) => onAddOn(field.id, rows)}
              stockOptions={stockOptions}
              disabled={disabled}
            />
          )}
          <Button
            type="button"
            variant="outline"
            disabled={disabled}
            onClick={() => modifiers.remove(optionIndex)}
          >
            Remove option
          </Button>
        </fieldset>
      ))}
      <Button
        type="button"
        variant="outline"
        disabled={disabled || modifiers.fields.length >= 20}
        onClick={() =>
          modifiers.append({
            id: crypto.randomUUID(),
            name: '',
            priceAdjustment: '0',
            kitchenNote: '',
          })
        }
      >
        Add option
      </Button>
    </div>
  );
}

export default function MenuCustomizationsDialog({ item, onClose }: Props): ReactElement {
  const form = useForm<MenuCustomizations>({
    resolver: zodResolver(menuCustomizationsSchema),
    defaultValues: getMenuCustomizationDefaults(item),
  });
  const groups = useFieldArray({ control: form.control, name: 'groups' });
  const components = useFieldArray({ control: form.control, name: 'components' });
  const selectedComponents = useWatch({ control: form.control, name: 'components' });
  const options = useMenuCustomizationOptions();
  const { mutateAsync: configureMenuItem, isPending: configuring } = useConfigureMenuItem();
  const { mutateAsync: saveAddOns, isPending: savingAddOns } = useUpdateAddOnRecipes();
  const isPending = configuring || savingAddOns;
  const showApiError = useShowApiError('Unable to load combo choices.');
  // Add-on ingredients deduct stock, so they're part of the inventory module (REST-167).
  const hasInventory = useFeatures().has(Feature.INVENTORY);
  const stockItems = useStockItems(hasInventory);
  const stockOptions = (stockItems.data ?? []).map((stock) => ({
    value: stock.id,
    label: stock.name,
  }));
  const [addOns, setAddOns] = useState<AddOnRecipes>(() =>
    Object.fromEntries(
      item.addOnRecipes.map((entry) => [
        entry.modifierId,
        entry.recipe.map((row) => ({
          stockItemId: row.stockItem.id,
          quantity: row.quantity,
          unit: row.unit,
        })),
      ]),
    ),
  );
  const [addOnsDirty, setAddOnsDirty] = useState(false);

  useEffect(() => {
    if (options.error) showApiError(options.error);
  }, [options.error, options.errorUpdatedAt, showApiError]);

  const submit = form.handleSubmit(async (input) => {
    try {
      if (form.formState.isDirty) await configureMenuItem({ id: item.id, input });
      if (addOnsDirty) {
        // After the choices: the server keeps rows only for add-ons the dish still has.
        const kept = new Set(input.groups.flatMap((group) => group.modifiers.map((m) => m.id)));
        await saveAddOns({
          id: item.id,
          input: {
            addOns: Object.entries(addOns)
              .filter(([modifierId]) => kept.has(modifierId))
              .map(([modifierId, rows]) => ({
                modifierId,
                recipe: rows
                  .filter((row) => row.stockItemId && row.quantity.trim())
                  .map((row) => ({ ...row, quantity: row.quantity.trim() })),
              }))
              .filter((entry) => entry.recipe.length > 0),
          },
        });
      }
      onClose();
    } catch {
      // The mutation hooks report API errors. Keep configuration drafts for correction.
    }
  });
  const { errors } = form.formState;

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !isPending) onClose();
      }}
    >
      <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Extras and combos for {item.name}</DialogTitle>
          <DialogDescription>
            Configure required choices, extras and included combo components. Changes are recorded
            in history. Set sizes as Portions in the menu item form.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} noValidate className="space-y-6">
          <fieldset className="space-y-3" disabled={isPending}>
            <legend className="font-semibold">
              Extras and substitutions{' '}
              <ContextualHelp topic="Extras and substitutions" besideLabel>
                {
                  'Use the selection limits to control how many options can be chosen in this group.'
                }
              </ContextualHelp>
            </legend>
            {groups.fields.map((field, index) => (
              <div key={field.id} className="space-y-3 rounded border p-3">
                <ModifierGroupFields
                  index={index}
                  control={form.control}
                  register={form.register}
                  disabled={isPending}
                  addOns={addOns}
                  onAddOn={(modifierId, rows) => {
                    setAddOns((current) => ({ ...current, [modifierId]: rows }));
                    setAddOnsDirty(true);
                  }}
                  stockOptions={stockOptions}
                  showIngredients={hasInventory}
                />
                <Button type="button" variant="outline" onClick={() => groups.remove(index)}>
                  Remove group
                </Button>
              </div>
            ))}
            <Button
              type="button"
              variant="outline"
              disabled={groups.fields.length >= 20}
              onClick={() =>
                groups.append({
                  id: crypto.randomUUID(),
                  name: '',
                  minSelect: 0,
                  maxSelect: 1,
                  modifiers: [
                    { id: crypto.randomUUID(), name: '', priceAdjustment: '0', kitchenNote: '' },
                  ],
                })
              }
            >
              Add choice group
            </Button>
            {errors.groups && (
              <p role="alert">Check group names, options, prices and selection limits.</p>
            )}
          </fieldset>
          <fieldset className="space-y-3" disabled={isPending}>
            <legend className="font-semibold">Included combo components</legend>
            <p className="text-sm text-muted-foreground">
              The combo menu price covers these included items.
            </p>
            {components.fields.map((field, index) => (
              <div key={field.id} className="space-y-2 rounded border p-3">
                <label className="block text-sm">
                  Menu item
                  <TomSelect
                    className="w-full"
                    {...form.register(`components.${index}.menuItemId`)}
                    value={selectedComponents[index]?.menuItemId ?? ''}
                  >
                    <option value="">Select an item</option>
                    {(options.data ?? [])
                      .filter((candidate) => candidate.id !== item.id)
                      .map((candidate) => (
                        <option key={candidate.id} value={candidate.id}>
                          {candidate.name}
                        </option>
                      ))}
                  </TomSelect>
                </label>
                <label className="block text-sm">
                  Quantity included
                  <Input
                    type="number"
                    min={1}
                    max={100}
                    {...form.register(`components.${index}.quantity`, { valueAsNumber: true })}
                  />
                </label>
                <Button type="button" variant="outline" onClick={() => components.remove(index)}>
                  Remove component
                </Button>
              </div>
            ))}
            <Button
              type="button"
              variant="outline"
              disabled={components.fields.length >= 50 || options.isPending || options.isError}
              onClick={() => components.append({ menuItemId: '', quantity: 1 })}
            >
              Add component
            </Button>
            {options.isError && (
              <p role="alert">Unable to load menu components. Close and try again.</p>
            )}
            {errors.components && (
              <p role="alert">Choose each component once and enter a positive quantity.</p>
            )}
          </fieldset>
          {errors.root && <p role="alert">{errors.root.message}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={isPending} onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={isPending || (!form.formState.isDirty && !addOnsDirty)}>
              {isPending ? 'Saving…' : 'Save choices'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
