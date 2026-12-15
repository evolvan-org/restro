'use client';

import type { VoidReason, VoidReasonScope } from '@rms/api-contract';
import { Permission } from '@rms/permissions';
import { Plus } from 'lucide-react';
import { type ReactElement, useState } from 'react';

import { Button } from '@/components/ui/button';
import { ContextualHelp } from '@/components/ui/contextual-help';
import { Input } from '@/components/ui/input';
import { Switch } from '@/containers/Waste/WasteSettings';
import usePermissionGuard from '@/hooks/auth/usePermissionGuard';
import usePermissions from '@/hooks/auth/usePermissions';
import {
  useCreateVoidReason,
  useUpdateVoidReason,
  useVoidReasonSettings,
} from '@/services/api/requests/voids';

const SCOPES: { scope: VoidReasonScope; title: string; hint: string; example: string }[] = [
  {
    scope: 'ITEM',
    title: 'Voiding a sent item',
    hint: 'Shown when a line already on a kitchen ticket is voided',
    example: 'New reason, e.g. Dish sent back',
  },
  {
    scope: 'ORDER',
    title: 'Voiding a whole order',
    hint: 'Shown when an order is voided before the kitchen starts it',
    example: 'New reason, e.g. Duplicate order',
  },
];

/** Settings → Void reasons (REST-115): two lists, "needs text" and "usually innocent" flags. */
export default function VoidReasonsSettings(): ReactElement | null {
  const allowed = usePermissionGuard([Permission.SETTINGS_READ]);
  const { can } = usePermissions();
  const reasons = useVoidReasonSettings(allowed);
  if (!allowed) return null;
  const editable = can(Permission.RESTAURANT_WRITE);
  return (
    <div className="w-full space-y-8">
      <div>
        <div className="flex flex-wrap items-center gap-1">
          <h2 className="text-xl font-bold tracking-tight">Void reasons</h2>
          <ContextualHelp topic="Void reasons">
            {
              'Staff choose a reason when voiding an item or an order. Deactivated reasons are unavailable for new voids.'
            }
          </ContextualHelp>
        </div>
        <p className="mt-1 text-sm text-muted-foreground">
          Reasons staff pick when voiding. A reason marked <strong>usually innocent</strong> is
          listed by Loss Detective as an explanation, not as a suspicious void.
        </p>
      </div>
      {SCOPES.map((section) => (
        <ReasonList
          key={section.scope}
          {...section}
          editable={editable}
          loading={reasons.isLoading}
          rows={(reasons.data ?? []).filter((reason) => reason.scope === section.scope)}
        />
      ))}
    </div>
  );
}

function ReasonList({
  scope,
  title,
  hint,
  example,
  rows,
  loading,
  editable,
}: {
  scope: VoidReasonScope;
  title: string;
  hint: string;
  example: string;
  rows: VoidReason[];
  loading: boolean;
  editable: boolean;
}): ReactElement {
  const create = useCreateVoidReason();
  const update = useUpdateVoidReason();
  const [name, setName] = useState('');
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);

  return (
    <section className="space-y-3" aria-label={title}>
      <div>
        <h3 className="text-base font-semibold">{title}</h3>
        <p className="text-sm text-muted-foreground">{hint}</p>
      </div>
      {editable && (
        <form
          className="flex flex-wrap gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (!name.trim()) return;
            create.mutate(
              {
                scope,
                name: name.trim(),
                requiresNote: false,
                usuallyInnocent: false,
                chargeIfPrepared: false,
              },
              { onSuccess: () => setName('') },
            );
          }}
        >
          <label className="min-w-56 flex-1">
            <span className="sr-only">New reason for {title.toLowerCase()}</span>
            <Input
              value={name}
              maxLength={80}
              placeholder={example}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          <Button type="submit" disabled={!name.trim() || create.isPending}>
            <Plus aria-hidden /> Add reason
          </Button>
        </form>
      )}
      <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b text-left text-xs text-muted-foreground uppercase">
              <th className="px-4 py-3 font-medium">Reason</th>
              <th className="px-4 py-3 font-medium">Needs text</th>
              <th className="px-4 py-3 font-medium">Usually innocent</th>
              {scope === 'ITEM' && (
                <th
                  className="px-4 py-3 font-medium"
                  title="Presets “Guest still pays” when the kitchen had already started the dish"
                >
                  Guest still pays
                </th>
              )}
              <th className="px-4 py-3 font-medium">Enabled</th>
            </tr>
          </thead>
          <tbody>
            {loading && (
              <tr>
                <td colSpan={scope === 'ITEM' ? 5 : 4} className="px-4 py-4 text-muted-foreground">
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
                      disabled={!editable}
                      className="text-left font-medium enabled:hover:underline"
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
                {(scope === 'ITEM'
                  ? (['requiresNote', 'usuallyInnocent', 'chargeIfPrepared', 'isActive'] as const)
                  : (['requiresNote', 'usuallyInnocent', 'isActive'] as const)
                ).map((field) => (
                  <td key={field} className="px-4 py-3">
                    <Switch
                      checked={reason[field]}
                      label={`${reason.name}: ${
                        field === 'requiresNote'
                          ? 'needs text'
                          : field === 'usuallyInnocent'
                            ? 'usually innocent'
                            : field === 'chargeIfPrepared'
                              ? 'guest still pays once started'
                              : 'enabled'
                      }`}
                      disabled={!editable || update.isPending}
                      onChange={(next) =>
                        update.mutate({ id: reason.id, input: { [field]: next } })
                      }
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
