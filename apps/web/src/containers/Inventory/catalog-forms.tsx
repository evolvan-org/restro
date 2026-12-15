'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import {
  type AdjustInventoryStock,
  adjustInventoryStockSchema,
  type InventoryBatch,
  type InventoryItem,
  type InventorySupplier,
  type OpeningInventoryStock,
  openingStockSchema,
  type UpdateInventoryItem,
  updateInventoryItemSchema,
  type UpdateInventorySupplier,
  updateInventorySupplierSchema,
} from '@rms/api-contract';
import { Permission } from '@rms/permissions';
import { type ReactElement, useState } from 'react';
import { Controller, type DefaultValues, useForm, useWatch } from 'react-hook-form';

import {
  useWastePhoto,
  WastePhotoField,
  WasteReasonField,
} from '@/components/VoidDialogs/WasteFields';
import usePermissions from '@/hooks/auth/usePermissions';
import { getApiErrorMessage } from '@/lib/api-error';
import { useInventoryCommand } from '@/services/api/requests/inventory';
import { useLogWaste } from '@/services/api/requests/waste';

import {
  InventoryDialog,
  InventoryInput,
  InventoryPhoneInput,
  InventorySelect,
  InventorySubmit,
  unitLabel,
  withUnit,
} from './form-controls';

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

function supplierDefaults(supplier?: InventorySupplier): UpdateInventorySupplier {
  return {
    name: supplier?.name ?? '',
    contactName: supplier?.contactName ?? '',
    email: supplier?.email ?? '',
    phone: supplier?.phone ?? '',
    address: supplier?.address ?? '',
    isActive: supplier?.isActive ?? true,
  };
}

export function SupplierForm({
  supplier,
  onClose,
}: Close & { supplier?: InventorySupplier }): ReactElement {
  const { mutateAsync: saveSupplier, isPending, isSuccess } = useInventoryCommand();
  const form = useForm<UpdateInventorySupplier>({
    resolver: zodResolver(updateInventorySupplierSchema),
    defaultValues: supplierDefaults(supplier),
  });
  const { errors } = form.formState;

  return (
    <InventoryDialog
      title={supplier ? 'Edit supplier' : 'New supplier'}
      {...{ onClose, isPending, isSuccess }}
    >
      <form
        noValidate
        className="space-y-4"
        onSubmit={form.handleSubmit(async ({ isActive, ...input }) => {
          try {
            await saveSupplier(
              supplier
                ? { type: 'updateSupplier', id: supplier.id, input: { ...input, isActive } }
                : { type: 'createSupplier', input },
            );
          } catch {
            // The request hook displays the error and the form retains its values.
          }
        })}
      >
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
                value={field.value ?? ''}
                onChange={field.onChange}
                onBlur={field.onBlur}
              />
            )}
          />
        </div>
        <InventoryInput
          label="Address"
          error={errors.address?.message}
          {...form.register('address')}
        />
        {supplier && (
          <label className="flex min-h-9 items-center gap-2 text-sm">
            <input type="checkbox" {...form.register('isActive')} />
            Active supplier
          </label>
        )}
        <InventorySubmit pending={isPending} onClose={onClose} />
      </form>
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
