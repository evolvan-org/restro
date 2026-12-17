'use client';

import type { MenuCategory } from '@rms/api-contract';
import { cn } from 'cn';
import Link from 'next/link';
import type { ReactElement } from 'react';

type CategoryNavProps = {
  categories: readonly MenuCategory[];
  counts: ReadonlyMap<string, number>;
  total: number;
  /** '' selects "All items". */
  value: string;
  onChange: (categoryId: string) => void;
};

const SECTIONS = [
  { type: 'FOOD', label: 'Kitchen' },
  { type: 'BAR', label: 'Bar' },
] as const;

/** Left column of the menu items page: All items, then Kitchen and Bar categories with counts. */
export default function CategoryNav({
  categories,
  counts,
  total,
  value,
  onChange,
}: CategoryNavProps): ReactElement {
  const ordered = [...categories].sort(
    (a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name),
  );

  return (
    <nav
      data-tour="menu-categories"
      aria-label="Categories"
      className="flex gap-1 overflow-x-auto pb-1 md:flex-col md:overflow-visible md:pb-0"
    >
      <CategoryButton
        label="All items"
        count={total}
        selected={value === ''}
        onClick={() => onChange('')}
      />
      {SECTIONS.map((section) => {
        // An inactive category stays listed while it still has items (or is selected).
        const inSection = ordered.filter(
          (category) =>
            category.categoryType === section.type &&
            (category.isActive || counts.has(category.id) || category.id === value),
        );
        if (inSection.length === 0) return null;
        return (
          <div key={section.type} className="contents md:block">
            <p className="hidden px-3 pt-4 pb-1.5 text-[11px] font-bold tracking-wider text-muted-foreground uppercase md:block">
              {section.label}
            </p>
            {inSection.map((category) => (
              <CategoryButton
                key={category.id}
                label={category.name}
                count={counts.get(category.id) ?? 0}
                selected={value === category.id}
                onClick={() => onChange(category.id)}
              />
            ))}
          </div>
        );
      })}
      <Link
        href="/menu/categories"
        className="hidden px-3 pt-3.5 text-sm font-medium text-primary hover:underline md:block"
      >
        Manage categories
      </Link>
    </nav>
  );
}

function CategoryButton({
  label,
  count,
  selected,
  onClick,
}: {
  label: string;
  count: number;
  selected: boolean;
  onClick: () => void;
}): ReactElement {
  return (
    <button
      type="button"
      aria-current={selected ? 'true' : undefined}
      onClick={onClick}
      className={cn(
        'flex min-h-10 flex-none items-center justify-between gap-3 rounded-md px-3 text-left text-sm whitespace-nowrap transition-colors md:w-full',
        selected ? 'bg-accent font-semibold text-primary' : 'hover:bg-muted',
      )}
    >
      <span className="truncate">{label}</span>
      <span className="text-xs text-muted-foreground tabular-nums">{count}</span>
    </button>
  );
}
