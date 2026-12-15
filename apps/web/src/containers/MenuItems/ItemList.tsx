'use client';

import type { MenuItem } from '@rms/api-contract';
import { cn } from 'cn';
import { Sparkles } from 'lucide-react';
import type { ReactElement } from 'react';

import { DietMarker } from '@/components/AiScan/markers';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';

import { blockedFromSale, type MenuItemGroup, priceLabel } from './menu-items-view';

type ItemListProps = {
  groups: readonly MenuItemGroup[];
  selectedId: string | null;
  canWrite: boolean;
  /** Id of the item whose availability is being saved, if any. */
  pendingId: string | null;
  onSelect: (id: string) => void;
  onToggle: (item: MenuItem, isAvailable: boolean) => void;
};

/** Items grouped by category; each row has one control, the availability switch. */
export default function ItemList({
  groups,
  selectedId,
  canWrite,
  pendingId,
  onSelect,
  onToggle,
}: ItemListProps): ReactElement {
  return (
    <div className="flex flex-col gap-5">
      {groups.map((group) => (
        <section key={group.id} aria-labelledby={`menu-group-${group.id}`} className="space-y-2">
          <div className="flex items-baseline gap-2 px-1">
            <h2 id={`menu-group-${group.id}`} className="text-[15px] font-semibold">
              {group.name}
            </h2>
            <span className="text-xs text-muted-foreground">
              {group.items.length} {group.items.length === 1 ? 'item' : 'items'}
            </span>
          </div>
          <ul className="divide-y overflow-hidden rounded-lg border bg-card">
            {group.items.map((item) => (
              <ItemRow
                key={item.id}
                item={item}
                selected={item.id === selectedId}
                canWrite={canWrite}
                pending={pendingId === item.id}
                onSelect={onSelect}
                onToggle={onToggle}
              />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

function ItemRow({
  item,
  selected,
  canWrite,
  pending,
  onSelect,
  onToggle,
}: {
  item: MenuItem;
  selected: boolean;
  canWrite: boolean;
  pending: boolean;
  onSelect: (id: string) => void;
  onToggle: (item: MenuItem, isAvailable: boolean) => void;
}): ReactElement {
  const muted = !item.isActive || !item.isAvailable;
  return (
    <li
      className={cn(
        'flex items-center gap-3.5 px-4 py-3',
        selected && 'bg-accent shadow-[inset_3px_0_0_var(--primary)]',
      )}
    >
      <span className="inline-flex w-3.5 flex-none justify-center">
        {item.dietType ? (
          <DietMarker diet={item.dietType} showLabel={false} size={14} />
        ) : (
          <span
            role="img"
            aria-label="No diet mark"
            className="size-3.5 rounded-[3px] border-[1.5px] border-muted-foreground/40"
          />
        )}
      </span>

      <button
        type="button"
        onClick={() => onSelect(item.id)}
        aria-pressed={selected}
        className="group flex min-w-0 flex-1 flex-col gap-0.5 text-left"
      >
        <span className="flex flex-wrap items-center gap-2">
          <span
            className={cn(
              'text-[15px] font-semibold group-hover:underline',
              muted && 'text-muted-foreground',
            )}
          >
            {item.name}
          </span>
          {item.setupIssues.includes('RECIPE_UNREVIEWED') && (
            <Badge variant="outline" className="border-indigo-300 bg-indigo-50 text-indigo-800">
              <Sparkles aria-hidden />
              AI recipe · review
            </Badge>
          )}
          {item.setupIssues.includes('RECIPE_MISSING') && (
            <Badge variant="outline" className="border-amber-300 bg-amber-50 text-amber-800">
              No recipe
            </Badge>
          )}
          {item.setupIssues.includes('INGREDIENT_NOT_STOCKED') && (
            <Badge variant="outline" className="border-amber-300 text-amber-800">
              No opening stock
            </Badge>
          )}
          {item.isActive && !item.isAvailable && (
            <Badge variant="outline" className="border-transparent bg-red-50 text-red-700">
              Sold out
            </Badge>
          )}
          {!item.isActive && <Badge variant="inactive">Inactive</Badge>}
        </span>
        {item.description && (
          <span className="truncate text-[13px] text-muted-foreground">{item.description}</span>
        )}
      </button>

      <span
        className={cn(
          'text-sm font-medium whitespace-nowrap tabular-nums',
          muted && 'text-muted-foreground',
        )}
      >
        {priceLabel(item)}
      </span>

      {canWrite && item.isActive && (
        <Switch
          checked={item.isAvailable}
          disabled={pending || blockedFromSale(item) !== null}
          aria-label={
            blockedFromSale(item)
              ? `${item.name} available: ${blockedFromSale(item)}`
              : `${item.name} available`
          }
          onCheckedChange={(next) => onToggle(item, next)}
        />
      )}
    </li>
  );
}
