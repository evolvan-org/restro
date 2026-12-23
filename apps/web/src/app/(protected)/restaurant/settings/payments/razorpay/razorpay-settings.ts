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

/** One summary of Razorpay's state, shared by the provider list and the Razorpay page header. */
export function razorpayStatus(settings: RestaurantRazorpaySettings): ProviderStatus {
  const details: string[] = [];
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
