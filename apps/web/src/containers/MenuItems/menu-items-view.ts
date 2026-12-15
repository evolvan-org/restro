import type { MenuCategory, MenuItem } from '@rms/api-contract';

/** The page's segmented filter (REST-152). Every filter but `inactive` shows active items only. */
export type MenuFilter = 'all' | 'available' | 'sold-out' | 'attention' | 'inactive';

export const MENU_FILTERS: readonly { value: MenuFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'available', label: 'Available' },
  { value: 'sold-out', label: 'Sold out' },
  { value: 'attention', label: 'Needs attention' },
  { value: 'inactive', label: 'Inactive' },
];

export type MenuItemGroup = { id: string; name: string; items: MenuItem[] };

/** An AI-drafted recipe nobody reviewed, or a required recipe that is missing. */
export function needsRecipeCheck(item: MenuItem): boolean {
  return (
    item.isActive &&
    item.setupIssues.some((issue) => issue === 'RECIPE_UNREVIEWED' || issue === 'RECIPE_MISSING')
  );
}

export function matchesFilter(item: MenuItem, filter: MenuFilter): boolean {
  if (filter === 'inactive') return !item.isActive;
  if (!item.isActive) return false;
  switch (filter) {
    case 'available':
      return item.isAvailable;
    case 'sold-out':
      return !item.isAvailable;
    case 'attention':
      return needsRecipeCheck(item);
    default:
      return true;
  }
}

/** Case-insensitive match on name or description; `q` is already trimmed. */
export function matchesSearch(item: MenuItem, q: string): boolean {
  if (!q) return true;
  const needle = q.toLowerCase();
  return (
    item.name.toLowerCase().includes(needle) ||
    (item.description ?? '').toLowerCase().includes(needle)
  );
}

/** Count per filter segment, after the category and search are applied. */
export function filterCounts(
  items: readonly MenuItem[],
  categoryId: string,
  q: string,
): Record<MenuFilter, number> {
  const scoped = items.filter(
    (item) => (!categoryId || item.categoryId === categoryId) && matchesSearch(item, q),
  );
  const counts = {} as Record<MenuFilter, number>;
  for (const { value } of MENU_FILTERS) {
    counts[value] = scoped.filter((item) => matchesFilter(item, value)).length;
  }
  return counts;
}

/** Count per category id plus the "All items" total, after the filter and search are applied. */
export function categoryCounts(
  items: readonly MenuItem[],
  filter: MenuFilter,
  q: string,
): { total: number; byCategory: Map<string, number> } {
  const byCategory = new Map<string, number>();
  let total = 0;
  for (const item of items) {
    if (!matchesFilter(item, filter) || !matchesSearch(item, q)) continue;
    total += 1;
    byCategory.set(item.categoryId, (byCategory.get(item.categoryId) ?? 0) + 1);
  }
  return { total, byCategory };
}

/** Items grouped by category in display order; empty groups are left out. */
export function groupByCategory(
  items: readonly MenuItem[],
  categories: readonly MenuCategory[],
): MenuItemGroup[] {
  const known = new Set(categories.map((category) => category.id));
  const ordered = [...categories].sort(
    (a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name),
  );
  const groups: MenuItemGroup[] = ordered.map((category) => ({
    id: category.id,
    name: category.name,
    items: items.filter((item) => item.categoryId === category.id),
  }));
  const orphans = items.filter((item) => !known.has(item.categoryId));
  groups.push({ id: 'uncategorised', name: 'Uncategorised', items: orphans });
  return groups.filter((group) => group.items.length > 0);
}

const rupees = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});

export function formatPrice(price: string | number): string {
  return rupees.format(Number(price));
}

/** `₹290`, or `₹180 – ₹320` for an item with sizes. */
export function priceLabel(item: MenuItem): string {
  const prices = item.variants.filter((v) => v.isActive).map((v) => Number(v.price));
  if (prices.length === 0) return formatPrice(item.price);
  const low = Math.min(...prices);
  const high = Math.max(...prices);
  return low === high ? formatPrice(low) : `${formatPrice(low)} – ${formatPrice(high)}`;
}

export type RecipeTone = 'default' | 'muted' | 'warning' | 'ai';

/**
 * Why a sold-out item can't be switched back on (REST-151: a dish without a recipe, or with
 * ingredients that have no opening stock, can't be sold). Null when it can.
 */
export function blockedFromSale(item: MenuItem): string | null {
  if (item.isAvailable) return null;
  if (item.setupIssues.includes('RECIPE_MISSING')) return 'Add a recipe to sell it';
  if (item.setupIssues.includes('RECIPE_UNREVIEWED')) return 'Review the AI recipe to sell it';
  if (item.setupIssues.includes('INGREDIENT_NOT_STOCKED'))
    return 'Enter opening stock for its ingredients to sell it';
  return null;
}

export function recipeSummary(item: MenuItem): { text: string; tone: RecipeTone } {
  if ((item.customizations?.components.length ?? 0) > 0) {
    return { text: "Combo, uses its dishes' recipes", tone: 'muted' };
  }
  if (item.setupIssues.includes('RECIPE_MISSING')) {
    return { text: 'Missing, add a recipe', tone: 'warning' };
  }
  if (item.setupIssues.includes('RECIPE_UNREVIEWED')) {
    return { text: 'AI draft, needs review', tone: 'ai' };
  }
  const count = item.recipe.length;
  return {
    text: `Reviewed · ${count} ${count === 1 ? 'ingredient' : 'ingredients'}`,
    tone: 'default',
  };
}

export function choicesSummary(item: MenuItem): string {
  return item.customizations?.groups.map((group) => group.name).join(', ') || 'None';
}
