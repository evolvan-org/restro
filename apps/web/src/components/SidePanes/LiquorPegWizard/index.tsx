'use client';

import {
  DEFAULT_PEG_PRESETS_ML,
  inventoryItemsSchema,
  type InventoryListItem,
  MENU_ITEM_MAX_VARIANTS,
  menuItemPriceSchema,
  portionFactorSchema,
  type RecipeRow,
  type StockItemListRow,
} from '@rms/api-contract';
import { Permission } from '@rms/permissions';
import { Wine } from 'lucide-react';
import { type KeyboardEvent, type ReactElement, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { SearchableSelect } from '@/components/ui/searchable-select';
import usePermissions from '@/hooks/auth/usePermissions';
import { api } from '@/lib/api';
import { useInventoryCommand } from '@/services/api/requests/inventory';
import { usePegPresets } from '@/services/api/requests/restaurant-settings';

import { bottleName, buildPegPayload, existingPegMl, pegName, type PegPayload } from './build-pegs';

export type LiquorPegWizardProps = {
  stockItems: readonly StockItemListRow[];
  existingBaseRecipe: readonly RecipeRow[];
  /** Current portions, to prefill prices when the wizard is re-run. */
  existingVariants: readonly { name: string; price: string }[];
  onApply: (payload: PegPayload) => void;
  onCancel: () => void;
};

type PegDraft = { ml: number; selected: boolean; price: string };

const STEPS = ['Liquor', 'Bottle size', 'Pegs', 'Full bottle'] as const;

/**
 * REST-158: set a liquor up as pegs plus an optional full bottle in one go. It fills the menu item
 * form's portions and base recipe; the owner reviews and saves the item as usual.
 */
export default function LiquorPegWizard({
  stockItems,
  existingBaseRecipe,
  existingVariants,
  onApply,
  onCancel,
}: LiquorPegWizardProps): ReactElement {
  const { can } = usePermissions();
  const canManageInventory = can(Permission.INVENTORY_MANAGE);
  const presets = usePegPresets(can(Permission.SETTINGS_READ));
  const presetMl = presets.data?.pegPresets ?? [...DEFAULT_PEG_PRESETS_ML];

  const liquors = stockItems.filter((stock) => stock.baseUnit === 'ML');
  const initialLiquor =
    liquors.find((stock) => existingBaseRecipe.some((row) => row.stockItemId === stock.id))?.id ??
    '';
  const [step, setStep] = useState(0);
  const [stockItemId, setStockItemId] = useState(initialLiquor);
  const liquor = liquors.find((stock) => stock.id === stockItemId);
  const bottleMl = liquor?.unitVolumeMl ? Number(liquor.unitVolumeMl) : null;

  const priceOf = (name: string): string =>
    existingVariants.find((variant) => variant.name.toLowerCase() === name.toLowerCase())?.price ??
    '';
  const [basePeg, setBasePeg] = useState('');
  const [pegs, setPegs] = useState<PegDraft[] | null>(null);
  const [bottleOn, setBottleOn] = useState(true);
  const [bottlePrice, setBottlePrice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sizeSkipped, setSizeSkipped] = useState(false);

  const pegDrafts: PegDraft[] =
    pegs ??
    [...presetMl]
      .sort((a, b) => a - b)
      .map((ml) => ({ ml, selected: true, price: priceOf(pegName(ml)) }));
  const defaultBasePeg =
    existingPegMl(existingBaseRecipe, stockItemId) ??
    (presetMl.includes(60) ? 60 : (presetMl[0] ?? 60));
  const basePegMl = basePeg === '' ? defaultBasePeg : Number(basePeg);
  const bottlePriceValue = bottlePrice ?? (bottleMl ? priceOf(bottleName(bottleMl)) : '');

  function next(): void {
    setError(null);
    if (step === 0 && !liquor) return setError('Pick the liquor this item pours.');
    // Bottle size is already known: skip its step.
    const skip = step === 0 && bottleMl !== null;
    if (step === 0) setSizeSkipped(skip);
    setStep(skip ? 2 : step + 1);
  }

  function back(): void {
    setError(null);
    setStep(step === 2 && sizeSkipped ? 0 : step - 1);
  }

  function apply(): void {
    setError(null);
    if (!liquor || !bottleMl) return setError('Set the bottle size first.');
    if (!(basePegMl > 0)) return setError('Enter the base peg in ml.');
    const chosen = pegDrafts.filter((peg) => peg.selected);
    const count = chosen.length + (bottleOn ? 1 : 0);
    if (count < 2) return setError('Pick at least two portions (pegs or the bottle).');
    if (count > MENU_ITEM_MAX_VARIANTS) {
      return setError(`At most ${MENU_ITEM_MAX_VARIANTS} portions: untick a peg.`);
    }
    const prices = [...chosen.map((peg) => peg.price), ...(bottleOn ? [bottlePriceValue] : [])];
    if (prices.some((price) => !menuItemPriceSchema.safeParse(price).success)) {
      return setError('Enter a price for every portion.');
    }
    const largest = bottleOn ? bottleMl : Math.max(...chosen.map((peg) => peg.ml));
    if (!portionFactorSchema.safeParse(String(Number((largest / basePegMl).toFixed(3)))).success) {
      return setError('The base peg is too small for this bottle: use a larger base peg.');
    }
    onApply(
      buildPegPayload({
        basePegMl,
        bottleMl,
        pegs: chosen.map(({ ml, price }) => ({ ml, price })),
        bottle: bottleOn ? { price: bottlePriceValue } : null,
        existingBaseRecipe,
        stockItemId: liquor.id,
      }),
    );
  }

  /** The wizard sits inside the menu item form, where Enter in an input would save the item. */
  function onKeyDown(event: KeyboardEvent<HTMLElement>): void {
    if (event.key !== 'Enter' || event.defaultPrevented) return;
    const { target } = event;
    if (!(target instanceof HTMLInputElement)) return;
    event.preventDefault();
    // Step 0's input is the liquor search box: Enter there only picks an option.
    if (step === 0 || target.type === 'checkbox' || event.nativeEvent.isComposing) return;
    if (step < STEPS.length - 1) next();
    else apply();
  }

  return (
    <section
      aria-labelledby="liquor-peg-wizard-title"
      onKeyDown={onKeyDown}
      className="space-y-4 rounded-md border bg-muted/30 p-4"
    >
      <div className="flex items-center justify-between">
        <h3 id="liquor-peg-wizard-title" className="flex items-center gap-2 text-sm font-medium">
          <Wine className="size-4" aria-hidden />
          Set up as bottle
        </h3>
        <span className="text-xs text-muted-foreground">
          Step {step + 1} of {STEPS.length}: {STEPS[step]}
        </span>
      </div>

      {step === 0 && (
        <Field>
          <FieldLabel htmlFor="peg-liquor">Liquor</FieldLabel>
          <SearchableSelect
            id="peg-liquor"
            placeholder="Search liquor…"
            value={stockItemId}
            onChange={(value) => {
              setStockItemId(value);
              setBasePeg('');
              setBottlePrice(null);
            }}
            options={liquors.map((stock) => ({ value: stock.id, label: stock.name }))}
          />
          <FieldDescription>Only ingredients stocked in ml are listed.</FieldDescription>
        </Field>
      )}

      {step === 1 && liquor && (
        <BottleSizeStep liquor={liquor} canManageInventory={canManageInventory} />
      )}

      {step === 2 && (
        <div className="space-y-3">
          <Field>
            <FieldLabel htmlFor="peg-base">Base peg (ml)</FieldLabel>
            <Input
              id="peg-base"
              inputMode="decimal"
              className="w-24"
              value={basePeg === '' ? String(defaultBasePeg) : basePeg}
              onChange={(event) => setBasePeg(event.target.value)}
            />
            <FieldDescription>
              The recipe pours this much; each peg scales it (30 ml on a 60 ml base = 0.5).
            </FieldDescription>
          </Field>
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">Pegs and prices</legend>
            {pegDrafts.map((peg, index) => (
              <div key={peg.ml} className="grid grid-cols-[auto_1fr_7rem] items-center gap-2">
                <input
                  type="checkbox"
                  aria-label={`Sell ${pegName(peg.ml)}`}
                  checked={peg.selected}
                  onChange={(event) =>
                    setPegs(
                      pegDrafts.map((row, at) =>
                        at === index ? { ...row, selected: event.target.checked } : row,
                      ),
                    )
                  }
                />
                <span className="text-sm">{pegName(peg.ml)}</span>
                <Input
                  aria-label={`${pegName(peg.ml)} price`}
                  inputMode="decimal"
                  placeholder="Price"
                  disabled={!peg.selected}
                  value={peg.price}
                  onChange={(event) =>
                    setPegs(
                      pegDrafts.map((row, at) =>
                        at === index ? { ...row, price: event.target.value } : row,
                      ),
                    )
                  }
                />
              </div>
            ))}
            <FieldDescription>Peg sizes come from Settings → Peg sizes.</FieldDescription>
          </fieldset>
        </div>
      )}

      {step === 3 && bottleMl && (
        <div className="space-y-2">
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={bottleOn}
              onChange={(event) => setBottleOn(event.target.checked)}
            />
            Sell the full bottle ({bottleName(bottleMl)})
          </label>
          {bottleOn && (
            <Input
              aria-label="Full bottle price"
              inputMode="decimal"
              placeholder="Price"
              className="w-32"
              value={bottlePriceValue}
              onChange={(event) => setBottlePrice(event.target.value)}
            />
          )}
          <FieldDescription>
            The item&apos;s listed price becomes its highest portion price, usually the bottle.
          </FieldDescription>
        </div>
      )}

      <FieldError>{error}</FieldError>

      <div className="flex justify-between gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
          Cancel
        </Button>
        <div className="flex gap-2">
          {step > 0 && (
            <Button type="button" variant="outline" size="sm" onClick={back}>
              Back
            </Button>
          )}
          {step < STEPS.length - 1 ? (
            <Button type="button" size="sm" onClick={next} disabled={step === 1 && !bottleMl}>
              Next
            </Button>
          ) : (
            <Button type="button" size="sm" onClick={apply}>
              Apply to item
            </Button>
          )}
        </div>
      </div>
    </section>
  );
}

/** Asks for the bottle size of a liquor that has none; saving it needs `inventory:manage`. */
function BottleSizeStep({
  liquor,
  canManageInventory,
}: {
  liquor: StockItemListRow;
  canManageInventory: boolean;
}): ReactElement {
  const command = useInventoryCommand();
  const [size, setSize] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  if (liquor.unitVolumeMl) {
    return (
      <p className="text-sm">
        {liquor.name} comes in {Number(liquor.unitVolumeMl)} ml bottles.
      </p>
    );
  }

  if (!canManageInventory) {
    return (
      <p role="alert" className="text-sm text-amber-800">
        {liquor.name} has no bottle size yet. Ask an admin with inventory access to set it in
        Inventory, then run this again.
      </p>
    );
  }

  async function save(): Promise<void> {
    setError(null);
    if (!/^\d{1,6}(?:\.\d{1,3})?$/.test(size) || !(Number(size) > 0)) {
      setError('Enter the size in ml, e.g. 750.');
      return;
    }
    setSaving(true);
    try {
      // The inventory update replaces the whole item, so start from its stored fields.
      let item: InventoryListItem | undefined;
      try {
        const response = await api.get('/inventory/items', {
          params: { q: liquor.name, status: 'ACTIVE', pageSize: 100 },
        });
        item = inventoryItemsSchema.parse(response.data).data.find((row) => row.id === liquor.id);
      } catch {
        setError('Could not load this ingredient. Check your connection and try again.');
        return;
      }
      if (!item?.baseUnit) {
        setError('Could not load this ingredient. Set its size in Inventory instead.');
        return;
      }
      await command.mutateAsync({
        type: 'updateItem',
        id: item.id,
        input: {
          name: item.name,
          sku: item.sku ?? '',
          baseUnit: item.baseUnit,
          reorderLevel: item.reorderLevel,
          wasteBufferPct: item.wasteBufferPct,
          unitVolumeMl: size,
          storageArea: item.storageArea,
          lossTolerancePct: item.lossTolerancePct,
          isActive: item.isActive,
        },
      });
    } catch {
      // useInventoryCommand reports a failed update.
    } finally {
      setSaving(false);
    }
  }

  return (
    <Field data-invalid={Boolean(error)}>
      <FieldLabel htmlFor="peg-bottle-size">Bottle size (ml)</FieldLabel>
      <div className="flex gap-2">
        <Input
          id="peg-bottle-size"
          inputMode="decimal"
          placeholder="750"
          className="w-28"
          value={size}
          onChange={(event) => setSize(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter') return;
            // Saves the size; also stops the wizard from moving on and the item form from saving.
            event.preventDefault();
            if (!saving && !event.nativeEvent.isComposing) void save();
          }}
        />
        <Button type="button" size="sm" variant="outline" disabled={saving} onClick={save}>
          {saving ? 'Saving…' : 'Save size'}
        </Button>
      </div>
      <FieldDescription>
        {liquor.name} has no bottle size. It is saved on the ingredient for stock and counts too.
      </FieldDescription>
      <FieldError>{error}</FieldError>
    </Field>
  );
}
