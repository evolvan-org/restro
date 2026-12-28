import { Feature } from '@rms/entitlements';
import { Permission } from '@rms/permissions';

type RouteRule = {
  /** Matches the path itself and everything beneath it. */
  path: string;
  /** The user needs at least one of these (OR semantics). Empty: open to every signed-in user. */
  permissions: readonly Permission[];
  /**
   * The package module the route belongs to. A missing module shows the upgrade prompt instead of
   * the page (the role check still runs first).
   */
  feature?: Feature;
};

/**
 * Permission (and package module) required to open each protected route — the single source of
 * truth for route-level access. The most specific (longest) matching `path` wins. Routes not listed
 * here (onboarding, forbidden) and those with no permissions (Settings Profile and Security, Plans)
 * are open to every signed-in user.
 * UI gating only; the API remains the source of enforcement.
 */
export const ROUTE_RULES: readonly RouteRule[] = [
  { path: '/dashboard', permissions: [Permission.DASHBOARD_READ] },
  { path: '/orders', permissions: [Permission.ORDER_READ] },
  { path: '/reservations', permissions: [Permission.RESERVATION_READ] },
  { path: '/qr-orders', permissions: [Permission.QR_ORDER_READ], feature: Feature.QR_ORDERING },
  { path: '/qr-orders/alerts', permissions: [Permission.QR_ORDER_MANAGE] },
  {
    path: '/guest-feedback',
    permissions: [Permission.QR_SETTINGS_WRITE, Permission.RESTAURANT_WRITE],
    feature: Feature.QR_ORDERING,
  },
  { path: '/guests', permissions: [Permission.GUEST_READ] },
  { path: '/billing', permissions: [Permission.BILL_READ] },
  { path: '/day-closing', permissions: [Permission.DAY_CLOSING_MANAGE] },
  { path: '/menu', permissions: [Permission.MENU_READ] },
  { path: '/menu/import', permissions: [Permission.MENU_SCAN], feature: Feature.AI_SCANS },
  { path: '/margins', permissions: [Permission.REPORT_READ], feature: Feature.MARGINS },
  { path: '/inventory', permissions: [Permission.INVENTORY_MANAGE], feature: Feature.INVENTORY },
  {
    path: '/inventory/scan-invoice',
    permissions: [Permission.INVENTORY_SCAN_INVOICE],
    feature: Feature.AI_SCANS,
  },
  { path: '/inventory/stock-count', permissions: [Permission.STOCK_COUNT_WRITE] },
  { path: '/inventory/loss', permissions: [Permission.LOSS_READ], feature: Feature.LOSS_DETECTIVE },
  {
    path: '/waste',
    permissions: [Permission.WASTE_LOG, Permission.WASTE_READ],
    feature: Feature.WASTE,
  },
  { path: '/waste/new', permissions: [Permission.WASTE_LOG] },
  { path: '/waste/voids', permissions: [Permission.WASTE_LOG] },
  {
    path: '/waste/log',
    permissions: [Permission.WASTE_LOG, Permission.WASTE_READ, Permission.WASTE_REVIEW],
  },
  { path: '/waste/review', permissions: [Permission.WASTE_REVIEW] },
  {
    path: '/operating-tasks',
    permissions: [Permission.TASK_READ],
    feature: Feature.OPERATING_TASKS,
  },
  { path: '/kitchen', permissions: [Permission.KOT_READ] },
  { path: '/bar', permissions: [Permission.KOT_READ] },
  { path: '/dispatch', permissions: [Permission.KOT_DISPATCH] },
  { path: '/staff', permissions: [Permission.USER_READ] },
  { path: '/tables', permissions: [Permission.SETTINGS_READ] },
  { path: '/dining-sections', permissions: [Permission.SETTINGS_READ] },
  // The Settings index, Profile and Security are open to everyone; each other tab has its own rule.
  { path: '/restaurant/settings', permissions: [] },
  { path: '/restaurant/settings/general', permissions: [Permission.SETTINGS_READ] },
  // Also covers the provider sub-pages (/payments/razorpay, ...).
  { path: '/restaurant/settings/payments', permissions: [Permission.SETTINGS_READ] },
  { path: '/restaurant/settings/day-closing', permissions: [Permission.SETTINGS_READ] },
  { path: '/restaurant/settings/peg-sizes', permissions: [Permission.SETTINGS_READ] },
  {
    path: '/restaurant/settings/whatsapp',
    permissions: [Permission.SETTINGS_READ],
    feature: Feature.WHATSAPP,
  },
  // Staff see the plan without pay buttons; banners and upgrade prompts link everyone here.
  { path: '/restaurant/settings/plans', permissions: [] },
  { path: '/restaurant/settings/team', permissions: [Permission.USER_READ] },
  { path: '/restaurant/settings/roles', permissions: [Permission.ROLE_READ] },
  { path: '/restaurant/settings/dining-sections', permissions: [Permission.SETTINGS_READ] },
  { path: '/restaurant/settings/tables', permissions: [Permission.SETTINGS_READ] },
  { path: '/restaurant/settings/floor-board', permissions: [Permission.SETTINGS_READ] },
  { path: '/restaurant/settings/dispatch', permissions: [Permission.SETTINGS_READ] },
  { path: '/restaurant/settings/menu-categories', permissions: [Permission.MENU_READ] },
  {
    path: '/restaurant/settings/printing',
    permissions: [Permission.SETTINGS_READ],
    feature: Feature.THERMAL_PRINTING,
  },
  { path: '/restaurant/settings/tax-discounts', permissions: [Permission.SETTINGS_READ] },
  { path: '/restaurant/settings/cancellation-reasons', permissions: [Permission.SETTINGS_READ] },
  {
    path: '/restaurant/settings/qr-ordering',
    permissions: [Permission.SETTINGS_READ],
    feature: Feature.QR_ORDERING,
  },
  {
    path: '/restaurant/settings/void-reasons',
    permissions: [Permission.SETTINGS_READ],
    feature: Feature.VOID_CONTROLS,
  },
  {
    path: '/restaurant/settings/loss-detective',
    permissions: [Permission.LOSS_READ],
    feature: Feature.LOSS_DETECTIVE,
  },
  {
    path: '/restaurant/settings/waste-policy',
    permissions: [Permission.WASTE_SETTINGS],
    feature: Feature.WASTE,
  },
  {
    path: '/restaurant/settings/waste-reasons',
    permissions: [Permission.WASTE_SETTINGS],
    feature: Feature.WASTE,
  },
];

/** Permissions required for `pathname`, or `null` when the route is open to any signed-in user. */
export function getRoutePermissions(pathname: string): readonly Permission[] | null {
  let best: RouteRule | null = null;
  for (const rule of ROUTE_RULES) {
    const matches = pathname === rule.path || pathname.startsWith(`${rule.path}/`);
    if (matches && (!best || rule.path.length > best.path.length)) best = rule;
  }
  return best?.permissions.length ? best.permissions : null;
}

/**
 * The package module `pathname` belongs to, or `undefined` for core routes. Only rules with a
 * `feature` take part, so a sub-route without its own (`/inventory/stock-count`) inherits its
 * parent's module; the most specific (longest) match wins.
 */
export function getRouteFeature(pathname: string): Feature | undefined {
  let best: RouteRule | null = null;
  for (const rule of ROUTE_RULES) {
    if (!rule.feature) continue;
    const matches = pathname === rule.path || pathname.startsWith(`${rule.path}/`);
    if (matches && (!best || rule.path.length > best.path.length)) best = rule;
  }
  return best?.feature;
}
