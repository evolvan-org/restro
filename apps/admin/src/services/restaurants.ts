import {
  type AdminEntitlementChange,
  type AdminRestaurantDetail,
  adminRestaurantDetailSchema,
  type AdminRestaurantListQuery,
  type AdminRestaurantListResponse,
  adminRestaurantListResponseSchema,
  type AdminSubscriptionChange,
} from '@rms/api-contract';
import {
  keepPreviousData,
  useMutation,
  type UseMutationResult,
  useQuery,
  useQueryClient,
  type UseQueryResult,
} from '@tanstack/react-query';

import { api } from '@/lib/api';

import { AdminQueryKey } from './query-keys';

/** The previous page stays on screen while the next one loads. */
export function useAdminRestaurants(
  query: AdminRestaurantListQuery,
): UseQueryResult<AdminRestaurantListResponse> {
  return useQuery({
    queryKey: [AdminQueryKey.Restaurants, query],
    queryFn: async (): Promise<AdminRestaurantListResponse> => {
      const { data } = await api.get<unknown>('/admin/restaurants', { params: query });
      return adminRestaurantListResponseSchema.parse(data);
    },
    placeholderData: keepPreviousData,
  });
}

/** Includes the audit trail, so it's fetched only once a restaurant is opened. */
export function useAdminRestaurant(id: string | null): UseQueryResult<AdminRestaurantDetail> {
  return useQuery({
    queryKey: [AdminQueryKey.Restaurant, id],
    queryFn: async (): Promise<AdminRestaurantDetail> => {
      const { data } = await api.get<unknown>(`/admin/restaurants/${id}`);
      return adminRestaurantDetailSchema.parse(data);
    },
    enabled: id !== null,
  });
}

export function useChangeSubscription(
  id: string,
): UseMutationResult<AdminRestaurantDetail, Error, AdminSubscriptionChange> {
  return useRestaurantChange(id, async (body) => {
    const { data } = await api.patch<unknown>(`/admin/restaurants/${id}/subscription`, body);
    return adminRestaurantDetailSchema.parse(data);
  });
}

export function useChangeEntitlement(
  id: string,
): UseMutationResult<AdminRestaurantDetail, Error, AdminEntitlementChange> {
  return useRestaurantChange(id, async (body) => {
    const { data } = await api.post<unknown>(`/admin/restaurants/${id}/entitlements`, body);
    return adminRestaurantDetailSchema.parse(data);
  });
}

function useRestaurantChange<Body>(
  id: string,
  mutationFn: (body: Body) => Promise<AdminRestaurantDetail>,
): UseMutationResult<AdminRestaurantDetail, Error, Body> {
  const queryClient = useQueryClient();

  return useMutation<AdminRestaurantDetail, Error, Body>({
    mutationFn,
    onSuccess: (restaurant) => {
      queryClient.setQueryData([AdminQueryKey.Restaurant, id], restaurant);
      void queryClient.invalidateQueries({ queryKey: [AdminQueryKey.Restaurants] });
      // Packages show how many restaurants are on them.
      void queryClient.invalidateQueries({ queryKey: [AdminQueryKey.Packages] });
    },
    // A conflict means someone else changed the plan; a lost response may still have been saved.
    onError: () => {
      void queryClient.invalidateQueries({ queryKey: [AdminQueryKey.Restaurant, id] });
    },
  });
}
