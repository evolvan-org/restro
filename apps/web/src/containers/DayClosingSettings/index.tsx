'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import {
  type DayClosingSettings as DayClosingSettingsValues,
  dayClosingSettingsSchema,
} from '@rms/api-contract';
import { Permission } from '@rms/permissions';
import { MAX_DAY_CLOSING_CUTOFF_MINUTE, MIN_DAY_CLOSING_CUTOFF_MINUTE } from '@rms/shared';
import { CalendarClock } from 'lucide-react';
import { type ReactElement, useEffect } from 'react';
import { Controller, useForm } from 'react-hook-form';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import usePermissions from '@/hooks/auth/usePermissions';
import { getApiErrorMessage } from '@/lib/api-error';
import {
  useDayClosingSettings,
  useUpdateDayClosingSettings,
} from '@/services/api/requests/restaurant-settings';

const DEFAULT_VALUES: DayClosingSettingsValues = { cutoffMinute: 240, cashVarianceAlert: '100.00' };

function minutesToTime(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return `${String(hours).padStart(2, '0')}:${String(rest).padStart(2, '0')}`;
}

function timeToMinutes(value: string): number {
  const [hours = '0', minutes = '0'] = value.split(':');
  return Number(hours) * 60 + Number(minutes);
}

/** Settings → Billing → Day closing (REST-131): when the business day rolls over. */
export default function DayClosingSettings(): ReactElement {
  const settings = useDayClosingSettings();
  const update = useUpdateDayClosingSettings();
  const { can } = usePermissions();
  const canEdit = can(Permission.RESTAURANT_WRITE);

  const form = useForm<DayClosingSettingsValues>({
    resolver: zodResolver(dayClosingSettingsSchema),
    defaultValues: DEFAULT_VALUES,
  });
  const { errors, isDirty } = form.formState;

  useEffect(() => {
    if (settings.data) form.reset(settings.data);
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
        <p className="text-sm text-muted-foreground">Loading day closing settings…</p>
      </div>
    );
  }

  if (settings.isError) {
    return (
      <div className="flex items-center justify-center py-20">
        <div className="space-y-4 text-center">
          <p role="alert" className="text-sm text-destructive">
            {getApiErrorMessage(settings.error, 'Unable to load the day closing settings.')}
          </p>
          <Button type="button" variant="outline" onClick={() => settings.refetch()}>
            Try again
          </Button>
        </div>
      </div>
    );
  }

  const cutoffError = errors.cutoffMinute;
  const varianceError = errors.cashVarianceAlert;

  return (
    <div className="w-full">
      <div className="mb-6">
        <h2 className="text-xl font-bold tracking-tight">Day closing</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Choose when your trading day ends and when a cash difference needs a note.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <CalendarClock aria-hidden />
            Business day
          </CardTitle>
          <CardDescription>
            {canEdit
              ? 'Changes apply to new sales only.'
              : 'You can view these settings but only a manager or owner can change them.'}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={submit} noValidate>
            <FieldGroup>
              <Field data-invalid={Boolean(cutoffError)}>
                <FieldLabel
                  htmlFor="day-closing-cutoff"
                  help={{
                    topic: 'Day closing cutoff',
                    text: 'Sales before this time belong to the previous business day.',
                  }}
                >
                  Day closing cutoff
                </FieldLabel>
                <Controller
                  control={form.control}
                  name="cutoffMinute"
                  render={({ field }) => (
                    <Input
                      id="day-closing-cutoff"
                      type="time"
                      step={900}
                      min={minutesToTime(MIN_DAY_CLOSING_CUTOFF_MINUTE)}
                      max={minutesToTime(MAX_DAY_CLOSING_CUTOFF_MINUTE)}
                      className="w-32"
                      disabled={!canEdit}
                      aria-invalid={Boolean(cutoffError)}
                      value={minutesToTime(field.value)}
                      onBlur={field.onBlur}
                      onChange={(event) => {
                        if (event.target.value) field.onChange(timeToMinutes(event.target.value));
                      }}
                    />
                  )}
                />
                <FieldDescription>
                  Sales before this time belong to the previous business day. Changing it affects
                  new sales only. Between 00:00 and 08:00.
                </FieldDescription>
                <FieldError>{cutoffError?.message}</FieldError>
              </Field>

              <Field data-invalid={Boolean(varianceError)}>
                <FieldLabel
                  htmlFor="day-closing-variance"
                  help={{
                    topic: 'Cash variance alert',
                    text: 'A difference between counted and expected cash above this needs a note to close the day.',
                  }}
                >
                  Cash variance alert (₹)
                </FieldLabel>
                <Input
                  id="day-closing-variance"
                  inputMode="decimal"
                  className="w-32"
                  disabled={!canEdit}
                  aria-invalid={Boolean(varianceError)}
                  {...form.register('cashVarianceAlert')}
                />
                <FieldDescription>
                  Closing the day with a cash difference above this amount, short or over, needs a
                  note. Use two decimals, for example 100.00.
                </FieldDescription>
                <FieldError>{varianceError?.message}</FieldError>
              </Field>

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
