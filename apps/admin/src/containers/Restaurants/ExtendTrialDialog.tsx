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

import { refusalMessage } from '@/lib/api-error';
import { formatDate } from '@/lib/dates';
import { useChangeSubscription } from '@/services/restaurants';

import { CurrentValue, OverrideDialog, UNCONFIRMED_CHANGE } from './OverrideDialog';
import { extendedEnd, planDates, planEnd, planStatus } from './plan';

const DEFAULT_DAYS = 7;
const MAX_DAYS = 90;

/** "Extend trial", "Extend access" for a paid term, "Restore access" once it's read-only. */
export function extendLabel(restaurant: AdminRestaurantDetail): string {
  const status = planStatus(restaurant);
  if (status === 'Read-only') return 'Restore access';
  return status === 'Trial' ? 'Extend trial' : 'Extend access';
}

export function ExtendTrialDialog({
  restaurant,
  onClose,
}: {
  restaurant: AdminRestaurantDetail;
  onClose: () => void;
}): ReactElement {
  const now = new Date();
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
    defaultValues: { extendTrialDays: DEFAULT_DAYS, reason: '' },
  });
  const days = watch('extendTrialDays') ?? DEFAULT_DAYS;
  const setDays = (value: number): void =>
    setValue('extendTrialDays', value, { shouldValidate: true });

  const title = extendLabel(restaurant);
  const lapsed = planStatus(restaurant) === 'Read-only';
  const currentEnd = planEnd(restaurant);
  const newEnd = formatDate(extendedEnd(restaurant, days, now));

  const onSubmit = handleSubmit((body) =>
    change.mutate(body, {
      onSuccess: (updated) => {
        const end = planEnd(updated);
        const until = end ? formatDate(end) : newEnd;
        toast.success(
          `${lapsed ? 'Access restored until' : 'Extended to'} ${until}. Logged to the audit trail.`,
        );
        onClose();
      },
    }),
  );

  return (
    <OverrideDialog
      title={title}
      restaurantName={restaurant.name}
      confirmLabel={lapsed ? title : 'Extend'}
      canConfirm={isValid}
      pending={change.isPending}
      error={change.isError ? (refusalMessage(change.error) ?? UNCONFIRMED_CHANGE) : null}
      reasonField={register('reason')}
      onSubmit={onSubmit}
      onClose={onClose}
    >
      <CurrentValue
        label={lapsed ? 'Ended' : 'Current end date'}
        value={
          lapsed
            ? `${planDates(restaurant, now).date} · read-only`
            : currentEnd
              ? formatDate(currentEnd)
              : '—'
        }
      />
      <div className="flex items-center justify-between gap-3">
        <span id="extend-days" className="text-sm font-medium">
          {lapsed ? 'Restore for' : 'Extend by'}
        </span>
        <div
          role="group"
          aria-labelledby="extend-days"
          className="inline-flex items-center rounded-lg border bg-card"
        >
          <Button
            type="button"
            variant="ghost"
            size="icon-lg"
            aria-label="One day fewer"
            disabled={days <= 1}
            onClick={() => setDays(days - 1)}
          >
            −
          </Button>
          <output aria-live="polite" className="min-w-18 text-center font-semibold tabular-nums">
            {days} {days === 1 ? 'day' : 'days'}
          </output>
          <Button
            type="button"
            variant="ghost"
            size="icon-lg"
            aria-label="One day more"
            disabled={days >= MAX_DAYS}
            onClick={() => setDays(days + 1)}
          >
            +
          </Button>
        </div>
      </div>
      <p className="rounded-lg bg-foreground px-3.5 py-3 text-background">
        {lapsed ? 'Restore access until' : 'New end date:'}{' '}
        <b className="text-(--amber)">{newEnd}</b>
      </p>
      {lapsed && (
        <p className="text-[12.5px] text-muted-foreground">
          The read-only lock lifts as soon as you save. When this date passes without payment, the
          restaurant goes read-only again.
        </p>
      )}
    </OverrideDialog>
  );
}
