'use client';

import { cn } from 'cn';
import type { ReactElement, ReactNode } from 'react';

import { DEFAULT_STATUS_COLOR, type StatusColorClasses } from '@/components/FloorTile';

type StatusOption = { id: string; code: string; name: string };

type StatusFilterChipsProps = {
  statuses: readonly StatusOption[];
  colorMap: Record<string, StatusColorClasses>;
  counts: Record<string, number>;
  total: number;
  activeCode: string;
  onChange: (code: string) => void;
  onClear: () => void;
  /** Right-aligned after the chips (the board's live status, covers and legend). */
  children?: ReactNode;
  /** Assign-captains mode: a "No captain" chip, exclusive with the status chips. */
  noCaptain?: { count: number; active: boolean; onToggle: () => void };
};

/** Rounded filter chip with an optional status dot and a count. */
export function FilterChip({
  active,
  dot,
  label,
  count,
  onClick,
}: {
  active: boolean;
  dot?: string;
  label: string;
  count: number;
  onClick: () => void;
}): ReactElement {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        'inline-flex h-11 shrink-0 items-center gap-2 whitespace-nowrap rounded-full border px-3.5 text-sm font-medium transition-colors xl:h-9 xl:px-3 xl:text-[13px]',
        active
          ? 'border-neutral-900 bg-neutral-900 text-neutral-50 dark:border-neutral-100 dark:bg-neutral-100 dark:text-neutral-900'
          : 'border-border bg-background hover:bg-muted',
      )}
    >
      {dot && <span className={cn('size-2.5 rounded-full', dot)} aria-hidden />}
      {label}
      <span
        className={cn(
          'rounded-full px-1.5 text-xs font-semibold tabular-nums',
          active
            ? 'bg-neutral-700 text-neutral-50 dark:bg-neutral-300 dark:text-neutral-900'
            : 'bg-neutral-100 dark:bg-neutral-800',
        )}
      >
        {count}
      </span>
    </button>
  );
}

export default function StatusFilterChips(props: StatusFilterChipsProps): ReactElement {
  const hasFilter = props.activeCode !== '' || Boolean(props.noCaptain?.active);
  return (
    <div className="flex flex-nowrap items-center gap-2 overflow-x-auto px-4 py-3 sm:px-6 xl:flex-wrap xl:overflow-visible xl:px-8">
      <FilterChip
        active={!hasFilter}
        label="All tables"
        count={props.total}
        onClick={() => props.onChange('')}
      />
      {props.statuses.map((status) => (
        <FilterChip
          key={status.id}
          active={props.activeCode === status.code}
          dot={(props.colorMap[status.code] ?? DEFAULT_STATUS_COLOR).dot}
          label={status.name}
          count={props.counts[status.code] ?? 0}
          onClick={() => props.onChange(status.code)}
        />
      ))}
      {props.noCaptain && (
        <FilterChip
          active={props.noCaptain.active}
          dot="bg-amber-500"
          label="No captain"
          count={props.noCaptain.count}
          onClick={props.noCaptain.onToggle}
        />
      )}
      {hasFilter && (
        <button
          type="button"
          onClick={props.onClear}
          className="hidden shrink-0 text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground xl:inline"
        >
          Clear filter
        </button>
      )}
      {props.children && <div className="ml-auto shrink-0 pl-2">{props.children}</div>}
    </div>
  );
}
