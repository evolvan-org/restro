import { zodResolver } from '@hookform/resolvers/zod';
import { adminEntitlementChangeSchema, type AdminRestaurantDetail } from '@rms/api-contract';
import { ALL_FEATURES, type Feature, FEATURE_META } from '@rms/entitlements';
import { Switch } from '@rms/ui/switch';
import { type ReactElement, useState } from 'react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';

import { Notice } from '@/components/Notice';
import { refusalMessage } from '@/lib/api-error';
import { useChangeEntitlement } from '@/services/restaurants';

import { OverrideDialog, UNCONFIRMED_CHANGE } from './OverrideDialog';

const reasonFormSchema = adminEntitlementChangeSchema.pick({ reason: true });
const SOURCE_LABELS = { PACKAGE: 'From plan', GRANT: 'Granted by admin' };

export function EntitlementToggleDialog({
  restaurant,
  onClose,
}: {
  restaurant: AdminRestaurantDetail;
  onClose: () => void;
}): ReactElement {
  const change = useChangeEntitlement(restaurant.id);
  const [wanted, setWanted] = useState<Partial<Record<Feature, boolean>>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    formState: { isValid },
  } = useForm<{ reason: string }>({
    mode: 'onChange',
    resolver: zodResolver(reasonFormSchema),
    defaultValues: { reason: '' },
  });

  const sources = new Map(restaurant.entitlements.map((row) => [row.featureKey, row.source]));
  const modules = ALL_FEATURES.map((key) => {
    const source = sources.get(key);
    const enabled = wanted[key] ?? source !== undefined;
    return { key, source, enabled, changed: enabled !== (source !== undefined) };
  });
  const changes = modules.filter((module) => module.changed);

  /**
   * The API changes one module per request. Each success updates `restaurant`, so after a failure
   * only the modules that weren't saved still count as changes.
   */
  const onSubmit = handleSubmit(async ({ reason }) => {
    setSaving(true);
    setError(null);
    let saved = 0;
    try {
      for (const { key, enabled } of changes) {
        await change.mutateAsync({ featureKey: key, enabled, reason });
        saved += 1;
      }
      toast.success(
        `${saved} module ${saved === 1 ? 'change' : 'changes'} saved. Logged to the audit trail.`,
      );
      onClose();
    } catch (failure) {
      const progress = saved > 0 ? `${saved} of ${changes.length} changes saved. ` : '';
      setError(progress + (refusalMessage(failure) ?? UNCONFIRMED_CHANGE));
    } finally {
      setSaving(false);
    }
  });

  return (
    <OverrideDialog
      title="Grant or revoke a module"
      restaurantName={restaurant.name}
      confirmLabel="Save"
      canConfirm={isValid && changes.length > 0}
      pending={saving}
      error={error}
      reasonField={register('reason')}
      onSubmit={onSubmit}
      onClose={onClose}
    >
      <Notice>
        Granted modules stay even if the package changes. A revoked module comes back if a later
        package includes it. Core operations are always on and aren&apos;t listed.
      </Notice>
      <ul className="rounded-[10px] border bg-card px-3">
        {modules.map(({ key, source, enabled, changed }) => (
          <li key={key} className="flex items-center gap-3 border-b py-2 last:border-b-0">
            <div className="flex grow flex-col gap-0.5">
              <span className="text-[13.5px] font-medium">{FEATURE_META[key].label}</span>
              <span
                className={`text-[11.5px] font-semibold ${changed ? 'text-primary' : 'text-muted-foreground'}`}
              >
                {changed
                  ? enabled
                    ? 'Will be granted'
                    : 'Will be revoked'
                  : source
                    ? SOURCE_LABELS[source]
                    : 'Not included'}
              </span>
            </div>
            <Switch
              aria-label={FEATURE_META[key].label}
              checked={enabled}
              disabled={saving}
              onCheckedChange={(on) => setWanted((current) => ({ ...current, [key]: on }))}
            />
          </li>
        ))}
      </ul>
    </OverrideDialog>
  );
}
