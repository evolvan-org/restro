import { type TodaySummary, todaySummarySchema } from '@rms/api-contract';
import { type QueryClient, useQuery, type UseQueryResult } from '@tanstack/react-query';

import { api } from '@/lib/api';
import { BOARD_REFRESH_MS } from '@/lib/board-refresh';

import { TableQueryKey } from '../types/TableQueryKey';

export const TODAY_SUMMARY_QUERY_KEY = 'today-summary';

export async function refreshTableStatusQueries(queryClient: QueryClient): Promise<void> {
  const keys = [[TableQueryKey.Tables], [TODAY_SUMMARY_QUERY_KEY]];
  await Promise.all(keys.map((queryKey) => queryClient.cancelQueries({ queryKey })));
  await Promise.all(keys.map((queryKey) => queryClient.invalidateQueries({ queryKey })));
}

export function useTodaySummary(): UseQueryResult<TodaySummary> {
  return useQuery({
    queryKey: [TODAY_SUMMARY_QUERY_KEY],
    queryFn: async ({ signal }): Promise<TodaySummary> => {
      const response = await api.get('/dashboard/today-summary', {
        signal,
        errorDisplay: 'inline',
      });
      return todaySummarySchema.parse(response.data);
    },
    staleTime: 0,
    refetchInterval: BOARD_REFRESH_MS,
  });
}
