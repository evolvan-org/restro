export const CAPTAIN_TABS = [
  { value: 'floor', label: 'Floor' },
  { value: 'orders', label: 'Orders' },
  { value: 'attention', label: 'Needs attention' },
] as const;

export type CaptainTab = (typeof CAPTAIN_TABS)[number]['value'];

const CAPTAIN_NAV_PATHS = new Set([
  '/dashboard',
  '/orders',
  '/reservations',
  '/qr-orders',
  '/billing',
  '/menu/items',
  '/profile',
]);

export function isCaptainNavigationPath(pathname: string): boolean {
  return CAPTAIN_NAV_PATHS.has(pathname);
}

export function getCaptainDashboardTab(value: string | null): CaptainTab {
  return CAPTAIN_TABS.find((tab) => tab.value === value)?.value ?? 'floor';
}

export function getCaptainDashboardHref(tab: CaptainTab): string {
  return tab === 'floor' ? '/dashboard' : `/dashboard?tab=${tab}`;
}
