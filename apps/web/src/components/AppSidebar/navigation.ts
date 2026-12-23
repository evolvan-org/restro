import { Feature } from '@rms/entitlements';
import { Permission } from '@rms/permissions';
import {
  Box,
  CalendarCheck,
  ClipboardCheck,
  ClipboardList,
  CreditCard,
  LayoutDashboard,
  LayoutGrid,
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

export type NavGroup = {
  label?: string;
  items: readonly NavItem[];
};

/**
 * Primary navigation grouped by domain ("SERVICE" and "MANAGE").
 * An item appears only when its module has an `href`, the role holds its `permission` and the
 * package includes its `feature`.
 */
export const NAV_GROUPS: readonly NavGroup[] = [
  {
    items: [
      {
        label: 'Dashboard',
        icon: LayoutDashboard,
        href: '/dashboard',
        permission: Permission.DASHBOARD_READ,
      },
    ],
  },
  {
    label: 'SERVICE',
    items: [
      {
        label: 'Orders',
        icon: ClipboardList,
        href: '/orders',
        permission: Permission.ORDER_READ,
      },
      {
        label: 'QR orders',
        icon: QrCode,
        href: '/qr-orders',
        feature: Feature.QR_ORDERING,
        permission: Permission.QR_ORDER_READ,
        badge: 'qr-waiting',
      },
      {
        label: 'Reservations',
        icon: CalendarCheck,
        href: '/reservations',
        permission: Permission.RESERVATION_READ,
      },
      {
        label: 'Billing',
        icon: Receipt,
        href: '/billing',
        permission: Permission.BILL_READ,
      },
      {
        label: 'Day closing',
        icon: ClipboardCheck,
        href: '/day-closing',
        permission: Permission.DAY_CLOSING_MANAGE,
      },
      {
        label: 'Waste',
        icon: Trash2,
        href: '/waste',
        feature: Feature.WASTE,
        anyPermission: [Permission.WASTE_LOG, Permission.WASTE_READ],
        badge: 'waste-review',
      },
    ],
  },
  {
    label: 'MANAGE',
    items: [
      {
        label: 'Operating checks',
        icon: ClipboardList,
        href: '/operating-tasks',
        feature: Feature.OPERATING_TASKS,
        permission: Permission.TASK_READ,
      },
      {
        label: 'Menu items',
        icon: Soup,
        href: '/menu/items',
        activePaths: ['/menu'],
        permission: Permission.MENU_READ,
        badge: 'missing-recipes',
      },
      {
        label: 'Inventory',
        icon: Box,
        href: '/inventory',
        feature: Feature.INVENTORY,
        permission: Permission.INVENTORY_MANAGE,
      },
      {
        label: 'Loss Detective',
        icon: SearchCheck,
        href: '/inventory/loss',
        feature: Feature.LOSS_DETECTIVE,
        permission: Permission.LOSS_READ,
      },
      {
        label: 'Margins',
        icon: PieChart,
        href: '/margins',
        feature: Feature.MARGINS,
        permission: Permission.REPORT_READ,
      },
      {
        label: 'Guests',
        icon: Users,
        href: '/guests',
        permission: Permission.GUEST_READ,
      },
      {
        label: 'Guest feedback',
        icon: MessageSquare,
        href: '/guest-feedback',
        feature: Feature.QR_ORDERING,
        anyPermission: [Permission.QR_SETTINGS_WRITE, Permission.RESTAURANT_WRITE],
      },
      {
        label: 'Plans and billing',
        icon: CreditCard,
        href: '/plans',
        permission: Permission.SUBSCRIPTION_MANAGE,
      },
    ],
  },
];

/** Flat list of all navigation items across all groups. */
export const NAV_ITEMS: readonly NavItem[] = NAV_GROUPS.flatMap((group) => group.items);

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
