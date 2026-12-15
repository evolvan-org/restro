'use client';

import { MENU_SETUP_ISSUE_LABELS, type MenuItem } from '@rms/api-contract';
import { cn } from 'cn';
import type { ReactElement } from 'react';

import { DietMarker } from '@/components/AiScan/markers';
import { ContextualHelp } from '@/components/ui/contextual-help';

export type OrderingItemAction = (item: MenuItem) => Promise<void>;

type Props = {
  item: MenuItem;
  onAdd?: OrderingItemAction;
  isAdding?: boolean;
};

/** Browse and search share the same card and the existing add-item dialog. */
export default function OrderingMenuItem({ item, onAdd, isAdding }: Props): ReactElement {
  // REST-102: a dish whose recipe or stock isn't set up can't be ordered yet.
  const needsSetup = item.setupIssues.length > 0;
  const orderable = item.isAvailable && !needsSetup;
  async function handleAdd(): Promise<void> {
    if (!onAdd) return;
    try {
      await onAdd(item);
    } catch {
      // The request hook owns API error notifications; keep the menu and current order open.
    }
  }

  const content = (
    <>
      <span className="flex items-center gap-2">
        <span
          aria-hidden
          className={cn('size-2.5 rounded-full', orderable ? 'bg-emerald-400' : 'bg-zinc-500')}
        />
        <span className="sr-only">{item.itemType}</span>
        {item.dietType && <DietMarker diet={item.dietType} showLabel={false} />}
        {!item.isAvailable ? (
          <span className="text-xs text-muted-foreground">Unavailable</span>
        ) : (
          needsSetup && <span className="text-xs text-amber-800">Needs setup</span>
        )}
      </span>
      <span className="block text-sm leading-tight font-medium break-words lg:my-3 lg:leading-snug">
        {item.name}
      </span>
      <span className="mt-auto block text-sm font-semibold tabular-nums lg:text-base">
        {item.variants.length
          ? item.variants.map((variant) => `${variant.name} ${variant.price}`).join(' · ')
          : item.price}
      </span>
    </>
  );
  const cardClassName = cn(
    'flex h-full min-h-24 w-full flex-col gap-2 rounded-2xl border p-3 text-left shadow-sm transition-colors lg:min-h-32 lg:gap-0 lg:rounded-[1.75rem] lg:p-4 lg:shadow-none',
    !orderable && 'opacity-50',
    needsSetup && item.isAvailable && 'pr-12',
  );

  return (
    <li className="relative min-w-0">
      {needsSetup && item.isAvailable && (
        <div className="absolute top-1 right-1 z-10">
          <ContextualHelp topic={`setup for ${item.name}`}>
            {item.setupIssues.map((issue) => MENU_SETUP_ISSUE_LABELS[issue]).join(' · ')}
          </ContextualHelp>
        </div>
      )}
      {onAdd ? (
        <button
          type="button"
          className={cn(
            cardClassName,
            'enabled:cursor-pointer enabled:hover:border-primary/60 enabled:hover:bg-muted/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed',
          )}
          disabled={!orderable || isAdding}
          onClick={handleAdd}
          aria-label={`Add ${item.name} to order`}
        >
          {content}
        </button>
      ) : (
        <div className={cardClassName}>{content}</div>
      )}
    </li>
  );
}
