'use client';

import { WASTE_POLICY_PRESETS } from '@rms/api-contract';
import { Permission } from '@rms/permissions';
import { cn } from 'cn';
import { Camera, Plus } from 'lucide-react';
import Link from 'next/link';
import { type ReactElement, useEffect, useState } from 'react';

import { Button } from '@/components/ui/button';
import { ContextualHelp } from '@/components/ui/contextual-help';
import { Input } from '@/components/ui/input';
import usePermissionGuard from '@/hooks/auth/usePermissionGuard';
import usePermissions from '@/hooks/auth/usePermissions';
import { formatRoleLabel } from '@/lib/utils';
import { useRoles } from '@/services/api/requests/roles';
import {
  useCreateWasteReason,
  useUpdateWastePolicy,
  useUpdateWasteReason,
  useWastePolicy,
  useWasteReasons,
} from '@/services/api/requests/waste';

import { rupees } from './waste-ui';

export function Switch({
  checked,
  onChange,
  label,
  disabled,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  disabled?: boolean;
}): ReactElement {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className="relative h-[26px] w-11 shrink-0 rounded-full transition-colors focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50"
      style={{ background: checked ? 'var(--primary)' : 'var(--border)' }}
    >
      <span
        className="absolute top-[3px] size-5 rounded-full transition-all"
        style={{
          left: checked ? 21 : 3,
          background: checked ? 'var(--primary-foreground)' : '#fff',
        }}
        aria-hidden
      />
    </button>
  );
}

const sameNumber = (a: string, b: string): boolean => Number(a) === Number(b);

// ---- Waste policy ---------------------------------------------------------------

export function WastePolicySettings(): ReactElement | null {
  const allowed = usePermissionGuard([Permission.WASTE_SETTINGS]);
  const { can } = usePermissions();
  const policy = useWastePolicy(allowed);
  const roles = useRoles(allowed && can(Permission.ROLE_READ));
  const save = useUpdateWastePolicy();
  const [threshold, setThreshold] = useState('');
  const [limit, setLimit] = useState('');

  useEffect(() => {
    if (!policy.data) return;
    setThreshold(Number(policy.data.dailyThresholdPct).toString());
    setLimit(Number(policy.data.singleEntryLimit).toString());
  }, [policy.data]);

  if (!allowed) return null;
  const recipients = roles.data?.items.filter(
    (role) => role.isOwner || role.permissions.includes(Permission.WASTE_REVIEW),
  );
  const thresholdValid = /^\d{1,2}(?:\.\d{1,2})?$/.test(threshold) && Number(threshold) > 0;
  const limitValid = /^\d{1,9}(?:\.\d{1,2})?$/.test(limit) && Number(limit) > 0;
  const dirty =
    policy.data &&
    (!sameNumber(threshold, policy.data.dailyThresholdPct) ||
      !sameNumber(limit, policy.data.singleEntryLimit));

  return (
    <div className="w-full space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold tracking-tight">Waste policy</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Limits and escalation for Kitchen and Bar
          </p>
        </div>
        <Button
          disabled={!dirty || !thresholdValid || !limitValid || save.isPending}
          onClick={() => save.mutate({ dailyThresholdPct: threshold, singleEntryLimit: limit })}
        >
          Save changes
        </Button>
      </div>

      <div className="grid gap-3 sm:grid-cols-3" role="group" aria-label="Presets">
        {WASTE_POLICY_PRESETS.map((preset) => {
          const selected =
            sameNumber(threshold, preset.dailyThresholdPct) &&
            sameNumber(limit, preset.singleEntryLimit);
          return (
            <button
              key={preset.key}
              type="button"
              aria-pressed={selected}
              onClick={() => {
                setThreshold(Number(preset.dailyThresholdPct).toString());
                setLimit(Number(preset.singleEntryLimit).toString());
              }}
              className={cn(
                'rounded-xl border p-4 text-left transition-colors',
                selected ? 'border-primary ring-1 ring-primary' : 'hover:bg-muted/50',
              )}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold">{preset.label}</span>
                {'recommended' in preset && preset.recommended && (
                  <span className="rounded-full bg-primary px-2 py-0.5 text-[11px] font-medium text-primary-foreground">
                    Recommended
                  </span>
                )}
              </div>
              <div className="mt-2 text-sm">
                {Number(preset.dailyThresholdPct).toFixed(1)}% daily
              </div>
              <div className="text-sm text-muted-foreground">
                {rupees(preset.singleEntryLimit)} single entry
              </div>
            </button>
          );
        })}
      </div>

      <div className="grid gap-4 rounded-xl border bg-card p-5 sm:grid-cols-2">
        <div className="space-y-1.5">
          <div className="flex items-center gap-1">
            <label htmlFor="daily-threshold" className="text-sm font-medium">
              Daily threshold
            </label>
            <ContextualHelp topic="Daily threshold">
              {'Waste inside the recipe buffer is excluded from the daily percentage.'}
            </ContextualHelp>
          </div>
          <div className="flex items-center gap-2">
            <Input
              inputMode="decimal"
              id="daily-threshold"
              value={threshold}
              onChange={(event) => setThreshold(event.target.value)}
              className="w-28"
              aria-invalid={!thresholdValid}
            />
            <span className="text-sm text-muted-foreground">% of food cost</span>
          </div>
          {!thresholdValid && (
            <span className="text-xs text-destructive">
              Enter a percentage above 0 (up to 2 decimals).
            </span>
          )}
        </div>
        <div className="space-y-1.5">
          <div className="flex items-center gap-1">
            <label htmlFor="single-entry-limit" className="text-sm font-medium">
              Single-entry limit
            </label>
            <ContextualHelp topic="Single-entry limit">
              {'A single entry above this amount is escalated immediately.'}
            </ContextualHelp>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-sm text-muted-foreground">₹</span>
            <Input
              inputMode="decimal"
              id="single-entry-limit"
              value={limit}
              onChange={(event) => setLimit(event.target.value)}
              className="w-32"
              aria-invalid={!limitValid}
            />
          </div>
          {!limitValid && (
            <span className="text-xs text-destructive">Enter an amount above ₹0.</span>
          )}
        </div>
        <p className="text-sm text-muted-foreground sm:col-span-2">
          Waste inside the recipe buffer does not count toward the daily threshold. One entry
          costing more than the single-entry limit is escalated straight away.
        </p>
      </div>

      <section className="space-y-2 rounded-xl border bg-card p-5">
        <h3 className="font-medium">
          Escalation{' '}
          <ContextualHelp topic="Waste escalation">
            {
              'Over-limit entries appear in the review inbox and notify staff whose roles can review waste.'
            }
          </ContextualHelp>
        </h3>
        <p className="text-sm text-muted-foreground">
          Over-limit entries notify everyone whose role can review waste, by push and in the review
          inbox.
        </p>
        {recipients ? (
          <ul className="flex flex-wrap gap-2">
            {recipients.map((role) => (
              <li key={role.id} className="rounded-full border px-3 py-1 text-sm">
                {formatRoleLabel(role.name)}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm">Manager and Account Owner by default.</p>
        )}
        {can(Permission.ROLE_READ) && (
          <Link href="/restaurant/settings/roles" className="text-sm underline">
            Change who reviews waste in Roles
          </Link>
        )}
      </section>

      <section className="flex items-start gap-3 rounded-xl border bg-card p-5">
        <Camera className="mt-0.5 size-5 text-muted-foreground" aria-hidden />
        <div>
          <h3 className="font-medium">Photo required</h3>
          <p className="text-sm text-muted-foreground">
            Every entry needs exactly one photo. This cannot be turned off.
          </p>
        </div>
      </section>
    </div>
  );
}

// ---- Waste reasons --------------------------------------------------------------

export function WasteReasonsSettings(): ReactElement | null {
  const allowed = usePermissionGuard([Permission.WASTE_SETTINGS]);
  const reasons = useWasteReasons(allowed);
  const create = useCreateWasteReason();
  const update = useUpdateWasteReason();
  const [name, setName] = useState('');
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);

  if (!allowed) return null;
  const rows = reasons.data ?? [];

  return (
    <div className="w-full space-y-6">
      <div>
        <h2 className="text-xl font-bold tracking-tight">Waste reasons</h2>
        <p className="mt-1 text-sm text-muted-foreground">Reasons staff pick when logging</p>
      </div>

      <form
        className="flex flex-wrap gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (!name.trim()) return;
          create.mutate(
            { name: name.trim(), coveredByBuffer: false },
            { onSuccess: () => setName('') },
          );
        }}
      >
        <label className="min-w-56 flex-1">
          <span className="sr-only">New reason</span>
          <Input
            value={name}
            maxLength={80}
            placeholder="New reason, e.g. Staff meal mistake"
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        <Button type="submit" disabled={!name.trim() || create.isPending}>
          <Plus aria-hidden /> Add reason
        </Button>
      </form>

      <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b text-left text-xs text-muted-foreground uppercase">
              <th className="px-4 py-3 font-medium">Reason</th>
              <th className="px-4 py-3 font-medium">
                Covered by recipe buffer
                <ContextualHelp topic="Covered by recipe buffer">
                  Waste inside the buffer is excluded when the daily waste threshold is calculated.
                </ContextualHelp>
              </th>
              <th className="px-4 py-3 font-medium">Enabled</th>
            </tr>
          </thead>
          <tbody>
            {reasons.isLoading && (
              <tr>
                <td colSpan={3} className="px-4 py-4 text-muted-foreground">
                  Loading…
                </td>
              </tr>
            )}
            {rows.map((reason) => (
              <tr key={reason.id} className="border-b last:border-0">
                <td className="px-4 py-3">
                  {editing?.id === reason.id ? (
                    <form
                      className="flex gap-2"
                      onSubmit={(event) => {
                        event.preventDefault();
                        if (!editing.name.trim()) return;
                        update.mutate(
                          { id: reason.id, input: { name: editing.name.trim() } },
                          { onSuccess: () => setEditing(null) },
                        );
                      }}
                    >
                      <Input
                        autoFocus
                        aria-label="Reason name"
                        value={editing.name}
                        maxLength={80}
                        onChange={(event) =>
                          setEditing({ id: reason.id, name: event.target.value })
                        }
                      />
                      <Button type="submit" size="sm" disabled={update.isPending}>
                        Save
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => setEditing(null)}
                      >
                        Cancel
                      </Button>
                    </form>
                  ) : (
                    <button
                      type="button"
                      className="text-left font-medium hover:underline"
                      onClick={() => setEditing({ id: reason.id, name: reason.name })}
                    >
                      {reason.name}
                      {reason.isSystem && (
                        <span className="ml-2 text-xs font-normal text-muted-foreground">
                          Default
                        </span>
                      )}
                    </button>
                  )}
                </td>
                <td className="px-4 py-3">
                  <div className="flex items-center gap-2">
                    <Switch
                      checked={reason.coveredByBuffer}
                      label={`${reason.name} is covered by the recipe buffer`}
                      disabled={update.isPending}
                      onChange={(next) =>
                        update.mutate({ id: reason.id, input: { coveredByBuffer: next } })
                      }
                    />
                    <span
                      className={cn(
                        'text-xs',
                        reason.coveredByBuffer ? 'text-blue-800' : 'text-muted-foreground',
                      )}
                    >
                      {reason.coveredByBuffer ? 'Covered' : 'Counts'}
                    </span>
                  </div>
                </td>
                <td className="px-4 py-3">
                  <Switch
                    checked={reason.isActive}
                    label={`${reason.name} is enabled`}
                    disabled={update.isPending}
                    onChange={(next) => update.mutate({ id: reason.id, input: { isActive: next } })}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-sm text-muted-foreground">
        Covered reasons are logged as <strong>In buffer</strong> up to the recipe allowance and
        never count against a person. Turning cover on for spills or drops would hide real losses.
      </p>
    </div>
  );
}
