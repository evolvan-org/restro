'use client';

import type { MenuItem } from '@rms/api-contract';
import { Feature } from '@rms/entitlements';
import { Permission } from '@rms/permissions';
import { cn } from 'cn';
import { AlertTriangle, Camera, PieChart, Plus, Search } from 'lucide-react';
import Link from 'next/link';
import { type ReactElement, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';

import { AppHeaderSlot } from '@/components/AppHeader';
import HubTabs from '@/components/HubTabs';
import MenuCustomizationsDialog from '@/components/MenuCustomizationsDialog';
import MenuItemHistoryDialog from '@/components/MenuItemHistoryDialog';
import { Button, buttonVariants } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import useShowApiError from '@/hooks/api/useShowApiError';
import useFeatures from '@/hooks/auth/useFeatures';
import usePermissionGuard from '@/hooks/auth/usePermissionGuard';
import usePermissions from '@/hooks/auth/usePermissions';
import useDebouncedValue from '@/hooks/useDebouncedValue';
import { useMenuCategories } from '@/services/api/requests/menu-categories';
import { useMenuItems, useUpdateMenuItemAvailability } from '@/services/api/requests/menu-items';
import { useShowMenuItemFormSidePane } from '@/store/hooks/sidepane';

import CategoryNav from './CategoryNav';
import ItemDetailsPanel from './ItemDetailsPanel';
import ItemList from './ItemList';
import {
  categoryCounts,
  filterCounts,
  groupByCategory,
  matchesFilter,
  matchesSearch,
  MENU_FILTERS,
  type MenuFilter,
  needsRecipeCheck,
} from './menu-items-view';

const SEARCH_DEBOUNCE_MS = 300;
const UNDO_TOAST_MS = 6000;
/** Tailwind `xl`: the panel sits beside the list from here up. */
const WIDE_LAYOUT_QUERY = '(min-width: 80rem)';
/** Pinned under the 3.5rem app header at full height, above the bottom nav where it shows (as the floor rail). */
const RAIL =
  'md:sticky md:top-14 md:h-[calc(100svh_-_3.5rem_-_var(--mobile-bottom-bar-height,0px))] md:self-start md:overflow-y-auto md:overscroll-contain';
const WIDE_RAIL =
  'xl:sticky xl:top-14 xl:h-[calc(100svh_-_3.5rem_-_var(--mobile-bottom-bar-height,0px))] xl:self-start xl:overflow-y-auto xl:overscroll-contain';

export default function MenuItems(): ReactElement | null {
  const isAllowed = usePermissionGuard([Permission.MENU_READ]);
  const { can } = usePermissions();
  const canRead = can(Permission.MENU_READ);
  const canWrite = can(Permission.MENU_WRITE);
  const { has } = useFeatures();
  const canScan = canWrite && can(Permission.MENU_SCAN) && has(Feature.AI_SCANS);
  const canSeeMargins = can(Permission.REPORT_READ) && has(Feature.MARGINS);
  // Recipes and their stock deduction are part of the inventory module; menu items stay core.
  const hasRecipes = has(Feature.INVENTORY);

  const [categoryId, setCategoryId] = useState('');
  const [filter, setFilter] = useState<MenuFilter>('all');
  const [q, setQ] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // Selected records identify the dialogs opened by an explicit user interaction.
  const [historyItem, setHistoryItem] = useState<MenuItem | null>(null);
  const [customizationItem, setCustomizationItem] = useState<MenuItem | null>(null);
  const search = useDebouncedValue(q.trim(), SEARCH_DEBOUNCE_MS);

  const categories = useMenuCategories(canRead);
  const items = useMenuItems({ activeOnly: false }, canRead);
  const {
    mutateAsync: updateAvailability,
    isPending: isUpdatingAvailability,
    variables: availabilityVariables,
  } = useUpdateMenuItemAvailability();
  const showForm = useShowMenuItemFormSidePane();
  const showApiError = useShowApiError('Unable to load menu items.');

  useEffect(() => {
    if (items.error) showApiError(items.error);
  }, [items.error, items.errorUpdatedAt, showApiError]);

  useEffect(() => {
    if (categories.error) showApiError(categories.error);
  }, [categories.error, categories.errorUpdatedAt, showApiError]);

  const panelRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Below xl the panel stacks under the list, so bring it into view when an item is picked.
    if (!selectedId || window.matchMedia(WIDE_LAYOUT_QUERY).matches) return;
    panelRef.current?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }, [selectedId]);

  if (!isAllowed) return null;

  const allItems = items.data ?? [];
  const allCategories = categories.data ?? [];
  const activeItems = allItems.filter((item) => item.isActive);
  const soldOut = activeItems.filter((item) => !item.isAvailable).length;
  const attention = activeItems.filter(needsRecipeCheck);
  const aiDrafts = attention.filter((item) => item.setupIssues.includes('RECIPE_UNREVIEWED'));
  const noRecipe = attention.filter((item) => item.setupIssues.includes('RECIPE_MISSING'));

  const counts = filterCounts(allItems, categoryId, search);
  const navCounts = categoryCounts(allItems, filter, search);
  const visible = allItems.filter(
    (item) =>
      (!categoryId || item.categoryId === categoryId) &&
      matchesFilter(item, filter) &&
      matchesSearch(item, search),
  );
  const groups = groupByCategory(visible, allCategories);
  const selected = allItems.find((item) => item.id === selectedId) ?? null;

  const clearFilters = (): void => {
    setCategoryId('');
    setFilter('all');
    setQ('');
  };

  const toggleAvailability = async (item: MenuItem, isAvailable: boolean): Promise<void> => {
    try {
      await updateAvailability({ id: item.id, input: { isAvailable } });
    } catch {
      // The mutation hook reports the error; keep the last confirmed availability visible.
      return;
    }
    toast(
      isAvailable
        ? `${item.name} is back on the menu`
        : `${item.name} marked sold out on POS and QR menu`,
      {
        id: `menu-availability-${item.id}`,
        duration: UNDO_TOAST_MS,
        action: {
          label: 'Undo',
          onClick: () => {
            updateAvailability({ id: item.id, input: { isAvailable: !isAvailable } }).catch(() => {
              // Reported by the mutation hook.
            });
          },
        },
      },
    );
  };

  const pendingId = isUpdatingAvailability ? (availabilityVariables?.id ?? null) : null;

  return (
    <div className="flex min-h-[calc(100svh-3.5rem)] flex-col">
      {/* REST-176: move into the sticky page toolbar once it lands. */}
      <HubTabs hub="menu" className="px-4 sm:px-6" />
      <main className="flex flex-1 flex-col md:flex-row">
        {/* Title, counts and actions live in the sticky app header, as on the live floor. */}
        <AppHeaderSlot>
          <h1 className="shrink-0 text-[15px] font-semibold">Menu items</h1>
          <span className="hidden truncate text-sm text-muted-foreground sm:inline">
            {activeItems.length} {activeItems.length === 1 ? 'item' : 'items'} · {soldOut} sold out
          </span>
          <div className="ml-auto flex shrink-0 items-center gap-2">
            {canSeeMargins && (
              <Link href="/margins" className={buttonVariants({ variant: 'outline', size: 'sm' })}>
                <PieChart aria-hidden />
                <span className="max-lg:sr-only">Margins</span>
              </Link>
            )}
            {canScan && (
              <Link
                data-tour="menu-import"
                href="/menu/import"
                className={buttonVariants({ variant: 'outline', size: 'sm' })}
              >
                <Camera aria-hidden />
                <span className="max-lg:sr-only">Import from photo</span>
              </Link>
            )}
            {canWrite && (
              <Button type="button" size="sm" onClick={() => showForm()} data-tour="menu-add">
                <Plus aria-hidden />
                Add item
              </Button>
            )}
          </div>
        </AppHeaderSlot>

        {/* Left rail: pinned under the app header, scrolls on its own. */}
        <div
          className={cn(
            'border-b px-4 py-3 md:w-56 md:shrink-0 md:border-r md:border-b-0 md:px-3',
            RAIL,
          )}
        >
          <CategoryNav
            categories={allCategories}
            counts={navCounts.byCategory}
            total={navCounts.total}
            value={categoryId}
            onChange={setCategoryId}
          />
        </div>

        {/* Middle: the only part that scrolls with the page; its toolbar stays pinned. */}
        <div className="flex min-w-0 flex-1 flex-col xl:flex-row">
          <section
            aria-label="Items"
            className="flex min-w-0 flex-1 flex-col gap-3.5 px-4 pb-6 sm:px-6"
          >
            <div className="sticky top-14 z-10 -mx-4 flex flex-wrap items-center gap-2.5 border-b bg-background px-4 py-3 sm:-mx-6 sm:px-6">
              <div className="relative min-w-56 flex-1">
                <Search
                  className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
                  aria-hidden
                />
                <Input
                  type="search"
                  className="h-10 pl-9"
                  placeholder="Search items"
                  aria-label="Search menu items by name or description"
                  value={q}
                  onChange={(event) => setQ(event.target.value)}
                />
              </div>
              <div
                role="group"
                aria-label="Show"
                className="flex flex-wrap gap-0.5 rounded-lg bg-muted p-[3px]"
              >
                {MENU_FILTERS.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    aria-pressed={filter === option.value}
                    onClick={() => setFilter(option.value)}
                    className={cn(
                      'min-h-[34px] rounded-md px-3 text-[13px] font-medium transition-colors',
                      filter === option.value ? 'bg-card shadow-sm' : 'hover:bg-card/60',
                    )}
                  >
                    {option.label}{' '}
                    <span className="text-muted-foreground tabular-nums">
                      {counts[option.value]}
                    </span>
                  </button>
                ))}
              </div>
            </div>

            {hasRecipes && filter !== 'attention' && attention.length > 0 && (
              <div className="flex flex-wrap items-center gap-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3">
                <AlertTriangle className="size-5 flex-none text-amber-800" aria-hidden />
                <p className="min-w-64 flex-1 text-sm">
                  <b>
                    {attention.length} {attention.length === 1 ? 'item needs' : 'items need'} a
                    recipe check
                  </b>{' '}
                  <span className="text-amber-950/75">
                    — {aiDrafts.length} AI {aiDrafts.length === 1 ? 'draft' : 'drafts'} to review,{' '}
                    {noRecipe.length} with no recipe. Stock isn&apos;t deducted correctly until
                    they&apos;re fixed.
                  </span>
                </p>
                <Button
                  type="button"
                  variant="outline"
                  className="bg-card"
                  onClick={() => {
                    setFilter('attention');
                    setCategoryId('');
                    setQ('');
                  }}
                >
                  Review now
                </Button>
              </div>
            )}

            {items.isError ? (
              <div className="space-y-3 rounded-lg border px-4 py-6 text-center">
                <p role="alert" className="text-sm text-destructive">
                  Unable to load menu items.
                </p>
                <Button type="button" variant="outline" onClick={() => items.refetch()}>
                  Try again
                </Button>
              </div>
            ) : items.isPending ? (
              <p className="py-10 text-center text-sm text-muted-foreground">Loading menu items…</p>
            ) : allItems.length === 0 ? (
              <p className="rounded-lg border border-dashed py-12 text-center text-sm text-muted-foreground">
                No menu items yet.
              </p>
            ) : groups.length === 0 ? (
              <div className="flex flex-col items-center gap-2.5 rounded-lg border border-dashed bg-card px-6 py-12 text-center">
                <p className="font-semibold">No items match</p>
                <p className="text-sm text-muted-foreground">
                  Try another search or category, or clear the filters.
                </p>
                <Button type="button" variant="outline" onClick={clearFilters}>
                  Clear filters
                </Button>
              </div>
            ) : (
              <ItemList
                groups={groups}
                selectedId={selectedId}
                canWrite={canWrite}
                pendingId={pendingId}
                onSelect={setSelectedId}
                onToggle={toggleAvailability}
              />
            )}
          </section>

          {/* Right rail from xl up; below it the panel stacks under the list. */}
          <div
            ref={panelRef}
            className={cn(
              'scroll-mt-16 border-t bg-card xl:w-[22rem] xl:shrink-0 xl:border-t-0 xl:border-l',
              WIDE_RAIL,
              !selected && 'max-xl:hidden',
            )}
          >
            {selected ? (
              <ItemDetailsPanel
                // Remount after any save so the form shows what the server stored.
                key={`${selected.id}-${selected.updatedAt}`}
                item={selected}
                categories={allCategories}
                canWrite={canWrite}
                showRecipe={hasRecipes}
                pending={pendingId === selected.id}
                onClose={() => setSelectedId(null)}
                onToggle={toggleAvailability}
                onOpenRecipe={() => showForm(selected)}
                onOpenChoices={() => setCustomizationItem(selected)}
                onOpenHistory={() => setHistoryItem(selected)}
              />
            ) : (
              <p className="px-6 py-16 text-center text-sm text-muted-foreground">
                Select an item to see and edit its details.
              </p>
            )}
          </div>
        </div>

        {canWrite && historyItem && (
          <MenuItemHistoryDialog item={historyItem} onClose={() => setHistoryItem(null)} />
        )}
        {canWrite && customizationItem && (
          <MenuCustomizationsDialog
            item={customizationItem}
            onClose={() => setCustomizationItem(null)}
          />
        )}
      </main>
    </div>
  );
}
