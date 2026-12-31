import { Feature } from '@rms/entitlements';
import { Permission } from '@rms/permissions';
import {
  Box,
  CalendarCheck,
  ClipboardCheck,
  ClipboardList,
  LayoutDashboard,
  ListChecks,
  type LucideIcon,
  MessageSquare,
  PieChart,
  QrCode,
  Receipt,
  SearchCheck,
  Soup,
  Trash2,
  Users,
} from 'lucide-react';

export type NavItem = {
  label: string;
  icon: LucideIcon;
  /** Present when the module has a live page. Items without an `href` are not rendered yet. */
  href?: string;
  /** The page's name on its hub's tab bar (e.g. "Stock" for Inventory). */
  tabLabel?: string;
  /** Additional routes that belong to this navigation item. */
  activePaths?: readonly string[];
  /** Shown only when the role holds this permission. Omit for items everyone can see. */
  permission?: Permission;
  /**
   * A count badge: `missing-recipes` from the setup checklist (owners and managers);
   * `qr-waiting` = guest QR orders awaiting the viewer's approval (live);
   * `waste-review` = waste entries waiting for the viewer's review.
   */
  badge?: 'missing-recipes' | 'qr-waiting' | 'waste-review';
  /** Shown when the role holds any of these (instead of a single `permission`). */
  anyPermission?: readonly Permission[];
  /** Shown only when the restaurant's package includes this module (hidden otherwise, no lock). */
  feature?: Feature;
};

/** The sidebar rows. Each opens a hub; a hub with two or more visible pages shows them as tabs. */
export type NavHubKey =
  'dashboard' | 'orders' | 'reservations' | 'billing' | 'menu' | 'inventory' | 'guests' | 'checks';

export type NavHub = {
  key: NavHubKey;
  label: string;
  icon: LucideIcon;
  /** The hub's pages, in tab order. The row links to the first one the user can open. */
  pages: readonly NavItem[];
  /** Draw a thin divider below this row. */
  dividerAfter?: boolean;
};

/**
 * Primary navigation: one sidebar row per hub. A row appears when the user can open at least one of
 * its pages (the page has an `href`, the role holds its `permission` and the package includes its
 * `feature`). Routes are unchanged; hub tabs are plain links between them.
 */
export const NAV_HUBS: readonly NavHub[] = [
  {
    key: 'dashboard',
    label: 'Dashboard',
    icon: LayoutDashboard,
    dividerAfter: true,
    pages: [
      {
        label: 'Dashboard',
        icon: LayoutDashboard,
        href: '/dashboard',
        permission: Permission.DASHBOARD_READ,
      },
    ],
  },
  {
    key: 'orders',
    label: 'Orders',
    icon: ClipboardList,
    pages: [
      {
        label: 'Orders',
        tabLabel: 'Orders',
        icon: ClipboardList,
        href: '/orders',
        permission: Permission.ORDER_READ,
      },
      {
        label: 'QR orders',
        tabLabel: 'QR orders',
        icon: QrCode,
        href: '/qr-orders',
        feature: Feature.QR_ORDERING,
        permission: Permission.QR_ORDER_READ,
        badge: 'qr-waiting',
      },
    ],
  },
  {
    key: 'reservations',
    label: 'Reservations',
    icon: CalendarCheck,
    pages: [
      {
        label: 'Reservations',
        icon: CalendarCheck,
        href: '/reservations',
        permission: Permission.RESERVATION_READ,
      },
    ],
  },
  {
    key: 'billing',
    label: 'Billing',
    icon: Receipt,
    dividerAfter: true,
    pages: [
      {
        label: 'Billing',
        tabLabel: 'Bills',
        icon: Receipt,
        href: '/billing',
        permission: Permission.BILL_READ,
      },
      {
        label: 'Day closing',
        tabLabel: 'Day closing',
        icon: ClipboardCheck,
        href: '/day-closing',
        permission: Permission.DAY_CLOSING_MANAGE,
      },
    ],
  },
  {
    key: 'menu',
    label: 'Menu',
    icon: Soup,
    pages: [
      {
        label: 'Menu items',
        tabLabel: 'Items',
        icon: Soup,
        href: '/menu/items',
        activePaths: ['/menu'],
        permission: Permission.MENU_READ,
        badge: 'missing-recipes',
      },
      {
        label: 'Margins',
        tabLabel: 'Margins',
        icon: PieChart,
        href: '/margins',
        feature: Feature.MARGINS,
        permission: Permission.REPORT_READ,
      },
    ],
  },
  {
    key: 'inventory',
    label: 'Inventory',
    icon: Box,
    pages: [
      {
        label: 'Inventory',
        tabLabel: 'Stock',
        icon: Box,
        href: '/inventory',
        feature: Feature.INVENTORY,
        permission: Permission.INVENTORY_MANAGE,
      },
      {
        label: 'Waste',
        tabLabel: 'Waste',
        icon: Trash2,
        href: '/waste',
        feature: Feature.WASTE,
        anyPermission: [Permission.WASTE_LOG, Permission.WASTE_READ],
        badge: 'waste-review',
      },
      {
        label: 'Loss Detective',
        tabLabel: 'Loss Detective',
        icon: SearchCheck,
        href: '/inventory/loss',
        feature: Feature.LOSS_DETECTIVE,
        permission: Permission.LOSS_READ,
      },
    ],
  },
  {
    key: 'guests',
    label: 'Guests',
    icon: Users,
    pages: [
      {
        label: 'Guests',
        tabLabel: 'Guests',
        icon: Users,
        href: '/guests',
        permission: Permission.GUEST_READ,
      },
      {
        label: 'Guest feedback',
        tabLabel: 'Feedback',
        icon: MessageSquare,
        href: '/guest-feedback',
        feature: Feature.QR_ORDERING,
        anyPermission: [Permission.QR_SETTINGS_WRITE, Permission.RESTAURANT_WRITE],
      },
    ],
  },
  {
    key: 'checks',
    label: 'Checks',
    icon: ListChecks,
    pages: [
      {
        label: 'Operating checks',
        icon: ListChecks,
        href: '/operating-tasks',
        feature: Feature.OPERATING_TASKS,
        permission: Permission.TASK_READ,
      },
    ],
  },
];

/** Flat list of every page across all hubs. */
export const NAV_ITEMS: readonly NavItem[] = NAV_HUBS.flatMap((hub) => hub.pages);

/** The length of the longest route of `item` that `pathname` sits on (0 when none matches). */
function matchLength(pathname: string, item: NavItem): number {
  const routes = [item.href, ...(item.activePaths ?? [])].filter((route): route is string =>
    Boolean(route),
  );
  return Math.max(
    0,
    ...routes
      .filter((route) => pathname === route || pathname.startsWith(`${route}/`))
      .map((route) => route.length),
  );
}

/** The hub pages the user can open, in tab order. */
export function visibleHubPages(
  hub: NavHub,
  can: (permission: Permission) => boolean,
  has: (feature: Feature) => boolean,
): (NavItem & { href: string })[] {
  return hub.pages.filter((page) => isNavItemVisible(page, can, has));
}

/** The page that owns `pathname`: the one whose route matches the longest prefix. */
export function activeHubPage<T extends NavItem>(
  pathname: string,
  pages: readonly T[],
): T | undefined {
  let best: T | undefined;
  let bestLength = 0;
  for (const page of pages) {
    const length = matchLength(pathname, page);
    if (length > bestLength) {
      best = page;
      bestLength = length;
    }
  }
  return best;
}

/** The hub `pathname` belongs to, including nested routes (e.g. `/inventory/loss/cases/:id`). */
export function hubForPath(pathname: string): NavHub | undefined {
  const page = activeHubPage(pathname, NAV_ITEMS);
  return page && NAV_HUBS.find((hub) => hub.pages.includes(page));
}

/**
 * Whether the user sees this item: it has a live page, the role holds its permission(s) and the
 * restaurant's package includes its feature. Roles and features are independent; both must pass.
 */
export function isNavItemVisible(
  item: NavItem,
  can: (permission: Permission) => boolean,
  has: (feature: Feature) => boolean,
): item is NavItem & { href: string } {
  return (
    Boolean(item.href) &&
    (!item.feature || has(item.feature)) &&
    (!item.permission || can(item.permission)) &&
    (!item.anyPermission || item.anyPermission.some((permission) => can(permission)))
  );
}

/** Up to two initials from a person's name, for the avatar. */
export function initialsOf(name: string | undefined): string {
  const words = (name ?? '').trim().split(/\s+/).filter(Boolean);
  const letters = words.length > 1 ? [words[0]![0], words.at(-1)![0]] : [words[0]?.[0]];
  return letters.join('').toUpperCase() || '?';
}
