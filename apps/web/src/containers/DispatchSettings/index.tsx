'use client';

import type { DispatchSettings as DispatchSettingsValues } from '@rms/api-contract';
import { Permission } from '@rms/permissions';
import { HandPlatter } from 'lucide-react';
import { type FormEvent, type ReactElement, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Switch } from '@/components/ui/switch';
import usePermissions from '@/hooks/auth/usePermissions';
import { getApiErrorMessage } from '@/lib/api-error';
import {
  useDispatchSettings,
  useUpdateDispatchSettings,
} from '@/services/api/requests/restaurant-settings';

const ROWS: readonly { name: keyof DispatchSettingsValues; label: string; description: string }[] =
  [
    {
      name: 'kitchenEnabled',
      label: 'Kitchen orders',
      description: 'Food goes to the Dispatch screen when the kitchen marks it ready.',
    },
    {
      name: 'barEnabled',
      label: 'Bar orders',
      description:
        'When off, the bar sends drinks straight to the table and completes its own tickets.',
    },
  ];

/** Settings → Order dispatch (REST-180): which stations send ready orders to the Dispatch screen. */
export default function DispatchSettings(): ReactElement {
  const settings = useDispatchSettings();
  const update = useUpdateDispatchSettings();
  const canEdit = usePermissions().can(Permission.RESTAURANT_WRITE);
  // Only what was changed here, so a background refresh never undoes an unsaved switch.
  const [changes, setChanges] = useState<Partial<DispatchSettingsValues>>({});

  if (settings.isPending) {
    return (
      <div className="flex items-center justify-center py-20">
        <p className="text-sm text-muted-foreground">Loading order dispatch settings…</p>
      </div>
    );
  }

  if (!settings.data) {
    return (
      <div className="flex items-center justify-center py-20">
        <div className="space-y-4 text-center">
          <p role="alert" className="text-sm text-destructive">
            {getApiErrorMessage(settings.error, 'Unable to load the order dispatch settings.')}
          </p>
          <Button type="button" variant="outline" onClick={() => settings.refetch()}>
            Try again
          </Button>
        </div>
      </div>
    );
  }

  const saved = settings.data;
  const values: DispatchSettingsValues = { ...saved, ...changes };
  const isDirty = ROWS.some(({ name }) => values[name] !== saved[name]);

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();
    try {
      await update.mutateAsync(values);
      setChanges({});
    } catch {
      // The request hook reports API failures; keep the switches as set.
    }
  }

  return (
    <div className="w-full">
      <div className="mb-6">
        <h2 className="text-xl font-bold tracking-tight">Order dispatch</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Check ready orders at a dispatch table before they go to guests.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <HandPlatter aria-hidden />
            Orders that go through dispatch
          </CardTitle>
          <CardDescription>
            {canEdit
              ? 'Managers and captains can send orders by default. Change this in Team & roles.'
              : 'You can view these settings but only a manager or owner can change them.'}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={submit}>
            <div className="divide-y divide-border">
              {ROWS.map(({ name, label, description }) => (
                <div key={name} className="flex items-center justify-between gap-5 py-4">
                  <div>
                    <p className="font-semibold">{label}</p>
                    <p className="mt-0.5 text-sm text-muted-foreground">{description}</p>
                  </div>
                  <Switch
                    aria-label={`${label} go through dispatch`}
                    checked={values[name]}
                    disabled={!canEdit || update.isPending}
                    onCheckedChange={(checked) =>
                      setChanges((current) => ({ ...current, [name]: checked }))
                    }
                  />
                </div>
              ))}
            </div>
            {canEdit && (
              <div className="flex justify-end pt-2">
                <Button type="submit" disabled={!isDirty || update.isPending}>
                  {update.isPending ? 'Saving…' : 'Save changes'}
                </Button>
              </div>
            )}
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
