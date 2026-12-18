import { Permission } from '@rms/permissions';

type RouteRule = {
  /** Matches the path itself and everything beneath it. */
  path: string;
  /** The user needs at least one of these (OR semantics). */
  permissions: readonly Permission[];
};

/**
 * Permission required to open each protected route — the single source of truth for route-level
 * access. The most specific (longest) matching `path` wins. Routes not listed here (profile,
 * change-password, onboarding, forbidden) are open to every signed-in user.
 * UI gating only; the API remains the source of enforcement.
 */
export const ROUTE_RULES: readonly RouteRule[] = [
  { path: '/dashboard', permissions: [Permission.DASHBOARD_READ] },
  { path: '/orders', permissions: [Permission.ORDER_READ] },
  { path: '/reservations', permissions: [Permission.RESERVATION_READ] },
  { path: '/qr-orders', permissions: [Permission.QR_ORDER_READ] },
  { path: '/qr-orders/alerts', permissions: [Permission.QR_ORDER_MANAGE] },
  {
    path: '/guest-feedback',
    permissions: [Permission.QR_SETTINGS_WRITE, Permission.RESTAURANT_WRITE],
  },
  { path: '/guests', permissions: [Permission.GUEST_READ] },
  { path: '/billing', permissions: [Permission.BILL_READ] },
  { path: '/day-closing', permissions: [Permission.DAY_CLOSING_MANAGE] },
  { path: '/menu', permissions: [Permission.MENU_READ] },
  { path: '/menu/import', permissions: [Permission.MENU_SCAN] },
  { path: '/margins', permissions: [Permission.REPORT_READ] },
  { path: '/inventory', permissions: [Permission.INVENTORY_MANAGE] },
  { path: '/inventory/scan-invoice', permissions: [Permission.INVENTORY_SCAN_INVOICE] },
  { path: '/inventory/stock-count', permissions: [Permission.STOCK_COUNT_WRITE] },
  { path: '/inventory/loss', permissions: [Permission.LOSS_READ] },
  { path: '/waste', permissions: [Permission.WASTE_LOG, Permission.WASTE_READ] },
  { path: '/waste/new', permissions: [Permission.WASTE_LOG] },
  { path: '/waste/voids', permissions: [Permission.WASTE_LOG] },
  {
    path: '/waste/log',
    permissions: [Permission.WASTE_LOG, Permission.WASTE_READ, Permission.WASTE_REVIEW],
  },
  { path: '/waste/review', permissions: [Permission.WASTE_REVIEW] },
  { path: '/kitchen', permissions: [Permission.KOT_READ] },
  { path: '/bar', permissions: [Permission.KOT_READ] },
  { path: '/staff', permissions: [Permission.USER_READ] },
  { path: '/tables', permissions: [Permission.SETTINGS_READ] },
  { path: '/dining-sections', permissions: [Permission.SETTINGS_READ] },
  {
    path: '/restaurant/settings',
    permissions: [
      Permission.SETTINGS_READ,
      Permission.USER_READ,
      Permission.ROLE_READ,
      Permission.WASTE_SETTINGS,
      Permission.LOSS_READ,
    ],
  },
  { path: '/restaurant/settings/general', permissions: [Permission.SETTINGS_READ] },
  { path: '/restaurant/settings/team', permissions: [Permission.USER_READ] },
  { path: '/restaurant/settings/roles', permissions: [Permission.ROLE_READ] },
  { path: '/restaurant/settings/dining-sections', permissions: [Permission.SETTINGS_READ] },
  { path: '/restaurant/settings/tables', permissions: [Permission.SETTINGS_READ] },
  { path: '/restaurant/settings/floor-board', permissions: [Permission.SETTINGS_READ] },
  { path: '/restaurant/settings/menu-categories', permissions: [Permission.MENU_READ] },
  { path: '/restaurant/settings/printing', permissions: [Permission.SETTINGS_READ] },
  { path: '/restaurant/settings/tax-discounts', permissions: [Permission.SETTINGS_READ] },
  { path: '/restaurant/settings/cancellation-reasons', permissions: [Permission.SETTINGS_READ] },
  { path: '/restaurant/settings/qr-ordering', permissions: [Permission.SETTINGS_READ] },
  { path: '/restaurant/settings/void-reasons', permissions: [Permission.SETTINGS_READ] },
  { path: '/restaurant/settings/loss-detective', permissions: [Permission.LOSS_READ] },
  { path: '/restaurant/settings/waste-policy', permissions: [Permission.WASTE_SETTINGS] },
  { path: '/restaurant/settings/waste-reasons', permissions: [Permission.WASTE_SETTINGS] },
];

/** Permissions required for `pathname`, or `null` when the route is open to any signed-in user. */
export function getRoutePermissions(pathname: string): readonly Permission[] | null {
  let best: RouteRule | null = null;
  for (const rule of ROUTE_RULES) {
    const matches = pathname === rule.path || pathname.startsWith(`${rule.path}/`);
    if (matches && (!best || rule.path.length > best.path.length)) best = rule;
  }
  return best ? best.permissions : null;
}
