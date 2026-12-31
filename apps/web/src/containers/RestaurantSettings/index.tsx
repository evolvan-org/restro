'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import {
  GST_NUMBER_MAX_LENGTH,
  GST_RATE_MAX,
  GST_RATE_MIN,
  type RestaurantSettingsResponse,
  type UpdateRestaurantSettingsRequest,
  updateRestaurantSettingsRequestSchema,
} from '@rms/api-contract';
import { Permission } from '@rms/permissions';
import { Store } from 'lucide-react';
import { type ReactElement, useEffect } from 'react';
import { Controller, type Resolver, useForm } from 'react-hook-form';

import AddressFields, { StateMismatchWarning } from '@/components/AddressFields';
import { type AddressValue, gstStateMismatch } from '@/components/AddressFields/address-value';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import usePermissions from '@/hooks/auth/usePermissions';
import { getApiErrorMessage } from '@/lib/api-error';
import { addressStateFromGstin } from '@/lib/gstin';
import {
  useRestaurantSettings,
  useUpdateRestaurantSettings,
} from '@/services/api/requests/restaurant-settings';

import BillCancellationReasons from './BillCancellationReasons';
import LogoSettings from './LogoSettings';

const EMPTY_ADDRESS: AddressValue = {
  line1: '',
  line2: '',
  stateCode: '',
  district: '',
  pincode: '',
};

const validateSettings = zodResolver(updateRestaurantSettingsRequestSchema);

/**
 * The fields this form edits. The floor board timings (late-arrival grace included) are saved on
 * their own page (REST-150), so they are left out and the stored values are kept.
 */
function toFormValues(settings: RestaurantSettingsResponse): UpdateRestaurantSettingsRequest {
  return {
    name: settings.name,
    gstNumber: settings.gstNumber ?? '',
    defaultGstRate: settings.defaultGstRate,
    liquorVatRate: settings.liquorVatRate,
    maxDiscountPercent: settings.maxDiscountPercent,
    serviceChargeEnabled: settings.serviceChargeEnabled,
    serviceChargePercent: settings.serviceChargePercent,
    // Without a saved address, start from the GSTIN's state. A default, so the form isn't dirty.
    addressDetails: settings.addressDetails ?? {
      ...EMPTY_ADDRESS,
      stateCode: addressStateFromGstin(settings.gstNumber ?? '') ?? '',
    },
    targetFoodCostMin: settings.targetFoodCostMin,
    targetFoodCostMax: settings.targetFoodCostMax,
  };
}

export default function RestaurantSettings({
  view = 'all',
  embedded = false,
}: {
  view?: 'general' | 'tax' | 'all';
  embedded?: boolean;
} = {}): ReactElement {
  const settings = useRestaurantSettings();
  const updateSettings = useUpdateRestaurantSettings();
  const { can } = usePermissions();
  const canRead = can(Permission.SETTINGS_READ);
  const canEdit = can(Permission.RESTAURANT_WRITE);

  const savedAddress = settings.data?.addressDetails ?? null;
  /** An address nobody has started must not block a name change, or anything on the Tax page. */
  const resolver: Resolver<UpdateRestaurantSettingsRequest> = (values, context, options) => {
    const address = values.addressDetails;
    const untouched =
      !savedAddress &&
      ![address?.line1, address?.line2, address?.district, address?.pincode].some((part) =>
        part?.trim(),
      );
    return validateSettings(
      view === 'tax' || untouched ? { ...values, addressDetails: undefined } : values,
      context,
      options,
    );
  };

  const form = useForm<UpdateRestaurantSettingsRequest>({
    resolver,
    defaultValues: {
      name: '',
      gstNumber: '',
      defaultGstRate: 0,
      liquorVatRate: 0,
      addressDetails: EMPTY_ADDRESS,
      maxDiscountPercent: 20,
      serviceChargeEnabled: false,
      serviceChargePercent: 0,
    },
  });
  const { errors, isDirty } = form.formState;
  const serviceChargeEnabled = form.watch('serviceChargeEnabled');

  const taxStateMismatch = gstStateMismatch(
    addressStateFromGstin(form.watch('gstNumber') ?? ''),
    savedAddress?.stateCode,
  );

  useEffect(() => {
    if (settings.data) {
      form.reset(toFormValues(settings.data));
    }
  }, [settings.data, form]);

  const submit = form.handleSubmit(async (values) => {
    try {
      const saved = await updateSettings.mutateAsync(values);
      form.reset(toFormValues(saved));
    } catch {
      // The request hook reports API failures; retain the settings form.
    }
  });

  if (settings.isPending) {
    return (
      <div
        className={
          embedded
            ? 'flex items-center justify-center py-20'
            : 'mx-auto flex max-w-6xl items-center justify-center px-6 py-24'
        }
      >
        <p className="text-sm text-muted-foreground">Loading restaurant settings…</p>
      </div>
    );
  }

  if (settings.isError) {
    return (
      <div
        className={
          embedded
            ? 'flex items-center justify-center py-20'
            : 'mx-auto flex max-w-6xl items-center justify-center px-6 py-24'
        }
      >
        <div className="space-y-4 text-center">
          <p role="alert" className="text-sm text-destructive">
            {getApiErrorMessage(settings.error, 'Unable to load the restaurant settings.')}
          </p>
          <Button type="button" variant="outline" onClick={() => settings.refetch()}>
            Try again
          </Button>
        </div>
      </div>
    );
  }

  const showGeneral = view === 'all' || view === 'general';
  const showTax = view === 'all' || view === 'tax';

  return (
    <div className={embedded ? 'w-full' : 'mx-auto w-full max-w-6xl px-6 py-10 sm:py-14'}>
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Store aria-hidden />
            {view === 'tax' ? 'Tax & discount rules' : 'Basic settings'}
          </CardTitle>
          <CardDescription>
            {canEdit
              ? view === 'tax'
                ? 'Update tax rate and discount ceiling rules.'
                : "Your restaurant's name and the address printed on bills."
              : 'You can view these settings but only a manager or owner can change them.'}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={submit} noValidate>
            <FieldGroup>
              {showGeneral && (
                <>
                  <Field data-invalid={Boolean(errors.name)}>
                    <FieldLabel htmlFor="restaurant-name">Restaurant name</FieldLabel>
                    <Input
                      id="restaurant-name"
                      disabled={!canEdit}
                      aria-invalid={Boolean(errors.name)}
                      {...form.register('name')}
                    />
                    <FieldError>{errors.name?.message}</FieldError>
                  </Field>

                  {settings.data.address && !savedAddress && (
                    <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2.5 text-[13px] text-amber-950 dark:border-amber-900 dark:bg-amber-950/60 dark:text-amber-100">
                      <b>Bills still print your old address:</b> {settings.data.address}. Fill in
                      the fields below to replace it.
                    </p>
                  )}
                  <Controller
                    control={form.control}
                    name="addressDetails"
                    render={({ field }) => (
                      <AddressFields
                        idPrefix="restaurant-address"
                        value={{
                          ...EMPTY_ADDRESS,
                          ...field.value,
                          line2: field.value?.line2 ?? '',
                        }}
                        onChange={field.onChange}
                        errors={{
                          line1: errors.addressDetails?.line1?.message,
                          line2: errors.addressDetails?.line2?.message,
                          stateCode: errors.addressDetails?.stateCode?.message,
                          district: errors.addressDetails?.district?.message,
                          pincode: errors.addressDetails?.pincode?.message,
                        }}
                        gstStateCode={addressStateFromGstin(settings.data.gstNumber ?? '')}
                        disabled={!canEdit}
                      />
                    )}
                  />
                  {view === 'general' && (
                    <FieldDescription>
                      Your GSTIN is on the Tax &amp; discounts page.
                    </FieldDescription>
                  )}
                </>
              )}

              {showTax && (
                <>
                  <Field data-invalid={Boolean(errors.gstNumber)}>
                    <FieldLabel htmlFor="restaurant-gst-number">GST number</FieldLabel>
                    <Input
                      id="restaurant-gst-number"
                      maxLength={GST_NUMBER_MAX_LENGTH}
                      disabled={!canEdit}
                      aria-invalid={Boolean(errors.gstNumber)}
                      {...form.register('gstNumber')}
                    />
                    <FieldDescription>Optional. Leave empty to clear it.</FieldDescription>
                    <FieldError>{errors.gstNumber?.message}</FieldError>
                    {taxStateMismatch && <StateMismatchWarning message={taxStateMismatch} />}
                  </Field>

                  <Field data-invalid={Boolean(errors.defaultGstRate)}>
                    <FieldLabel
                      htmlFor="restaurant-gst-rate"
                      help={{
                        topic: 'Food GST rate',
                        text: 'GST on categories taxed as GST. It applies when you generate a bill.',
                      }}
                    >
                      Food GST rate (%)
                    </FieldLabel>
                    <Input
                      id="restaurant-gst-rate"
                      type="number"
                      inputMode="decimal"
                      step="0.01"
                      min={GST_RATE_MIN}
                      max={GST_RATE_MAX}
                      disabled={!canEdit}
                      aria-invalid={Boolean(errors.defaultGstRate)}
                      {...form.register('defaultGstRate', { valueAsNumber: true })}
                    />
                    <FieldDescription>CGST + SGST, split equally.</FieldDescription>
                    <FieldError>{errors.defaultGstRate?.message}</FieldError>
                  </Field>

                  <Field data-invalid={Boolean(errors.liquorVatRate)}>
                    <FieldLabel
                      htmlFor="restaurant-vat-rate"
                      help={{
                        topic: 'Liquor VAT rate',
                        text: 'Liquor is outside GST and carries state VAT. It applies to categories taxed as Liquor (VAT).',
                      }}
                    >
                      Liquor VAT rate (%)
                    </FieldLabel>
                    <Input
                      id="restaurant-vat-rate"
                      type="number"
                      inputMode="decimal"
                      step="0.01"
                      min={GST_RATE_MIN}
                      max={GST_RATE_MAX}
                      disabled={!canEdit}
                      aria-invalid={Boolean(errors.liquorVatRate)}
                      {...form.register('liquorVatRate', { valueAsNumber: true })}
                    />
                    <FieldDescription>
                      Enter {GST_RATE_MIN}–{GST_RATE_MAX}, up to 2 decimal places.
                    </FieldDescription>
                    <FieldError>{errors.liquorVatRate?.message}</FieldError>
                  </Field>

                  <Field data-invalid={Boolean(errors.maxDiscountPercent)}>
                    <FieldLabel
                      htmlFor="restaurant-discount-cap"
                      help={{
                        topic: 'Staff discount limit',
                        text: "Applies to fixed-amount and percentage discounts, calculated from the bill subtotal before tax. Bigger discounts need a manager's approval.",
                      }}
                    >
                      Staff discount limit (%)
                    </FieldLabel>
                    <Input
                      id="restaurant-discount-cap"
                      type="number"
                      inputMode="decimal"
                      min={0}
                      max={100}
                      step="0.01"
                      disabled={!canEdit}
                      aria-invalid={Boolean(errors.maxDiscountPercent)}
                      {...form.register('maxDiscountPercent', { valueAsNumber: true })}
                    />
                    <FieldDescription>
                      Bigger discounts and complimentary items need a manager&apos;s approval.
                    </FieldDescription>
                    <FieldError>{errors.maxDiscountPercent?.message}</FieldError>
                  </Field>

                  <Field data-invalid={Boolean(errors.serviceChargePercent)}>
                    <div className="flex items-center justify-between gap-3">
                      <FieldLabel htmlFor="restaurant-service-charge">
                        Service charge (%)
                      </FieldLabel>
                      <Controller
                        control={form.control}
                        name="serviceChargeEnabled"
                        render={({ field }) => (
                          <Switch
                            aria-label="Add a service charge to new bills"
                            checked={field.value}
                            onCheckedChange={field.onChange}
                            disabled={!canEdit}
                          />
                        )}
                      />
                    </div>
                    <Input
                      id="restaurant-service-charge"
                      type="number"
                      inputMode="decimal"
                      min={0}
                      max={100}
                      step="0.01"
                      disabled={!canEdit}
                      // Not `disabled`: react-hook-form would drop the value and fail validation.
                      readOnly={!serviceChargeEnabled}
                      className={serviceChargeEnabled ? undefined : 'opacity-50'}
                      aria-invalid={Boolean(errors.serviceChargePercent)}
                      {...form.register('serviceChargePercent', { valueAsNumber: true })}
                    />
                    <FieldDescription>
                      Shown to guests as optional. No GST is charged on it.
                    </FieldDescription>
                    <FieldError>{errors.serviceChargePercent?.message}</FieldError>
                  </Field>

                  <Field
                    data-invalid={Boolean(errors.targetFoodCostMin || errors.targetFoodCostMax)}
                  >
                    <FieldLabel
                      htmlFor="restaurant-food-cost-min"
                      help={{
                        topic: 'Target food cost',
                        text: 'The percentage range used as a benchmark for food cost relative to selling price.',
                      }}
                    >
                      Target food cost (%)
                    </FieldLabel>
                    <div className="flex items-center gap-2">
                      <Input
                        id="restaurant-food-cost-min"
                        type="number"
                        inputMode="decimal"
                        min={1}
                        max={90}
                        step="0.5"
                        className="w-24"
                        disabled={!canEdit}
                        aria-label="Lowest target food cost, percent"
                        {...form.register('targetFoodCostMin', { valueAsNumber: true })}
                      />
                      <span aria-hidden>–</span>
                      <Input
                        type="number"
                        inputMode="decimal"
                        min={1}
                        max={90}
                        step="0.5"
                        className="w-24"
                        disabled={!canEdit}
                        aria-label="Highest target food cost, percent"
                        {...form.register('targetFoodCostMax', { valueAsNumber: true })}
                      />
                    </div>
                    <FieldDescription>
                      Dishes up to the higher number are healthy; up to 7 points above it, watch;
                      beyond that, poor.
                    </FieldDescription>
                    <FieldError>
                      {errors.targetFoodCostMin?.message ?? errors.targetFoodCostMax?.message}
                    </FieldError>
                  </Field>
                </>
              )}

              {canEdit && (
                <div className="flex justify-end pt-2">
                  <Button type="submit" disabled={!isDirty || updateSettings.isPending}>
                    {updateSettings.isPending ? 'Saving…' : 'Save changes'}
                  </Button>
                </div>
              )}
            </FieldGroup>
          </form>
        </CardContent>
      </Card>
      {showGeneral && <LogoSettings />}
      {view === 'all' && canRead && <BillCancellationReasons canEdit={canEdit} />}
    </div>
  );
}
