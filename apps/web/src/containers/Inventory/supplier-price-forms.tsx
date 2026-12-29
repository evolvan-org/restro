'use client';

import {
  displaySupplyPrice,
  type InventoryOptions,
  inventoryPackageUnits,
  type InventorySupplyUnit,
  isInventoryPackageUnit,
  type PriceDifference,
  reviewPriceChangeSchema,
  setSupplierPricesSchema,
  type SupplierSetPriceInput,
  type SupplyPrice,
  type Unit,
} from '@rms/api-contract';
import { cn } from 'cn';
import type { ReactElement } from 'react';
import { useForm, type UseFormRegisterReturn, useWatch } from 'react-hook-form';
import { toast } from 'sonner';

import { FieldError } from '@/components/ui/field';
import { useInventoryCommand, useInventoryOptions } from '@/services/api/requests/inventory';

import {
  InventoryDialog,
  InventoryInput,
  InventorySelect,
  InventorySubmit,
  validateForm,
} from './form-controls';
import { DIFFERENCE_CHIP, differenceLabel, PRICE_UNIT } from './inventory-view';
import { supplierUnitNames, unitOptions } from './purchase-forms';

export type PriceDraft = {
  stockItemId: string;
  unitCost: string;
  unit: InventorySupplyUnit | '';
  packageSize: { quantity: string; unit: Unit | '' };
};

export const emptyPrice = (): PriceDraft => ({
  stockItemId: '',
  unitCost: '',
  unit: '',
  packageSize: { quantity: '', unit: '' },
});

/** What the API expects; package contents only for packs, boxes and bags. */
export function toPriceInput({ stockItemId, unitCost, unit, packageSize }: PriceDraft) {
  return {
    stockItemId,
    unitCost,
    unit,
    packageSize: isInventoryPackageUnit(unit) ? packageSize : undefined,
  };
}

export function toPriceDraft({
  stockItemId,
  unitCost,
  unit,
  packageSize,
}: SupplierSetPriceInput): PriceDraft {
  return { stockItemId, unitCost, unit, packageSize: packageSize ?? { quantity: '', unit: '' } };
}

/** The draft as a price, or null while it is incomplete. */
export function toSupplyPrice(draft: PriceDraft): SupplyPrice | null {
  const result = setSupplierPricesSchema.safeParse({
    source: 'MANUAL',
    prices: [toPriceInput(draft)],
  });
  const price = result.success ? result.data.prices[0] : undefined;
  return price
    ? { unitCost: price.unitCost, unit: price.unit, packageSize: price.packageSize ?? null }
    : null;
}

type PriceField = 'unit' | 'unitCost' | 'packageSize.quantity' | 'packageSize.unit';

/** Unit, package contents and price: shared by the price dialog and the New supplier form. */
export function SupplyPriceFields({
  unit,
  baseUnit,
  errors,
  register,
  onUnitChange,
}: {
  unit: InventorySupplyUnit | '';
  baseUnit?: InventoryOptions['items'][number]['baseUnit'];
  errors?: {
    unit?: { message?: string };
    unitCost?: { message?: string };
    packageSize?: {
      message?: string;
      quantity?: { message?: string };
      unit?: { message?: string };
    };
  };
  register: (name: PriceField, options?: { onChange?: () => void }) => UseFormRegisterReturn;
  onUnitChange: () => void;
}): ReactElement {
  const contents = unitOptions(baseUnit);
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2">
        <InventorySelect
          label="Sold by"
          disabled={!baseUnit}
          options={[
            { value: '', label: 'Choose a unit' },
            ...contents,
            ...inventoryPackageUnits.map((value) => ({ value, label: supplierUnitNames[value] })),
          ]}
          error={errors?.unit?.message}
          {...register('unit', { onChange: onUnitChange })}
        />
        <InventoryInput
          label={unit ? `Set price per ${PRICE_UNIT[unit]} (₹)` : 'Set price (₹)'}
          inputMode="decimal"
          disabled={!unit}
          error={errors?.unitCost?.message}
          {...register('unitCost')}
        />
      </div>
      {isInventoryPackageUnit(unit) && (
        <div className="grid gap-3 sm:grid-cols-2">
          <InventoryInput
            label={`Quantity in one ${PRICE_UNIT[unit]}`}
            inputMode="decimal"
            error={errors?.packageSize?.quantity?.message ?? errors?.packageSize?.message}
            {...register('packageSize.quantity')}
          />
          <InventorySelect
            label="Package contents unit"
            options={[{ value: '', label: 'Choose a contents unit' }, ...contents]}
            error={errors?.packageSize?.unit?.message}
            {...register('packageSize.unit')}
          />
        </div>
      )}
    </>
  );
}

/**
 * Sets one price. With `receiptLineId` it answers that delivery's review ("Other price"), which
 * closes the row whatever price is typed.
 */
export function SetPriceForm({
  supplier,
  stockItem,
  initial,
  receiptLineId,
  onClose,
}: {
  supplier: { id: string; name: string };
  /** Leave out to let the user choose an ingredient. */
  stockItem?: { id: string; name: string; baseUnit: InventoryOptions['items'][number]['baseUnit'] };
  /** Price to start from: the current set price, or the price paid. */
  initial?: SupplyPrice | null;
  receiptLineId?: string;
  onClose: () => void;
}): ReactElement {
  const { mutateAsync: savePrice, isPending, isSuccess } = useInventoryCommand();
  const options = useInventoryOptions(!stockItem);
  const items = options.data?.items ?? [];
  const start = initial ? displaySupplyPrice(initial) : null;
  const form = useForm<PriceDraft>({
    defaultValues: start
      ? {
          stockItemId: stockItem?.id ?? '',
          unitCost: start.unitCost,
          unit: start.unit,
          packageSize: start.packageSize ?? { quantity: '', unit: '' },
        }
      : { ...emptyPrice(), stockItemId: stockItem?.id ?? '' },
  });
  const [stockItemId, unit] = useWatch({ control: form.control, name: ['stockItemId', 'unit'] });
  const { errors } = form.formState;
  const baseUnit = stockItem?.baseUnit ?? items.find(({ id }) => id === stockItemId)?.baseUnit;

  async function submit(draft: PriceDraft): Promise<void> {
    const { stockItemId: itemId, ...price } = toPriceInput(draft);
    if (!itemId) {
      form.setError('stockItemId', { message: 'Choose an ingredient' });
      return;
    }
    try {
      if (receiptLineId) {
        const input = validateForm(
          reviewPriceChangeSchema,
          { action: 'SET', price },
          // The review nests the price; the form's fields are at the top level.
          (path, error) =>
            form.setError(String(path).replace(/^price\./, '') as keyof PriceDraft, error),
        );
        if (!input) return;
        await savePrice({ type: 'reviewPriceChange', receiptLineId, input });
      } else {
        const input = validateForm(
          setSupplierPricesSchema,
          { source: 'MANUAL', prices: [{ stockItemId: itemId, ...price }] },
          (path, error) =>
            form.setError(String(path).replace(/^prices\.0\./, '') as keyof PriceDraft, error),
        );
        if (!input) return;
        await savePrice({ type: 'setSupplierPrices', id: supplier.id, input });
      }
      toast.success('Set price saved');
    } catch {
      // The request hook displays the error and the form retains its values.
    }
  }

  return (
    <InventoryDialog
      title={stockItem ? `${stockItem.name} from ${supplier.name}` : `Add price · ${supplier.name}`}
      description="Prices are before GST. The old price stays in the history."
      {...{ onClose, isPending, isSuccess }}
    >
      <form noValidate className="space-y-4" onSubmit={form.handleSubmit(submit)}>
        {!stockItem && (
          <>
            {options.isPending && <p role="status">Loading ingredients…</p>}
            {options.isError && (
              <p role="alert" className="text-sm">
                Unable to load ingredients.
              </p>
            )}
            <InventorySelect
              label="Ingredient"
              options={[
                { value: '', label: 'Choose an ingredient' },
                ...items.map(({ id, name }) => ({ value: id, label: name })),
              ]}
              error={errors.stockItemId?.message}
              {...form.register('stockItemId', {
                onChange: () => {
                  form.setValue('unit', '');
                  form.setValue('unitCost', '');
                  form.setValue('packageSize', { quantity: '', unit: '' });
                },
              })}
            />
          </>
        )}
        <SupplyPriceFields
          unit={unit}
          baseUnit={baseUnit}
          errors={errors}
          register={(name, registerOptions) => form.register(name, registerOptions)}
          onUnitChange={() => {
            form.setValue('unitCost', '');
            form.setValue('packageSize', { quantity: '', unit: '' });
          }}
        />
        <FieldError>{errors.root?.message}</FieldError>
        <InventorySubmit pending={isPending} label="Save price" onClose={onClose} />
      </form>
    </InventoryDialog>
  );
}

export function PriceDifferenceChip({
  setPrice,
  difference,
}: {
  setPrice: SupplyPrice | null;
  difference: PriceDifference | null;
}): ReactElement {
  const { tone, text } = differenceLabel(setPrice, difference);
  return (
    <span
      className={cn(
        'inline-flex h-[22px] items-center rounded-full px-2 text-xs font-semibold whitespace-nowrap tabular-nums',
        DIFFERENCE_CHIP[tone],
      )}
    >
      {text}
    </span>
  );
}
