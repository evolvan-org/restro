import { Feature } from '@rms/entitlements';
import { Permission } from '@rms/permissions';

import useFeatures from '@/hooks/auth/useFeatures';
import usePermissions from '@/hooks/auth/usePermissions';
import { useNotifications } from '@/services/api/requests/notifications';
import { useSetupChecklist } from '@/services/api/requests/onboarding';
import { useQrSummary } from '@/services/api/requests/qr-orders';
import { useWasteReviewCount } from '@/services/api/requests/waste';

import type { NavItem } from './navigation';

/** Amber, for counts that are a to-do rather than an alert (waste waiting for review). */
export const REVIEW_BADGE_COLOR = '#b45309';
export const ALERT_BADGE_COLOR = 'var(--qs-es)';

/**
 * The count badge of each navigation page. Shared by the sidebar rows (which add up their pages)
 * and the hub tabs (one count per page). The queries are cached, so both read the same data.
 */
export default function useNavCounts(): (page: NavItem) => number {
  const { can } = usePermissions();
  const { has } = useFeatures();
  const notifications = useNotifications().data?.data;
  const attention: Partial<Record<string, number>> = {
    '/orders':
      notifications?.filter(({ type, readAt }) => !readAt && type === 'kot.ready').length ?? 0,
    '/reservations':
      notifications?.filter(({ type, readAt }) => !readAt && type === 'reservation.created')
        .length ?? 0,
  };
  // Recipes belong to the inventory module; without it there's nothing to count (REST-167). The
  // query is shared with the setup checklist, so the count is dropped, not just left unfetched.
  const recipeCount = useSetupChecklist(can(Permission.MENU_WRITE)).data?.missingRecipeCount ?? 0;
  const missingRecipes = has(Feature.INVENTORY) ? recipeCount : 0;
  const qrWaiting =
    useQrSummary(can(Permission.QR_ORDER_READ) && has(Feature.QR_ORDERING), false).data
      ?.myWaitingCount ?? 0;
  const wasteReview = useWasteReviewCount(can(Permission.WASTE_REVIEW) && has(Feature.WASTE));

  return ({ badge, href }) => {
    if (badge === 'missing-recipes') return missingRecipes;
    if (badge === 'qr-waiting') return qrWaiting;
    if (badge === 'waste-review') return wasteReview;
    return href ? (attention[href] ?? 0) : 0;
  };
}
