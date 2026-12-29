'use client';

import type { ReactElement, ReactNode } from 'react';

import { Button } from '@/components/ui/button';
import { SERVING_GROUPS, servingGroupName } from '@/lib/serving-groups';
import { cn } from '@/lib/utils';

/** The 1 / 2 / 3 buttons that move one dish between serving groups (REST-182). */
export function ServingGroupPicker({
  name,
  value,
  disabled = false,
  onChange,
}: {
  /** The dish, for screen readers. */
  name: string;
  value: number;
  disabled?: boolean;
  onChange: (group: number) => void;
}): ReactElement {
  return (
    <div
      role="group"
      aria-label={`Serve ${name}`}
      className="inline-flex shrink-0 overflow-hidden rounded-lg border"
    >
      {SERVING_GROUPS.map((group) => (
        <button
          key={group}
          type="button"
          aria-label={`Serve ${servingGroupName(group)}`}
          aria-pressed={value === group}
          disabled={disabled}
          onClick={() => {
            if (group !== value) onChange(group);
          }}
          className={cn(
            'grid size-10 place-items-center border-l text-sm font-semibold first:border-l-0 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring disabled:opacity-50',
            value === group ? 'bg-primary text-primary-foreground' : 'hover:bg-muted',
          )}
        >
          {group}
        </button>
      ))}
    </div>
  );
}

export type ServingGroupItem = {
  id: string;
  name: string;
  servingGroup: number;
  /** The category's usual group, for "Use menu order". */
  menuServingGroup: number;
  content: ReactNode;
};

/** Dishes about to be sent, under Serve 1st, 2nd and 3rd. The parent keeps the chosen groups. */
export default function ServingGroups({
  items,
  startedGroup,
  disabled,
  onChange,
}: {
  items: readonly ServingGroupItem[];
  /** Latest group already started while earlier dishes are unserved; null when nothing is. */
  startedGroup: number | null;
  disabled: boolean;
  onChange: (groups: { id: string; servingGroup: number }[]) => void;
}): ReactElement {
  const lowest = Math.min(...items.map(({ servingGroup }) => servingGroup));
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        Choose what comes first. Tap 1, 2 or 3 to move a dish.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={disabled}
          onClick={() => onChange(items.map(({ id }) => ({ id, servingGroup: 1 })))}
        >
          Serve all together
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={disabled}
          onClick={() =>
            onChange(
              items.map(({ id, menuServingGroup }) => ({ id, servingGroup: menuServingGroup })),
            )
          }
        >
          Use menu order
        </Button>
      </div>
      {SERVING_GROUPS.map((group) => {
        const dishes = items.filter(({ servingGroup }) => servingGroup === group);
        const cooksNow = group <= (startedGroup ?? lowest);
        const title = `Serve ${servingGroupName(group)}`;
        return (
          <section key={group} aria-label={title} className="rounded-lg border">
            <div className="flex items-center justify-between gap-3 border-b bg-muted/40 px-3 py-2 text-sm">
              <h3 className="font-semibold">{title}</h3>
              {dishes.length > 0 && (
                <span className="text-xs font-medium text-muted-foreground">
                  {cooksNow ? 'Cooks now' : 'Waits for you'}
                </span>
              )}
            </div>
            {dishes.length > 0 ? (
              <ul className="divide-y px-3 text-sm">
                {dishes.map((item) => (
                  <li key={item.id} className="flex items-center justify-between gap-3 py-2">
                    <div className="min-w-0 break-words">{item.content}</div>
                    <ServingGroupPicker
                      name={item.name}
                      value={item.servingGroup}
                      disabled={disabled}
                      onChange={(servingGroup) => onChange([{ id: item.id, servingGroup }])}
                    />
                  </li>
                ))}
              </ul>
            ) : (
              <p className="px-3 py-2 text-sm text-muted-foreground">No dishes</p>
            )}
          </section>
        );
      })}
    </div>
  );
}
