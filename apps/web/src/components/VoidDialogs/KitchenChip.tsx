import { cn } from 'cn';
import { Check, Clock, Flame } from 'lucide-react';
import type { ReactElement } from 'react';

import type { kitchenChip } from '@/lib/voids';

type Chip = NonNullable<ReturnType<typeof kitchenChip>>;

const TONES: Record<Chip['tone'], string> = {
  pending:
    'border-neutral-200 bg-neutral-100 text-neutral-700 dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-300',
  preparing:
    'border-amber-200 bg-amber-100 text-amber-800 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-300',
  mixed:
    'border-amber-200 bg-amber-100 text-amber-800 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-300',
  ready:
    'border-blue-200 bg-blue-50 text-blue-800 dark:border-blue-900 dark:bg-blue-950 dark:text-blue-300',
  served:
    'border-green-200 bg-green-100 text-green-800 dark:border-green-900 dark:bg-green-950 dark:text-green-300',
};

/** Kitchen stage of a sent line: Pending in kitchen · Already preparing · Ready · Served. */
export function KitchenChip({ chip }: { chip: Chip }): ReactElement {
  const Icon = chip.tone === 'pending' ? Clock : chip.tone === 'served' ? Check : Flame;
  return (
    <span
      className={cn(
        'inline-flex h-6 shrink-0 items-center gap-1 rounded-full border px-2 text-xs font-medium whitespace-nowrap',
        TONES[chip.tone],
      )}
    >
      <Icon className="size-3" aria-hidden />
      {chip.label}
    </span>
  );
}
