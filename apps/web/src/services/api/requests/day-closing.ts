import {
  type CloseDayRequest,
  type DayClosingList,
  dayClosingListSchema,
  type DayClosingPreview,
  dayClosingPreviewSchema,
  type DayClosingRecord,
  dayClosingRecordSchema,
  type ReopenDayRequest,
} from '@rms/api-contract';
import {
  useMutation,
  type UseMutationResult,
  useQuery,
  useQueryClient,
  type UseQueryResult,
} from '@tanstack/react-query';
import { toast } from 'sonner';

import useShowApiError from '@/hooks/api/useShowApiError';
import { api } from '@/lib/api';
import { useAccessToken } from '@/store/hooks/auth';

import { BILL_QUERY_KEY } from './bills';
import { TODAY_SUMMARY_QUERY_KEY } from './dashboard';

export const DAY_CLOSING_QUERY_KEY = 'day-closing';

/** What closing `date` (default: the current business day) would look like. */
export function useDayClosingPreview(
  date: string | undefined,
  enabled = true,
): UseQueryResult<DayClosingPreview> {
  const accessToken = useAccessToken();
  return useQuery({
    queryKey: [DAY_CLOSING_QUERY_KEY, 'preview', date ?? null],
    enabled: enabled && Boolean(accessToken),
    queryFn: async ({ signal }): Promise<DayClosingPreview> => {
      const response = await api.get('/day-closing/preview', {
        params: date ? { date } : undefined,
        signal,
        errorDisplay: 'inline',
      });
      return dayClosingPreviewSchema.parse(response.data);
    },
    refetchOnWindowFocus: false,
  });
}

/** The latest closings, newest first. */
export function useDayClosingHistory(enabled = true): UseQueryResult<DayClosingList> {
  const accessToken = useAccessToken();
  return useQuery({
    queryKey: [DAY_CLOSING_QUERY_KEY, 'history'],
    enabled: enabled && Boolean(accessToken),
    queryFn: async ({ signal }): Promise<DayClosingList> => {
      const response = await api.get('/day-closing', { signal, errorDisplay: 'inline' });
      return dayClosingListSchema.parse(response.data);
    },
    refetchOnWindowFocus: false,
  });
}

/** The stored closing for one business date. */
export function useDayClosing(
  date: string | undefined,
  enabled = true,
): UseQueryResult<DayClosingRecord> {
  const accessToken = useAccessToken();
  return useQuery({
    queryKey: [DAY_CLOSING_QUERY_KEY, 'record', date ?? null],
    enabled: enabled && Boolean(date) && Boolean(accessToken),
    queryFn: async ({ signal }): Promise<DayClosingRecord> => {
      const response = await api.get(`/day-closing/${date}`, { signal, errorDisplay: 'inline' });
      return dayClosingRecordSchema.parse(response.data);
    },
    refetchOnWindowFocus: false,
  });
}

/** Closing or reopening a day changes the dates and totals every report reads. */
function useInvalidateAfterChange(): () => Promise<unknown> {
  const queryClient = useQueryClient();
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: [DAY_CLOSING_QUERY_KEY] }),
      queryClient.invalidateQueries({ queryKey: ['reports'] }),
      queryClient.invalidateQueries({ queryKey: [BILL_QUERY_KEY] }),
      queryClient.invalidateQueries({ queryKey: [TODAY_SUMMARY_QUERY_KEY] }),
    ]);
}

export function useCloseDay(): UseMutationResult<DayClosingRecord, Error, CloseDayRequest> {
  const invalidate = useInvalidateAfterChange();
  const showApiError = useShowApiError('Unable to close the business day.');
  return useMutation<DayClosingRecord, Error, CloseDayRequest>({
    mutationFn: async (input): Promise<DayClosingRecord> => {
      const response = await api.post('/day-closing/close', input);
      return dayClosingRecordSchema.parse(response.data);
    },
    onError: showApiError,
    onSuccess: async () => {
      await invalidate();
      toast.success('Business day closed.');
    },
  });
}

export function useReopenDay(
  date: string,
): UseMutationResult<DayClosingRecord, Error, ReopenDayRequest> {
  const invalidate = useInvalidateAfterChange();
  const showApiError = useShowApiError('Unable to reopen the business day.');
  return useMutation<DayClosingRecord, Error, ReopenDayRequest>({
    mutationFn: async (input): Promise<DayClosingRecord> => {
      const response = await api.post(`/day-closing/${date}/reopen`, input);
      return dayClosingRecordSchema.parse(response.data);
    },
    onError: showApiError,
    onSuccess: async () => {
      await invalidate();
      toast.success('Business day reopened.');
    },
  });
}
