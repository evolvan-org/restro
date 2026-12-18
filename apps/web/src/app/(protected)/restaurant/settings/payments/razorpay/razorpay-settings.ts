import {
  type RestaurantRazorpaySettings,
  restaurantRazorpaySettingsSchema,
} from '@rms/api-contract';
import { useQuery, type UseQueryResult } from '@tanstack/react-query';

import { api } from '@/lib/api';

import type { ProviderStatus } from '../providers';

export const RAZORPAY_SETTINGS_ENDPOINT = '/restaurant/settings/razorpay';
export const RAZORPAY_SETTINGS_QUERY_KEY = ['restaurant-razorpay-credentials'] as const;

export function useRazorpaySettings(): UseQueryResult<RestaurantRazorpaySettings> {
  return useQuery({
    queryKey: RAZORPAY_SETTINGS_QUERY_KEY,
    queryFn: async () =>
      restaurantRazorpaySettingsSchema.parse((await api.get(RAZORPAY_SETTINGS_ENDPOINT)).data),
  });
}

const ACTIVATION_LABELS: Record<string, string> = {
  requested: 'Submitted',
  needs_clarification: 'Needs details',
  under_review: 'Under review',
  activated: 'Activated',
  suspended: 'Suspended',
};

export function routeStatusLabel(settings: RestaurantRazorpaySettings): string {
  const account = settings.route.account;
  if (!account) return 'Not configured';
  if (account.enabled && account.ready) return 'Enabled';
  if (account.ready) return 'Paused';
  return ACTIVATION_LABELS[account.activationStatus ?? ''] ?? 'Pending';
}

/** One summary of Razorpay's state, shared by the provider list and the Razorpay page header. */
export function razorpayStatus(settings: RestaurantRazorpaySettings): ProviderStatus {
  if (settings.mode === 'ROUTE') {
    const account = settings.route.account;
    return {
      label: routeStatusLabel(settings),
      active: Boolean(account?.enabled && account.ready),
      configured: Boolean(account),
      details: ['Through Restro'],
    };
  }
  const details = ['Your Razorpay account'];
  if (settings.keyId) {
    details.push(settings.keyId.startsWith('rzp_test_') ? 'Test mode' : 'Live mode');
  }
  return {
    label: settings.enabled ? 'Enabled' : settings.keyId ? 'Paused' : 'Not configured',
    active: settings.enabled,
    configured: Boolean(settings.keyId),
    details,
  };
}
