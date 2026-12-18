import {
  type GuestDetail,
  guestDetailSchema,
  type GuestRangeQuery,
  type GuestStatisticsQuery,
  type GuestStatisticsResponse,
  guestStatisticsResponseSchema,
  type GuestSummary,
  guestSummarySchema,
} from '@rms/api-contract';
import { keepPreviousData, useQuery, type UseQueryResult } from '@tanstack/react-query';

import { api } from '@/lib/api';

export type GuestListParams = Omit<GuestStatisticsQuery, 'search'> & { search?: string };

export function useGuestSummary(
  range: GuestRangeQuery,
  enabled = true,
): UseQueryResult<GuestSummary> {
  return useQuery({
    queryKey: ['guests', 'summary', range],
    enabled,
    queryFn: async ({ signal }) => {
      const response = await api.get('/guests/summary', {
        params: range,
        signal,
        errorDisplay: 'inline',
      });
      return guestSummarySchema.parse(response.data);
    },
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: false,
  });
}

export function useGuestStatistics(
  params: GuestListParams,
  enabled = true,
): UseQueryResult<GuestStatisticsResponse> {
  return useQuery({
    queryKey: ['guests', 'statistics', params],
    enabled,
    queryFn: async ({ signal }) => {
      const response = await api.get('/guests/statistics', {
        params: { ...params, search: params.search || undefined },
        signal,
        errorDisplay: 'inline',
      });
      return guestStatisticsResponseSchema.parse(response.data);
    },
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: false,
  });
}

export function useGuestDetail(id: string | null): UseQueryResult<GuestDetail> {
  return useQuery({
    queryKey: ['guests', 'detail', id],
    enabled: id !== null,
    queryFn: async ({ signal }) => {
      const response = await api.get(`/guests/${id}/statistics`, {
        signal,
        errorDisplay: 'inline',
      });
      return guestDetailSchema.parse(response.data);
    },
    refetchOnWindowFocus: false,
  });
}
