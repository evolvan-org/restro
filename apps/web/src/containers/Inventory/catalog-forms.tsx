'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import {
  type AdjustInventoryStock,
  adjustInventoryStockSchema,
  createInventorySupplierSchema,
  type InventoryBatch,
  type InventoryItem,
  type InventorySupplier,
  type OpeningInventoryStock,
  openingStockSchema,
  SUPPLIER_PRICES_MAX,
  type UpdateInventoryItem,
  updateInventoryItemSchema,
  updateInventorySupplierSchema,
} from '@rms/api-contract';
import { Permission } from '@rms/permissions';
import { Plus, Trash2, Upload } from 'lucide-react';
import { type ReactElement, useState } from 'react';
import { Controller, type DefaultValues, useFieldArray, useForm, useWatch } from 'react-hook-form';

import { Button } from '@/components/ui/button';
import { FieldError } from '@/components/ui/field';
import {
  useWastePhoto,
  WastePhotoField,
  WasteReasonField,
} from '@/components/VoidDialogs/WasteFields';
import usePermissions from '@/hooks/auth/usePermissions';
import { getApiErrorMessage } from '@/lib/api-error';
import { useInventoryCommand, useInventoryOptions } from '@/services/api/requests/inventory';
import { useLogWaste } from '@/services/api/requests/waste';

import {
  InventoryDialog,
  InventoryInput,
  InventoryPhoneInput,
  InventorySelect,
  InventorySubmit,
  unitLabel,
  validateForm,
  withUnit,
} from './form-controls';
import { RateCardForm } from './RateCardForm';
import {
  emptyPrice,
  type PriceDraft,
  SupplyPriceFields,
  toPriceDraft,
  toPriceInput,
  toSupplyPrice,
} from './supplier-price-forms';

type Close = { onClose: () => void };
const baseUnits = [
  { value: '', label: 'Choose a base unit' },
  { value: 'G', label: 'Grams (g)' },
  { value: 'ML', label: 'Millilitres (mL)' },
  { value: 'UNIT', label: 'Units' },
];

export function itemDefaults(item?: InventoryItem): DefaultValues<UpdateInventoryItem> {
  return {
    name: item?.name ?? '',
    sku: item?.sku ?? '',
    baseUnit: item?.baseUnit ?? undefined,
    reorderLevel: item?.reorderLevel ?? '0',
    wasteBufferPct: item ? Number(item.wasteBufferPct).toString() : '0',
    unitVolumeMl: item?.unitVolumeMl ? Number(item.unitVolumeMl).toString() : null,
    storageArea: item?.storageArea ?? '',
    lossTolerancePct: item?.lossTolerancePct ? Number(item.lossTolerancePct).toString() : null,
    isActive: item?.isActive ?? true,
  };
}

export function ItemForm({ item, onClose }: Close & { item?: InventoryItem }): ReactElement {
  const { mutateAsync: saveItem, isPending, isSuccess } = useInventoryCommand();
  const { can } = usePermissions();
  const form = useForm<UpdateInventoryItem>({
    resolver: zodResolver(updateInventoryItemSchema),
    defaultValues: itemDefaults(item),
  });
  const { errors } = form.formState;
  const baseUnit = form.watch('baseUnit');

  return (
    <InventoryDialog
      title={item ? 'Edit ingredient' : 'New ingredient'}
      {...{ onClose, isPending, isSuccess }}
    >
      <form
        noValidate
        className="space-y-4"
        onSubmit={form.handleSubmit(async ({ isActive, ...input }) => {
          try {
            await saveItem(
              item
                ? { type: 'updateItem', id: item.id, input: { ...input, isActive } }
                : { type: 'createItem', input },
            );
          } catch {
            // The request hook displays the error and the form retains its values.
          }
        })}
      >
        <InventoryInput
          label="Ingredient name"
          error={errors.name?.message}
          {...form.register('name')}
        />
        <InventoryInput
          label="SKU (optional)"
          error={errors.sku?.message}
          {...form.register('sku')}
        />
        {item?.baseUnit ? (
          <>
            <input type="hidden" {...form.register('baseUnit')} />
            <InventoryInput
              label="Base unit"
              helpText="Inventory quantities and recipe usage are tracked in this unit."
              value={unitLabel[item.baseUnit]}
              readOnly
            />
          </>
        ) : (
          <InventorySelect
            label="Base unit"
            helpText="Inventory quantities and recipe usage are tracked in this unit."
            options={baseUnits}
            error={errors.baseUnit?.message}
            {...form.register('baseUnit')}
          />
        )}
        <InventoryInput
          label="Reorder level in base units"
          helpText="Sets the stock level used to identify ingredients that need reordering."
          inputMode="decimal"
          error={errors.reorderLevel?.message}
          {...form.register('reorderLevel')}
        />
        <InventoryInput
          label="Default prep buffer (%)"
          helpText="Sets the default ingredient allowance for preparation loss."
          inputMode="decimal"
          error={errors.wasteBufferPct?.message}
          {...form.register('wasteBufferPct')}
        />
        <p className="-mt-2 text-xs text-muted-foreground">
          Normal trim and peeling for this ingredient. Recipe lines use it unless they set their
          own, and waste inside it is logged as In buffer.
        </p>
        <InventoryInput
          label="Storage area (optional)"
          placeholder="Walk-in, Dry store, Bar"
          error={errors.storageArea?.message}
          {...form.register('storageArea')}
        />
        <p className="-mt-2 text-xs text-muted-foreground">
          Where it is kept. The stock count sheet groups ingredients by area.
        </p>
        {can(Permission.LOSS_READ) && (
          <>
            <InventoryInput
              label="Loss tolerance (%) (optional)"
              helpText="Use an ingredient-specific tolerance when comparing expected and actual usage."
              inputMode="decimal"
              placeholder="Restaurant default"
              error={errors.lossTolerancePct?.message}
              {...form.register('lossTolerancePct', {
                setValueAs: (value: string | null) => (value === '' ? null : value),
              })}
            />
            <p className="-mt-2 text-xs text-muted-foreground">
              A gap between counted and expected usage within this percentage is treated as normal
              by Loss Detective. Leave blank to use the restaurant default.
            </p>
          </>
        )}
        {item && (
          <label className="flex min-h-9 items-center gap-2 text-sm">
            <input type="checkbox" {...form.register('isActive')} />
            Active ingredient
          </label>
        )}
        <InventorySubmit pending={isPending} onClose={onClose} />
      </form>
    </InventoryDialog>
  );
}

type SupplierDraft = {
  name: string;
  contactName: string;
  email: string;
  phone: string;
  address: string;
  gstin: string;
  creditDays: string;
  deliveryDays: string;
  minimumOrder: string;
  paymentDetails: string;
  isActive: boolean;
  prices: PriceDraft[];
};

function supplierDefaults(supplier?: InventorySupplier): SupplierDraft {
  return {
    name: supplier?.name ?? '',
    contactName: supplier?.contactName ?? '',
    email: supplier?.email ?? '',
    phone: supplier?.phone ?? '',
    address: supplier?.address ?? '',
    gstin: supplier?.gstin ?? '',
    creditDays: supplier?.creditDays?.toString() ?? '',
    deliveryDays: supplier?.deliveryDays ?? '',
    minimumOrder: supplier?.minimumOrder ? Number(supplier.minimumOrder).toString() : '',
    paymentDetails: supplier?.paymentDetails ?? '',
    isActive: supplier?.isActive ?? true,
    prices: [],
  };
}

export function SupplierForm({
  supplier,
  onClose,
}: Close & { supplier?: InventorySupplier }): ReactElement {
  const { mutateAsync: saveSupplier, isPending, isSuccess } = useInventoryCommand();
  const [rateCardOpen, setRateCardOpen] = useState(false);
  const options = useInventoryOptions(!supplier);
  const items = options.data?.items ?? [];
  const form = useForm<SupplierDraft>({ defaultValues: supplierDefaults(supplier) });
  const { fields, append, remove, replace } = useFieldArray({
    control: form.control,
    name: 'prices',
  });
  const prices = useWatch({ control: form.control, name: 'prices' });
  const { errors } = form.formState;

  async function submit({ isActive, prices: priceDrafts, ...draft }: SupplierDraft): Promise<void> {
    const details = {
      ...draft,
      creditDays: draft.creditDays.trim() === '' ? null : Number(draft.creditDays),
      minimumOrder: draft.minimumOrder.trim() || null,
    };
    try {
      if (supplier) {
        const input = validateForm(
          updateInventorySupplierSchema,
          { ...details, isActive },
          form.setError,
        );
        if (input) await saveSupplier({ type: 'updateSupplier', id: supplier.id, input });
      } else {
        const input = validateForm(
          createInventorySupplierSchema,
          { ...details, prices: priceDrafts.map(toPriceInput) },
          form.setError,
        );
        if (input) await saveSupplier({ type: 'createSupplier', input });
      }
    } catch {
      // The request hook displays the error and the form retains its values.
    }
  }

  return (
    <InventoryDialog
      title={supplier ? 'Edit supplier' : 'New supplier'}
      {...{ onClose, isPending, isSuccess }}
    >
      <form noValidate className="space-y-4" onSubmit={form.handleSubmit(submit)}>
        <InventoryInput
          label="Supplier name"
          error={errors.name?.message}
          {...form.register('name')}
        />
        <InventoryInput
          label="Contact name"
          error={errors.contactName?.message}
          {...form.register('contactName')}
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <InventoryInput
            label="Email"
            type="email"
            error={errors.email?.message}
            {...form.register('email')}
          />
          <Controller
            name="phone"
            control={form.control}
            render={({ field }) => (
              <InventoryPhoneInput
                label="Phone"
                error={errors.phone?.message}
                value={field.value}
                onChange={field.onChange}
                onBlur={field.onBlur}
              />
            )}
          />
          <InventoryInput
            label="GSTIN (optional)"
            helpText="Scanned invoices find the supplier by its GSTIN."
            maxLength={15}
            autoCapitalize="characters"
            error={errors.gstin?.message}
            {...form.register('gstin')}
          />
          <InventoryInput
            label="Address"
            error={errors.address?.message}
            {...form.register('address')}
          />
        </div>
        <h3 className="pt-1 text-sm font-semibold">
          Payment and order terms{' '}
          <span className="font-normal text-muted-foreground">(optional)</span>
        </h3>
        <div className="grid gap-4 sm:grid-cols-2">
          <InventoryInput
            label="Credit days"
            inputMode="numeric"
            placeholder="15"
            error={errors.creditDays?.message}
            {...form.register('creditDays')}
          />
          <InventoryInput
            label="Delivery days"
            placeholder="Mon, Wed, Fri"
            error={errors.deliveryDays?.message}
            {...form.register('deliveryDays')}
          />
          <InventoryInput
            label="Minimum order (₹)"
            inputMode="decimal"
            placeholder="2000"
            error={errors.minimumOrder?.message}
            {...form.register('minimumOrder')}
          />
          <InventoryInput
            label="Bank or UPI details"
            placeholder="name@upi"
            error={errors.paymentDetails?.message}
            {...form.register('paymentDetails')}
          />
        </div>
        {!supplier && (
          <section className="space-y-3" aria-label="Price list">
            <h3 className="pt-1 text-sm font-semibold">
              Price list{' '}
              <span className="font-normal text-muted-foreground">(optional, before GST)</span>
            </h3>
            {options.isError && (
              <p role="alert" className="text-sm">
                Unable to load ingredients. You can add prices after saving the supplier.
              </p>
            )}
            {options.data && items.length === 0 && (
              <p className="text-sm text-muted-foreground">
                Add ingredients with a base unit first, then set their prices here.
              </p>
            )}
            {fields.map((field, index) => {
              const draft = prices[index];
              const error = errors.prices?.[index];
              return (
                <fieldset key={field.id} className="space-y-3 rounded-lg border p-3">
                  <legend className="px-1 text-xs font-medium text-muted-foreground">
                    Price {index + 1}
                  </legend>
                  <div className="flex items-start gap-2">
                    <div className="min-w-0 flex-1">
                      <InventorySelect
                        label="Ingredient"
                        options={[
                          { value: '', label: 'Choose an ingredient' },
                          ...items.map(({ id, name }) => ({ value: id, label: name })),
                        ]}
                        error={error?.stockItemId?.message}
                        {...form.register(`prices.${index}.stockItemId`, {
                          onChange: (event) =>
                            form.setValue(`prices.${index}`, {
                              ...emptyPrice(),
                              stockItemId: event.target.value,
                            }),
                        })}
                      />
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="mt-6"
                      aria-label={`Remove price ${index + 1}`}
                      disabled={isPending}
                      onClick={() => remove(index)}
                    >
                      <Trash2 />
                    </Button>
                  </div>
                  <SupplyPriceFields
                    unit={draft?.unit ?? ''}
                    baseUnit={items.find(({ id }) => id === draft?.stockItemId)?.baseUnit}
                    errors={error}
                    register={(name, registerOptions) =>
                      form.register(`prices.${index}.${name}`, registerOptions)
                    }
                    onUnitChange={() => {
                      form.setValue(`prices.${index}.unitCost`, '');
                      form.setValue(`prices.${index}.packageSize`, { quantity: '', unit: '' });
                    }}
                  />
                </fieldset>
              );
            })}
            <FieldError>{errors.prices?.message ?? errors.prices?.root?.message}</FieldError>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={isPending || items.length === 0 || fields.length >= SUPPLIER_PRICES_MAX}
                onClick={() => append(emptyPrice())}
              >
                <Plus aria-hidden /> Add price
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={isPending || items.length === 0}
                onClick={() => setRateCardOpen(true)}
              >
                <Upload aria-hidden /> Upload rate card
              </Button>
            </div>
          </section>
        )}
        {supplier && (
          <label className="flex min-h-9 items-center gap-2 text-sm">
            <input type="checkbox" {...form.register('isActive')} />
            Active supplier
          </label>
        )}
        <InventorySubmit
          pending={isPending}
          label={supplier ? 'Save' : 'Save supplier'}
          onClose={onClose}
        />
      </form>
      {rateCardOpen && (
        <RateCardForm
          items={items}
          setPrices={
            new Map(
              prices.flatMap((draft) => {
                const price = toSupplyPrice(draft);
                return price ? [[draft.stockItemId, price] as const] : [];
              }),
            )
          }
          confirmLabel={(count) => `Add ${count} ${count === 1 ? 'price' : 'prices'}`}
          onConfirm={(rows) => {
            // A price from the file replaces one already typed for the same ingredient.
            const uploaded = new Set(rows.map(({ stockItemId }) => stockItemId));
            replace([
              ...form
                .getValues('prices')
                .filter(({ stockItemId }) => stockItemId && !uploaded.has(stockItemId)),
              ...rows.map(toPriceDraft),
            ]);
            setRateCardOpen(false);
          }}
          onClose={() => setRateCardOpen(false)}
        />
      )}
    </InventoryDialog>
  );
}

export function OpeningForm({ item, onClose }: Close & { item: InventoryItem }): ReactElement {
  const { mutateAsync: openStock, isPending, isSuccess } = useInventoryCommand();
  const form = useForm<OpeningInventoryStock>({
    resolver: zodResolver(openingStockSchema),
    defaultValues: { quantity: '', unitCost: '', reason: '' },
  });
  const { errors } = form.formState;

  return (
    <InventoryDialog
      title="Record opening stock"
      description={`${item.name} · Use an approved physical count. Enter zero for a confirmed empty count.`}
      {...{ onClose, isPending, isSuccess }}
    >
      <form
        noValidate
        className="space-y-4"
        onSubmit={form.handleSubmit(async (input) => {
          try {
            await openStock({ type: 'openStock', id: item.id, input });
          } catch {
            /* Handled by the request hook. */
          }
        })}
      >
        <InventoryInput
          label={`Quantity (${item.baseUnit ? unitLabel[item.baseUnit] : ''})`}
          inputMode="decimal"
          error={errors.quantity?.message}
          {...form.register('quantity')}
        />
        <InventoryInput
          label="Cost per base unit"
          helpText="Enter the opening stock cost for one base unit of this ingredient."
          inputMode="decimal"
          error={errors.unitCost?.message}
          {...form.register('unitCost')}
        />
        <InventoryInput
          label="Reason or count reference"
          error={errors.reason?.message}
          {...form.register('reason')}
        />
        <InventorySubmit pending={isPending} label="Record count" onClose={onClose} />
      </form>
    </InventoryDialog>
  );
}

export function AdjustmentForm({
  item,
  defaultReason = '',
  onClose,
}: Close & { item: InventoryItem; defaultReason?: string }): ReactElement {
  const { mutateAsync: adjustStock, isPending, isSuccess } = useInventoryCommand();
  const form = useForm<AdjustInventoryStock>({
    resolver: zodResolver(adjustInventoryStockSchema),
    defaultValues: { quantity: '', reason: defaultReason },
    shouldUnregister: true,
  });
  const quantity = useWatch({ control: form.control, name: 'quantity' });
  const { errors } = form.formState;

  return (
    <InventoryDialog
      title="Adjust stock"
      description={`${item.name} · ${withUnit(item.currentStock, item.baseUnit)} on hand`}
      {...{ onClose, isPending, isSuccess }}
    >
      <form
        noValidate
        className="space-y-4"
        onSubmit={form.handleSubmit(async (input) => {
          try {
            await adjustStock({ type: 'adjustStock', id: item.id, input });
          } catch {
            /* Handled by the request hook. */
          }
        })}
      >
        <InventoryInput
          label="Change in base units (negative to remove)"
          helpText="Enter the amount to add or remove. Use a negative number to reduce stock."
          inputMode="text"
          error={errors.quantity?.message}
          {...form.register('quantity')}
        />
        {Number(quantity) > 0 && (
          <InventoryInput
            label={
              item.averageUnitCost === null ? 'Cost per base unit' : 'Cost per base unit (optional)'
            }
            placeholder={item.averageUnitCost ?? undefined}
            inputMode="decimal"
            error={errors.unitCost?.message}
            {...form.register('unitCost', {
              setValueAs: (value) => (value === '' ? undefined : value),
            })}
          />
        )}
        <InventoryInput
          label="Reason"
          error={errors.reason?.message}
          {...form.register('reason')}
        />
        <InventorySubmit pending={isPending} label="Post adjustment" onClose={onClose} />
      </form>
    </InventoryDialog>
  );
}

/**
 * Ingredient waste goes through the waste log (REST-151): a reason and a photo, so it counts on the
 * waste meter, can need review and shows on the Waste page, like any other waste. With a batch it
 * comes out of that batch; without one the stock ledger picks the batches.
 */
export function WasteForm({
  item,
  batch,
  onClose,
}: Close & {
  item: Pick<InventoryItem, 'id' | 'name' | 'baseUnit' | 'currentStock'>;
  batch?: InventoryBatch;
}): ReactElement {
  const logWaste = useLogWaste();
  const photo = useWastePhoto();
  const [quantity, setQuantity] = useState('');
  const [reasonId, setReasonId] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const unit = item.baseUnit;
  const busy = logWaste.isPending || photo.busy;
  const ready = Boolean(unit && reasonId && photo.photo && Number(quantity) > 0);

  return (
    <InventoryDialog
      title="Record waste"
      description={
        batch
          ? `${item.name} · Batch ${batch.batchNumber} · ${withUnit(batch.quantityRemaining, unit)} remaining`
          : `${item.name} · ${withUnit(item.currentStock, unit)} on hand`
      }
      onClose={onClose}
      isPending={logWaste.isPending}
      isSuccess={logWaste.isSuccess}
    >
      <form
        noValidate
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (!ready || !unit || !reasonId || !photo.photo) return;
          setError(null);
          logWaste.mutate(
            {
              entry: {
                item: {
                  subject: 'INGREDIENT',
                  stockItemId: item.id,
                  quantity: quantity.trim(),
                  unit,
                  ...(batch && { batchId: batch.id }),
                },
                reasonId,
                ...(note.trim() && { note: note.trim() }),
              },
              photo: photo.photo.blob,
            },
            {
              onError: (caught) => setError(getApiErrorMessage(caught, 'Could not log the waste.')),
            },
          );
        }}
      >
        <InventoryInput
          label={`Quantity (${unit ? unitLabel[unit] : 'base units'})`}
          inputMode="decimal"
          value={quantity}
          onChange={(event) => setQuantity(event.target.value)}
          disabled={busy}
        />
        <WasteReasonField
          reasonId={reasonId}
          onReason={setReasonId}
          note={note}
          onNote={setNote}
          disabled={busy}
        />
        <WastePhotoField state={photo} optional={false} disabled={busy} />
        {error && (
          <p role="alert" className="text-sm text-red-700">
            {error}
          </p>
        )}
        <InventorySubmit
          pending={logWaste.isPending}
          disabled={!ready}
          label="Log waste"
          onClose={onClose}
        />
      </form>
    </InventoryDialog>
  );
}

/** Archiving keeps the ingredient's history; it leaves the active lists and can be restored. */
export function ArchiveItemDialog({
  item,
  onClose,
}: Close & {
  item: InventoryItem & { baseUnit: NonNullable<InventoryItem['baseUnit']> };
}): ReactElement {
  const { mutateAsync: saveItem, isPending, isSuccess } = useInventoryCommand();
  const defaults = itemDefaults(item);

  return (
    <InventoryDialog
      title={`Archive ${item.name}?`}
      description="It leaves the active ingredient lists and can't be added to new orders. You can restore it from the Archived filter."
      {...{ onClose, isPending, isSuccess }}
    >
      <form
        noValidate
        onSubmit={async (event) => {
          event.preventDefault();
          try {
            await saveItem({
              type: 'updateItem',
              id: item.id,
              input: {
                name: item.name,
                sku: item.sku ?? '',
                baseUnit: item.baseUnit,
                reorderLevel: item.reorderLevel,
                wasteBufferPct: defaults.wasteBufferPct ?? '0',
                unitVolumeMl: defaults.unitVolumeMl ?? null,
                storageArea: item.storageArea,
                lossTolerancePct: defaults.lossTolerancePct ?? null,
                isActive: false,
              },
            });
          } catch {
            /* Handled by the request hook. */
          }
        }}
      >
        <InventorySubmit pending={isPending} label="Archive" onClose={onClose} />
      </form>
    </InventoryDialog>
  );
}
