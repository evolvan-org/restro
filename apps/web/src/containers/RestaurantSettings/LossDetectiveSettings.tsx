'use client';

import type { LossSettings, ServicePeriod, UpdateLossSettingsRequest } from '@rms/api-contract';
import { Permission } from '@rms/permissions';
import { Plus, Trash2 } from 'lucide-react';
import { type ReactElement, useState } from 'react';

import { Button } from '@/components/ui/button';
import { ContextualHelp } from '@/components/ui/contextual-help';
import { Input } from '@/components/ui/input';
import { Switch } from '@/containers/Waste/WasteSettings';
import usePermissionGuard from '@/hooks/auth/usePermissionGuard';
import usePermissions from '@/hooks/auth/usePermissions';
import { minutesToTime, timeToMinutes } from '@/lib/time-of-day';
import {
  useCreateServicePeriod,
  useDeleteServicePeriod,
  useLossSettings,
  useServicePeriods,
  useUpdateLossSettings,
  useUpdateServicePeriod,
} from '@/services/api/requests/loss';

const FIELDS: {
  key: 'tolerancePct' | 'criticalPct' | 'criticalMinAmount' | 'flagLargeDiscountPct';
  label: string;
  hint: string;
  help: string;
  suffix: string;
}[] = [
  {
    key: 'tolerancePct',
    label: 'Tolerance',
    hint: 'Variance allowed before an ingredient is flagged.',
    help: 'An ingredient’s own tolerance takes precedence over this default.',
    suffix: '%',
  },
  {
    key: 'criticalPct',
    label: 'Critical at',
    hint: 'A variance at or above this opens a case …',
    help: 'A case also has to meet the minimum loss amount.',
    suffix: '%',
  },
  {
    key: 'criticalMinAmount',
    label: '… and at least',
    hint: 'Lost in the window, so small items never open cases.',
    help: 'A loss below this amount can still appear as a variance.',
    suffix: '₹',
  },
  {
    key: 'flagLargeDiscountPct',
    label: 'Large discount',
    hint: 'A discount of at least this share of the subtotal raises a live flag.',
    help: 'The threshold uses the subtotal before discount, not the final bill total.',
    suffix: '%',
  },
];

/** Settings → Loss Detective (REST-94): thresholds, blind counts, flag limits, service periods. */
export default function LossDetectiveSettings(): ReactElement | null {
  const allowed = usePermissionGuard([Permission.LOSS_READ]);
  const { can } = usePermissions();
  const settings = useLossSettings(allowed);
  if (!allowed) return null;
  const editable = can(Permission.LOSS_MANAGE);
  return (
    <div className="w-full space-y-8">
      <div>
        <h2 className="text-xl font-bold tracking-tight">Loss Detective</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          When an ingredient&apos;s gap between counts becomes a case, and what raises a live flag.
        </p>
      </div>
      {settings.data ? (
        <ThresholdsForm
          key={JSON.stringify(settings.data)}
          settings={settings.data}
          editable={editable}
        />
      ) : (
        <p className="text-sm text-muted-foreground">Loading…</p>
      )}
      <ServicePeriods editable={can(Permission.RESTAURANT_WRITE)} />
    </div>
  );
}

function ThresholdsForm({
  settings,
  editable,
}: {
  settings: LossSettings;
  editable: boolean;
}): ReactElement {
  const update = useUpdateLossSettings();
  const [values, setValues] = useState(settings);
  const changes: UpdateLossSettingsRequest = {};
  for (const field of FIELDS) {
    if (Number(values[field.key]) !== Number(settings[field.key]))
      changes[field.key] = values[field.key];
  }
  if (values.blindCountDefault !== settings.blindCountDefault)
    changes.blindCountDefault = values.blindCountDefault;
  if (values.flagRepeatedVoids !== settings.flagRepeatedVoids)
    changes.flagRepeatedVoids = values.flagRepeatedVoids;
  const dirty = Object.keys(changes).length > 0;

  return (
    <form
      className="space-y-5 rounded-xl border bg-card p-5"
      onSubmit={(event) => {
        event.preventDefault();
        if (dirty) update.mutate(changes);
      }}
    >
      <div className="grid gap-5 sm:grid-cols-2">
        {FIELDS.map((field) => (
          <div key={field.key} className="flex flex-col gap-1.5">
            <div className="flex items-center gap-1">
              <label htmlFor={`loss-threshold-${field.key}`} className="text-sm font-medium">
                {field.label}
              </label>
              <ContextualHelp topic={field.label} besideLabel>
                {field.help}
              </ContextualHelp>
            </div>
            <span className="flex items-center gap-2">
              {field.suffix === '₹' && <span className="text-sm text-muted-foreground">₹</span>}
              <Input
                inputMode="decimal"
                className="max-w-32"
                disabled={!editable || update.isPending}
                id={`loss-threshold-${field.key}`}
                value={values[field.key]}
                onChange={(event) => setValues({ ...values, [field.key]: event.target.value })}
              />
              {field.suffix === '%' && <span className="text-sm text-muted-foreground">%</span>}
            </span>
            <span className="text-xs text-muted-foreground">{field.hint}</span>
          </div>
        ))}
        <label className="flex flex-col gap-1.5">
          <span className="text-sm font-medium">Repeated voids</span>
          <span className="flex items-center gap-2">
            <Input
              inputMode="numeric"
              className="max-w-32"
              disabled={!editable || update.isPending}
              value={String(values.flagRepeatedVoids)}
              onChange={(event) =>
                setValues({ ...values, flagRepeatedVoids: Number(event.target.value) || 0 })
              }
            />
            <span className="text-sm text-muted-foreground">voids</span>
          </span>
          <span className="text-xs text-muted-foreground">
            By one person in one service period raises a live flag.
          </span>
        </label>
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center gap-1">
            <span className="text-sm font-medium">Blind counts</span>
            <ContextualHelp topic="Blind counts">
              New blind counts hide the expected quantity from counters until they submit.
            </ContextualHelp>
          </div>
          <span className="flex items-center gap-3">
            <Switch
              checked={values.blindCountDefault}
              label="Hide expected quantities on new stock counts"
              disabled={!editable || update.isPending}
              onChange={(next) => setValues({ ...values, blindCountDefault: next })}
            />
            <span className="text-sm">{values.blindCountDefault ? 'On' : 'Off'}</span>
          </span>
          <span className="text-xs text-muted-foreground">
            Counters don&apos;t see the expected quantity until they submit.
          </span>
        </div>
      </div>
      {editable && (
        <div className="flex justify-end">
          <Button type="submit" disabled={!dirty || update.isPending}>
            {update.isPending ? 'Saving…' : 'Save'}
          </Button>
        </div>
      )}
    </form>
  );
}

function ServicePeriods({ editable }: { editable: boolean }): ReactElement {
  const periods = useServicePeriods();
  const create = useCreateServicePeriod();
  const remove = useDeleteServicePeriod();
  const [draft, setDraft] = useState({ name: '', start: '', end: '' });
  const start = timeToMinutes(draft.start);
  const end = timeToMinutes(draft.end);
  const valid =
    draft.name.trim() && start !== null && end !== null && start < 1440 && start !== end;

  return (
    <section className="space-y-3" aria-label="Service periods">
      <div>
        <h3 className="text-base font-semibold">Service periods</h3>
        <p className="text-sm text-muted-foreground">
          Loss Detective groups voids and gaps by these windows (restaurant time). An end before the
          start runs past midnight.
        </p>
      </div>
      <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b text-left text-xs text-muted-foreground uppercase">
              <th className="px-4 py-3 font-medium">Name</th>
              <th className="px-4 py-3 font-medium">Starts</th>
              <th className="px-4 py-3 font-medium">Ends</th>
              {editable && <th className="px-4 py-3" aria-label="Actions" />}
            </tr>
          </thead>
          <tbody>
            {(periods.data ?? []).map((period) => (
              <PeriodRow
                key={`${period.id}-${period.startMinute}-${period.endMinute}`}
                period={period}
                editable={editable}
                onDelete={() => remove.mutate(period.id)}
              />
            ))}
            {editable && (
              <tr>
                <td className="px-4 py-3">
                  <Input
                    aria-label="New period name"
                    placeholder="e.g. Breakfast"
                    maxLength={40}
                    value={draft.name}
                    onChange={(event) => setDraft({ ...draft, name: event.target.value })}
                  />
                </td>
                <td className="px-4 py-3">
                  <Input
                    aria-label="New period start"
                    placeholder="07:00"
                    className="max-w-24"
                    value={draft.start}
                    onChange={(event) => setDraft({ ...draft, start: event.target.value })}
                  />
                </td>
                <td className="px-4 py-3">
                  <Input
                    aria-label="New period end"
                    placeholder="10:30"
                    className="max-w-24"
                    value={draft.end}
                    onChange={(event) => setDraft({ ...draft, end: event.target.value })}
                  />
                </td>
                <td className="px-4 py-3 text-right">
                  <Button
                    type="button"
                    size="sm"
                    disabled={!valid || create.isPending}
                    onClick={() =>
                      create.mutate(
                        { name: draft.name.trim(), startMinute: start!, endMinute: end! },
                        { onSuccess: () => setDraft({ name: '', start: '', end: '' }) },
                      )
                    }
                  >
                    <Plus aria-hidden /> Add
                  </Button>
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function PeriodRow({
  period,
  editable,
  onDelete,
}: {
  period: ServicePeriod;
  editable: boolean;
  onDelete: () => void;
}): ReactElement {
  const update = useUpdateServicePeriod();
  const [name, setName] = useState(period.name);
  const [start, setStart] = useState(minutesToTime(period.startMinute));
  const [end, setEnd] = useState(minutesToTime(period.endMinute));
  const save = (): void => {
    const startMinute = timeToMinutes(start);
    const endMinute = timeToMinutes(end);
    if (!name.trim() || startMinute === null || endMinute === null) return;
    if (
      name.trim() === period.name &&
      startMinute === period.startMinute &&
      endMinute === period.endMinute
    )
      return;
    update.mutate({ id: period.id, input: { name: name.trim(), startMinute, endMinute } });
  };
  if (!editable) {
    return (
      <tr className="border-b">
        <td className="px-4 py-3 font-medium">{period.name}</td>
        <td className="px-4 py-3 tabular-nums">{minutesToTime(period.startMinute)}</td>
        <td className="px-4 py-3 tabular-nums">{minutesToTime(period.endMinute)}</td>
      </tr>
    );
  }
  return (
    <tr className="border-b">
      <td className="px-4 py-3">
        <Input
          aria-label="Period name"
          value={name}
          maxLength={40}
          onChange={(e) => setName(e.target.value)}
          onBlur={save}
        />
      </td>
      <td className="px-4 py-3">
        <Input
          aria-label={`${period.name} start`}
          className="max-w-24"
          value={start}
          onChange={(e) => setStart(e.target.value)}
          onBlur={save}
        />
      </td>
      <td className="px-4 py-3">
        <Input
          aria-label={`${period.name} end`}
          className="max-w-24"
          value={end}
          onChange={(e) => setEnd(e.target.value)}
          onBlur={save}
        />
      </td>
      <td className="px-4 py-3 text-right">
        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          aria-label={`Remove ${period.name}`}
          onClick={onDelete}
        >
          <Trash2 className="size-4" aria-hidden />
        </Button>
      </td>
    </tr>
  );
}
