'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import {
  type AdminPackage,
  type AdminPackageCreate,
  adminPackageCreateSchema,
  type AdminPackageWrite,
} from '@rms/api-contract';
import type { Feature } from '@rms/entitlements';
import { formatRupees, paiseToRupees } from '@rms/shared';
import { Button, buttonVariants } from '@rms/ui/button';
import { Field, FieldError, FieldLabel } from '@rms/ui/field';
import { Input } from '@rms/ui/input';
import { Switch } from '@rms/ui/switch';
import { Textarea } from '@rms/ui/textarea';
import { Lock } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type ReactElement, type ReactNode, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { toast } from 'sonner';

import { LoadError } from '@/components/LoadError';
import { Notice } from '@/components/Notice';
import { refusalMessage } from '@/lib/api-error';
import { useAdminSession } from '@/lib/auth';
import { MODULE_TOTAL, moduleCount } from '@/lib/modules';
import { useAdminPackages, useCreatePackage, useUpdatePackage } from '@/services/packages';

import { FeatureChecklist } from './FeatureChecklist';
import { RupeeInput } from './RupeeInput';

const ANNUAL_MONTHS = 10;
const NO_FEATURES: Feature[] = [];
const PRICE_ERROR = { message: 'Enter a price between ₹0 and ₹1,00,00,000.' };

/**
 * Opens on data fetched for this visit, never on an older cached copy, then keeps that copy as what
 * the edits are compared with: a later refetch must not change it under the form.
 */
export function EditPackage({ id }: { id: string }): ReactElement {
  const packages = useAdminPackages({ refetchOnMount: 'always' });
  const [opened, setOpened] = useState<AdminPackage | null>(null);
  const fresh = packages.isFetchedAfterMount && !packages.isError;
  const pkg = fresh ? packages.data?.data.find((item) => item.id === id) : undefined;
  if (!opened && pkg) setOpened(pkg);

  if (opened) return <EditForm pkg={opened} />;
  if (packages.isError) {
    return (
      <LoadError
        title="Couldn't load this package"
        path="/admin/packages"
        error={packages.error}
        failedAt={packages.errorUpdatedAt}
        onRetry={() => void packages.refetch()}
      />
    );
  }
  return (
    <EditorFrame heading={fresh ? 'Package not found' : 'Edit package'}>
      {fresh ? (
        <p className="text-muted-foreground">It may have been removed. Go back to the list.</p>
      ) : (
        <div role="status" aria-label="Loading package" className="flex flex-wrap gap-5">
          <div className="h-96 flex-[1_1_300px] animate-pulse rounded-[10px] bg-muted lg:max-w-95" />
          <div className="h-96 flex-[999_1_420px] animate-pulse rounded-[10px] bg-muted" />
        </div>
      )}
    </EditorFrame>
  );
}

/** Only what was edited, so saving can't put back a value someone else has changed since. */
function changedFields(
  pkg: AdminPackage,
  {
    name,
    description,
    monthlyPricePaise,
    annualPricePaise,
    features,
    isActive,
  }: AdminPackageCreate,
): AdminPackageWrite {
  const sameFeatures =
    features.length === pkg.features.length && features.every((key) => pkg.features.includes(key));
  return {
    ...(name !== pkg.name && { name }),
    ...((description ?? '') !== (pkg.description ?? '') && { description }),
    ...(monthlyPricePaise !== pkg.monthlyPricePaise && { monthlyPricePaise }),
    ...(annualPricePaise !== pkg.annualPricePaise && { annualPricePaise }),
    ...(!sameFeatures && { features }),
    ...(isActive !== pkg.isActive && { isActive }),
  };
}

function EditForm({ pkg }: { pkg: AdminPackage }): ReactElement {
  const update = useUpdatePackage(pkg.id);
  return (
    <PackageForm
      pkg={pkg}
      error={update.error}
      onSave={async (values) => {
        const changes = changedFields(pkg, values);
        if (Object.keys(changes).length === 0) return;
        await update.mutateAsync(changes);
        toast.success(
          `${values.name} saved. New subscribers get it from now on; existing restaurants are unchanged.`,
        );
      }}
    />
  );
}

/** The API derives the package's key from its name. */
export function NewPackage(): ReactElement {
  const create = useCreatePackage();
  return (
    <PackageForm
      pkg={null}
      error={create.error}
      onSave={async (values) => {
        await create.mutateAsync(values);
        toast.success(
          values.isActive
            ? `${values.name} created and shown on the Plans page.`
            : `${values.name} created as inactive. It stays hidden from the Plans page.`,
        );
      }}
    />
  );
}

function PackageForm({
  pkg,
  error,
  onSave,
}: {
  pkg: AdminPackage | null;
  error: Error | null;
  onSave: (values: AdminPackageCreate) => Promise<void>;
}): ReactElement {
  const router = useRouter();
  const { admin } = useAdminSession();
  const {
    control,
    register,
    handleSubmit,
    watch,
    setValue,
    formState: { errors, isSubmitting, dirtyFields },
  } = useForm<AdminPackageCreate>({
    resolver: zodResolver(adminPackageCreateSchema),
    defaultValues: {
      name: pkg?.name ?? '',
      description: pkg?.description ?? '',
      monthlyPricePaise: pkg?.monthlyPricePaise ?? NaN,
      annualPricePaise: pkg?.annualPricePaise ?? NaN,
      features: pkg?.features ?? NO_FEATURES,
      isActive: pkg?.isActive ?? false,
    },
  });
  const [name, monthly, features, isActive] = watch([
    'name',
    'monthlyPricePaise',
    'features',
    'isActive',
  ]);

  const heading = pkg ? `Edit ${pkg.name}` : 'New package';
  if (admin?.role !== 'SUPER_ADMIN') {
    return (
      <EditorFrame heading={heading}>
        <Notice>Your account is read-only. Ask a platform admin to change packages.</Notice>
      </EditorFrame>
    );
  }

  const isAllAccess = pkg?.isAllAccess ?? false;
  const saved = pkg?.features ?? NO_FEATURES;
  const changedCount =
    features.filter((key) => !saved.includes(key)).length +
    saved.filter((key) => !features.includes(key)).length;
  const incomplete = !pkg && (!name.trim() || !monthly);

  const onSubmit = handleSubmit(async (values) => {
    try {
      await onSave(values);
      router.push('/packages');
    } catch {
      // Shown above the buttons from the mutation's `error`; the edits stay in the form.
    }
  });

  return (
    <EditorFrame heading={heading}>
      <form noValidate onSubmit={onSubmit} className="flex flex-col gap-4.5">
        {isAllAccess ? (
          <div className="flex items-center gap-3 rounded-[10px] bg-foreground px-4 py-3.5 text-[13.5px] text-background">
            <Lock aria-hidden="true" className="size-5 shrink-0 text-(--amber)" />
            <p>
              <b>{pkg?.name} includes everything.</b> Every module is on and can&apos;t be switched
              off, and modules Restro releases later join {pkg?.name} automatically. You can still
              edit its name, description and prices.
            </p>
          </div>
        ) : (
          <Notice>
            <b>Changes apply to new subscribers only.</b>{' '}
            {pkg
              ? 'Existing restaurants keep their current features.'
              : 'No restaurant is on this package yet. Once it is active, new subscribers can choose it on the Plans page.'}{' '}
            {pkg &&
              pkg.restaurantCount > 0 &&
              `${pkg.restaurantCount} ${
                pkg.restaurantCount === 1 ? 'restaurant is' : 'restaurants are'
              } on ${pkg.name} today. `}
            {pkg &&
              changedCount > 0 &&
              `${changedCount} ${changedCount === 1 ? 'module' : 'modules'} changed since the last save.`}
          </Notice>
        )}

        <div className="flex flex-wrap items-start gap-5">
          <section className="flex flex-[1_1_300px] flex-col gap-3.5 rounded-[10px] border bg-card p-5 lg:max-w-95">
            <h2 className="text-[15px] font-bold">Details</h2>
            <Field data-invalid={Boolean(errors.name)} className="gap-1.5">
              <FieldLabel htmlFor="package-name">Name</FieldLabel>
              <Input
                id="package-name"
                placeholder="e.g. Gold Lite"
                maxLength={100}
                aria-invalid={Boolean(errors.name)}
                {...register('name')}
              />
              <FieldError errors={[errors.name]} />
            </Field>
            <Field data-invalid={Boolean(errors.description)} className="gap-1.5">
              <FieldLabel htmlFor="package-description">Description</FieldLabel>
              <Textarea
                id="package-description"
                placeholder="One line shown on the plan card"
                maxLength={500}
                aria-invalid={Boolean(errors.description)}
                {...register('description')}
              />
              <FieldError errors={[errors.description]} />
            </Field>
            <div className="grid grid-cols-2 items-start gap-3">
              <Field data-invalid={Boolean(errors.monthlyPricePaise)} className="gap-1.5">
                <FieldLabel htmlFor="package-monthly">Monthly (₹)</FieldLabel>
                <Controller
                  control={control}
                  name="monthlyPricePaise"
                  render={({ field: { onChange, ...field } }) => (
                    <RupeeInput
                      {...field}
                      id="package-monthly"
                      placeholder="0"
                      aria-invalid={Boolean(errors.monthlyPricePaise)}
                      onChange={(paise) => {
                        onChange(paise);
                        // A new package's annual price follows until it's typed in.
                        if (!pkg && !dirtyFields.annualPricePaise) {
                          setValue('annualPricePaise', paise * ANNUAL_MONTHS);
                        }
                      }}
                    />
                  )}
                />
                <FieldError errors={[errors.monthlyPricePaise && PRICE_ERROR]} />
              </Field>
              <Field data-invalid={Boolean(errors.annualPricePaise)} className="gap-1.5">
                <FieldLabel htmlFor="package-annual">Annual (₹)</FieldLabel>
                <Controller
                  control={control}
                  name="annualPricePaise"
                  render={({ field }) => (
                    <RupeeInput
                      {...field}
                      id="package-annual"
                      placeholder="10 × monthly"
                      aria-invalid={Boolean(errors.annualPricePaise)}
                    />
                  )}
                />
                <FieldError errors={[errors.annualPricePaise && PRICE_ERROR]} />
              </Field>
            </div>
            <p className="text-[12.5px] text-muted-foreground">
              Ex-GST, per restaurant.{' '}
              {pkg
                ? `Annual is usually 10 × monthly (two months free)${
                    monthly > 0 ? `: ${formatRupees(paiseToRupees(monthly * ANNUAL_MONTHS))}.` : '.'
                  }`
                : 'Annual fills in as 10 × monthly (two months free). You can change it.'}
            </p>
            {!isAllAccess && (
              <div className="flex items-start gap-3 border-t pt-3.5">
                <div className="flex grow flex-col gap-0.5">
                  <span className="text-sm font-medium">Active</span>
                  <span className="text-[12.5px] text-muted-foreground">
                    Inactive packages are hidden from the Plans page.
                  </span>
                </div>
                <Switch
                  aria-label="Active"
                  checked={isActive}
                  onCheckedChange={(on) => setValue('isActive', on)}
                />
              </div>
            )}
          </section>
          <section className="flex min-w-0 flex-[999_1_420px] flex-col gap-4 rounded-[10px] border bg-card p-5">
            <div className="flex items-baseline justify-between gap-3">
              <h2 className="text-[15px] font-bold">Modules</h2>
              <span className="text-[13px] text-muted-foreground">
                {isAllAccess ? MODULE_TOTAL : moduleCount(features.length)} of {MODULE_TOTAL}{' '}
                included
              </span>
            </div>
            <FeatureChecklist
              value={features}
              saved={saved}
              isAllAccess={isAllAccess}
              onChange={(next) => setValue('features', next)}
            />
          </section>
        </div>

        <div className="flex flex-col gap-3 border-t pt-4">
          {error && !isSubmitting && (
            <Notice tone="error">
              <b>Couldn&apos;t save {name.trim() || 'the package'}.</b>{' '}
              {refusalMessage(error) ??
                "The server didn't confirm the change. Your edits are still here: check the Packages list, then try saving again."}
            </Notice>
          )}
          <div className="flex flex-wrap items-center justify-end gap-2">
            <span className="mr-auto text-[12.5px] text-muted-foreground">
              {incomplete
                ? 'Add a name and a monthly price to save.'
                : !isAllAccess && !isActive
                  ? 'Saved as inactive: hidden from the Plans page until you switch it on.'
                  : ''}
            </span>
            <Link
              href="/packages"
              className={buttonVariants({ variant: 'outline', className: 'border-border!' })}
            >
              Cancel
            </Link>
            <Button type="submit" disabled={incomplete || isSubmitting}>
              {isSubmitting ? 'Saving…' : pkg ? 'Save changes' : 'Create package'}
            </Button>
          </div>
        </div>
      </form>
    </EditorFrame>
  );
}

function EditorFrame({
  heading,
  children,
}: {
  heading: string;
  children: ReactNode;
}): ReactElement {
  return (
    <div className="flex flex-col gap-4.5">
      <div>
        <Link
          href="/packages"
          className="text-[13px] font-medium text-muted-foreground hover:text-primary hover:underline"
        >
          ← Packages
        </Link>
        <h1 className="mt-1.5 text-[26px] leading-tight font-bold tracking-tight">{heading}</h1>
      </div>
      {children}
    </div>
  );
}
