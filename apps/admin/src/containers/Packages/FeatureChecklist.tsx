import { CORE_MODULES, type Feature, FEATURE_META } from '@rms/entitlements';
import { Checkbox } from '@rms/ui/checkbox';
import { Lock } from 'lucide-react';
import type { ReactElement, ReactNode } from 'react';

import { MODULE_GROUPS } from '@/lib/modules';

/** Modules by area. Core ones are always on; an all-access package has every module locked on. */
export function FeatureChecklist({
  value,
  saved,
  isAllAccess,
  onChange,
}: {
  value: readonly Feature[];
  /** The package's modules before this edit, to tag what changed. */
  saved: readonly Feature[];
  isAllAccess: boolean;
  onChange: (features: Feature[]) => void;
}): ReactElement {
  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(230px,1fr))] gap-x-6 gap-y-4.5">
      <Group name="Core operations" locked>
        {!isAllAccess && (
          <p className="text-xs text-muted-foreground">
            Core operations are included in every package.
          </p>
        )}
        {CORE_MODULES.map((name) => (
          <Row key={name} label={name} checked locked />
        ))}
      </Group>
      {MODULE_GROUPS.map(({ group, features }) => (
        <Group key={group} name={group} locked={isAllAccess}>
          {features.map((key) => {
            const checked = isAllAccess || value.includes(key);
            const changed = !isAllAccess && checked !== saved.includes(key);
            return (
              <Row
                key={key}
                label={FEATURE_META[key].label}
                checked={checked}
                locked={isAllAccess}
                tag={changed ? (checked ? 'Added' : 'Removed') : undefined}
                onChange={(on) =>
                  onChange(on ? [...value, key] : value.filter((feature) => feature !== key))
                }
              />
            );
          })}
        </Group>
      ))}
    </div>
  );
}

function Group({
  name,
  locked,
  children,
}: {
  name: string;
  locked: boolean;
  children: ReactNode;
}): ReactElement {
  return (
    <fieldset className="flex min-w-0 flex-col gap-1.5">
      <legend className="flex items-center gap-1.5 pb-1.5 text-xs font-semibold tracking-wider text-muted-foreground uppercase">
        {name}
        {locked && <Lock aria-hidden="true" className="size-3" />}
      </legend>
      {children}
    </fieldset>
  );
}

function Row({
  label,
  checked,
  locked,
  tag,
  onChange,
}: {
  label: string;
  checked: boolean;
  locked: boolean;
  tag?: string;
  onChange?: (checked: boolean) => void;
}): ReactElement {
  return (
    <div className="flex min-h-7.5 items-center gap-2.5">
      <label className={`flex grow items-center gap-2.5 text-sm ${locked ? '' : 'cursor-pointer'}`}>
        <Checkbox
          checked={checked}
          disabled={locked}
          onCheckedChange={(next) => onChange?.(next)}
        />
        {label}
      </label>
      {tag && <span className="text-[11px] font-semibold text-primary">{tag}</span>}
    </div>
  );
}
