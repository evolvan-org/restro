import { zodResolver } from '@hookform/resolvers/zod';
import {
  type AdminRestaurantDetail,
  type AdminSubscriptionChange,
  adminSubscriptionChangeSchema,
} from '@rms/api-contract';
import { Button } from '@rms/ui/button';
import type { ReactElement } from 'react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';

import { Notice } from '@/components/Notice';
import { refusalMessage } from '@/lib/api-error';
import { formatDate } from '@/lib/dates';
import { useAdminPackages } from '@/services/packages';
import { useChangeSubscription } from '@/services/restaurants';

import { CurrentValue, OverrideDialog, UNCONFIRMED_CHANGE } from './OverrideDialog';
import { INTERVAL_LABELS, planDates, planTerm, runningEnd } from './plan';

export function ChangePlanDialog({
  restaurant,
  onClose,
}: {
  restaurant: AdminRestaurantDetail;
  onClose: () => void;
}): ReactElement {
  const now = new Date();
  const end = runningEnd(restaurant, now);
  const packages = useAdminPackages();
  const change = useChangeSubscription(restaurant.id);
  const {
    register,
    handleSubmit,
    watch,
    setValue,
    formState: { isValid },
  } = useForm<AdminSubscriptionChange>({
    mode: 'onChange',
    resolver: zodResolver(adminSubscriptionChangeSchema),
    defaultValues: {
      packageId: restaurant.package?.id,
      interval: restaurant.interval ?? 'MONTHLY',
      effective: 'NOW',
      reason: '',
    },
  });
  const [packageId, interval, effective] = watch(['packageId', 'interval', 'effective']);
  // An inactive package isn't on sale, but a restaurant can still be on one.
  const choices = (packages.data?.data ?? []).filter(
    (pkg) => pkg.isActive || pkg.id === restaurant.package?.id,
  );

  const onSubmit = handleSubmit((body) =>
    change.mutate(body, {
      onSuccess: () => {
        const name = choices.find((pkg) => pkg.id === body.packageId)?.name ?? 'the new package';
        toast.success(
          body.effective === 'TERM_END'
            ? `Change to ${name} scheduled. Logged to the audit trail.`
            : `Package changed to ${name}. Logged to the audit trail.`,
        );
        onClose();
      },
    }),
  );

  const dates = planDates(restaurant, now);
  const current = restaurant.package
    ? `${restaurant.package.name} · ${planTerm(restaurant)} · ${dates.name.toLowerCase()} ${dates.date}`
    : 'None';

  return (
    <OverrideDialog
      title="Change package"
      restaurantName={restaurant.name}
      confirmLabel="Change package"
      canConfirm={isValid}
      pending={change.isPending}
      error={change.isError ? (refusalMessage(change.error) ?? UNCONFIRMED_CHANGE) : null}
      reasonField={register('reason')}
      onSubmit={onSubmit}
      onClose={onClose}
    >
      <CurrentValue label="Current package" value={current} />
      {packages.isError && !packages.data ? (
        <Notice tone="error">
          Couldn&apos;t load the packages.{' '}
          <button
            type="button"
            className="font-semibold underline"
            onClick={() => void packages.refetch()}
          >
            Try again
          </button>
        </Notice>
      ) : (
        <Choices
          label="Package"
          className="grid-cols-2 sm:grid-cols-4"
          options={choices.map((pkg) => ({ value: pkg.id, label: pkg.name }))}
          value={packageId}
          onChange={(value) => setValue('packageId', value, { shouldValidate: true })}
        />
      )}
      <Choices
        label="Billing term"
        options={[
          { value: 'MONTHLY', label: 'Monthly' },
          { value: 'ANNUAL', label: 'Annual' },
        ]}
        value={interval}
        onChange={(value) => setValue('interval', value, { shouldValidate: true })}
      />
      <Choices
        label="Takes effect"
        options={[
          { value: 'NOW', label: 'Now' },
          { value: 'TERM_END', label: 'At term end', disabled: !end },
        ]}
        value={effective}
        onChange={(value) => setValue('effective', value, { shouldValidate: true })}
      />
      <Notice>
        {effective === 'TERM_END' && end
          ? `The package changes on ${formatDate(end)}. Modules are updated to its list at that time. `
          : `The restaurant's modules are updated to the chosen package's current list. ${
              end
                ? `The end date stays ${formatDate(end)}. `
                : `A new ${INTERVAL_LABELS[interval ?? 'MONTHLY'].toLowerCase()} term starts today. `
            }`}
        Billing isn&apos;t charged here: settle any difference outside Restro.
      </Notice>
    </OverrideDialog>
  );
}

function Choices<T extends string>({
  label,
  options,
  value,
  onChange,
  className = 'grid-cols-2',
}: {
  label: string;
  options: { value: T; label: string; disabled?: boolean }[];
  value: T | undefined;
  onChange: (value: T) => void;
  className?: string;
}): ReactElement {
  return (
    <div role="group" aria-label={label} className="flex flex-col gap-1.5">
      <span aria-hidden="true" className="text-sm font-medium">
        {label}
      </span>
      <div className={`grid gap-1.5 ${className}`}>
        {options.map((option) => (
          <Button
            key={option.value}
            type="button"
            variant="outline"
            disabled={option.disabled}
            aria-pressed={option.value === value}
            onClick={() => onChange(option.value)}
            className="bg-card aria-pressed:border-foreground aria-pressed:bg-foreground aria-pressed:text-background"
          >
            <span className="truncate">{option.label}</span>
          </Button>
        ))}
      </div>
    </div>
  );
}
