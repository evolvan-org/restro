import { Permission } from '@rms/permissions';

import { isNavItemVisible, NAV_ITEMS } from '@/components/AppSidebar/navigation';
import useFeatures from '@/hooks/auth/useFeatures';
import usePermissions from '@/hooks/auth/usePermissions';

/**
 * Where to send a user who opened a page they cannot access: the dashboard, or — for a role without
 * dashboard access — the first sidebar page they can open (and their plan includes), falling back to their profile (open to
 * everyone, so the redirect can never loop).
 */
export default function useAccessibleHome(): string {
  const { can } = usePermissions();
  const { has } = useFeatures();
  if (can(Permission.DASHBOARD_READ)) return '/dashboard';
  const firstItem = NAV_ITEMS.find((item) => isNavItemVisible(item, can, has));
  return firstItem?.href ?? '/restaurant/settings/profile';
}
