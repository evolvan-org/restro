'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import {
  type FloorBoardSettings as FloorBoardSettingsValues,
  floorBoardSettingsSchema,
  type RestaurantSettingsResponse,
} from '@rms/api-contract';
import { Permission } from '@rms/permissions';
import {
  DEFAULT_ARRIVING_SOON_MINUTES,
  DEFAULT_CLEANING_TARGET_MINUTES,
  DEFAULT_RESERVATION_GRACE_MINUTES,
  DEFAULT_TURN_TARGET_MINUTES,
  MAX_ARRIVING_SOON_MINUTES,
  MAX_CLEANING_TARGET_MINUTES,
  MAX_RESERVATION_GRACE_MINUTES,
  MAX_TURN_TARGET_MINUTES,
  MIN_ARRIVING_SOON_MINUTES,
  MIN_CLEANING_TARGET_MINUTES,
  MIN_RESERVATION_GRACE_MINUTES,
  MIN_TURN_TARGET_MINUTES,
} from '@rms/shared';
import { Timer } from 'lucide-react';
import { type ReactElement, type ReactNode, useEffect } from 'react';
import { useForm } from 'react-hook-form';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import usePermissions from '@/hooks/auth/usePermissions';
import { getApiErrorMessage } from '@/lib/api-error';
import {
  useRestaurantSettings,
  useUpdateFloorBoardSettings,
} from '@/services/api/requests/restaurant-settings';

type FieldName = keyof FloorBoardSettingsValues;

type ThresholdField = {
  name: FieldName;
  label: string;
  help: string;
  description: ReactNode;
  min: number;
  max: number;
};

const FIELDS: readonly ThresholdField[] = [
  {
    name: 'turnTargetMinutes',
    label: 'Turn target (minutes)',
    help: 'How long a party can stay seated before the floor board flags the table.',
    description: 'An occupied table is flagged as seated too long after this many minutes.',
    min: MIN_TURN_TARGET_MINUTES,
    max: MAX_TURN_TARGET_MINUTES,
  },
  {
    name: 'cleaningTargetMinutes',
    label: 'Cleaning target (minutes)',
    help: 'How long a table can wait to be cleaned before the floor board flags it.',
    description: 'A table in Needs cleaning is flagged as overdue after this many minutes.',
    min: MIN_CLEANING_TARGET_MINUTES,
    max: MAX_CLEANING_TARGET_MINUTES,
  },
  {
    name: 'arrivingSoonMinutes',
    label: 'Arriving-soon window (minutes)',
    help: 'How early before a booking the floor board flags the reserved table.',
    description: 'A reserved table is flagged when the booked guest is due within this window.',
    min: MIN_ARRIVING_SOON_MINUTES,
    max: MAX_ARRIVING_SOON_MINUTES,
  },
  {
    name: 'reservationGraceMinutes',
    label: 'Late arrival grace (minutes)',
    help: 'How long after the booked time a reservation remains within its grace window.',
    description: (
      <>
        A reserved table stays Reserved this long after the booking time. If the guest still
        hasn&apos;t arrived, the booking is marked as a no-show and the table is freed.
      </>
    ),
    min: MIN_RESERVATION_GRACE_MINUTES,
    max: MAX_RESERVATION_GRACE_MINUTES,
  },
];

const DEFAULT_VALUES: FloorBoardSettingsValues = {
  turnTargetMinutes: DEFAULT_TURN_TARGET_MINUTES,
  cleaningTargetMinutes: DEFAULT_CLEANING_TARGET_MINUTES,
  arrivingSoonMinutes: DEFAULT_ARRIVING_SOON_MINUTES,
  reservationGraceMinutes: DEFAULT_RESERVATION_GRACE_MINUTES,
};

function toFormValues(settings: RestaurantSettingsResponse): FloorBoardSettingsValues {
  return {
    turnTargetMinutes: settings.turnTargetMinutes,
    cleaningTargetMinutes: settings.cleaningTargetMinutes,
    arrivingSoonMinutes: settings.arrivingSoonMinutes,
    reservationGraceMinutes: settings.reservationGraceMinutes,
  };
}

/** Settings → Floor → Floor board (REST-150): the table-status timings behind the attention flags. */
export default function FloorBoardSettings(): ReactElement {
  const settings = useRestaurantSettings();
  const update = useUpdateFloorBoardSettings();
  const { can } = usePermissions();
  const canEdit = can(Permission.RESTAURANT_WRITE);

  const form = useForm<FloorBoardSettingsValues>({
    resolver: zodResolver(floorBoardSettingsSchema),
    defaultValues: DEFAULT_VALUES,
  });
  const { errors, isDirty } = form.formState;

  useEffect(() => {
    if (settings.data) form.reset(toFormValues(settings.data));
  }, [settings.data, form]);

  const submit = form.handleSubmit(async (values) => {
    try {
      const saved = await update.mutateAsync(values);
      form.reset(saved);
    } catch {
      // The request hook reports API failures; keep the form as entered.
    }
  });

  if (settings.isPending) {
    return (
      <div className="flex items-center justify-center py-20">
        <p className="text-sm text-muted-foreground">Loading floor board settings…</p>
      </div>
    );
  }

  if (settings.isError) {
    return (
      <div className="flex items-center justify-center py-20">
        <div className="space-y-4 text-center">
          <p role="alert" className="text-sm text-destructive">
            {getApiErrorMessage(settings.error, 'Unable to load the floor board settings.')}
          </p>
          <Button type="button" variant="outline" onClick={() => settings.refetch()}>
            Try again
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full">
      <div className="mb-6">
        <h2 className="text-xl font-bold tracking-tight">Floor board</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Set when the live floor board flags a table for attention.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Timer aria-hidden />
            Table status timings
          </CardTitle>
          <CardDescription>
            {canEdit
              ? 'Changes show on the floor board at its next refresh.'
              : 'You can view these settings but only a manager or owner can change them.'}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={submit} noValidate>
            <FieldGroup>
              {FIELDS.map((field) => {
                const id = `floor-board-${field.name}`;
                const error = errors[field.name];
                return (
                  <Field key={field.name} data-invalid={Boolean(error)}>
                    <FieldLabel htmlFor={id} help={{ topic: field.label, text: field.help }}>
                      {field.label}
                    </FieldLabel>
                    <Input
                      id={id}
                      type="number"
                      inputMode="numeric"
                      min={field.min}
                      max={field.max}
                      step="1"
                      className="w-24"
                      disabled={!canEdit}
                      aria-invalid={Boolean(error)}
                      {...form.register(field.name, { valueAsNumber: true })}
                    />
                    <FieldDescription>
                      {field.description} Between {field.min} and {field.max}.
                    </FieldDescription>
                    <FieldError>{error?.message}</FieldError>
                  </Field>
                );
              })}

              {canEdit && (
                <div className="flex justify-end pt-2">
                  <Button type="submit" disabled={!isDirty || update.isPending}>
                    {update.isPending ? 'Saving…' : 'Save changes'}
                  </Button>
                </div>
              )}
            </FieldGroup>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
