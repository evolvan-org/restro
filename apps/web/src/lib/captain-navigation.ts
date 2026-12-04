/**
 * Captain dashboard tabs. `label` is the tab/bottom-nav text; `title` names the page in the app
 * header where the tabs are not shown (phones and touch tablets use the bottom nav instead).
 */
export const CAPTAIN_TABS = [
  { value: 'floor', label: 'Floor', title: 'My tables' },
  { value: 'orders', label: 'Orders', title: 'My orders' },
  { value: 'attention', label: 'Needs attention', title: 'Needs attention' },
] as const;

export type CaptainTab = (typeof CAPTAIN_TABS)[number]['value'];

export function getCaptainDashboardTab(value: string | null): CaptainTab {
  return CAPTAIN_TABS.find((tab) => tab.value === value)?.value ?? 'floor';
}

export function getCaptainDashboardHref(tab: CaptainTab): string {
  return tab === 'floor' ? '/dashboard' : `/dashboard?tab=${tab}`;
}
