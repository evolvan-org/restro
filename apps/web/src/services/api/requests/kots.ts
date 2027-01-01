import {
  kotBoardResponseSchema,
  type KotDestination,
  type KotQueueItem,
  kotQueueItemSchema,
  type PreparationControlRequest,
  preparationControlRequestSchema,
  type PreparationHistoryQuery,
  type PreparationHistoryResponse,
  preparationHistoryResponseSchema,
  type UpdateKotItemsRequest,
  updateKotItemsRequestSchema,
} from '@rms/api-contract';
import {
  useIsMutating,
  useMutation,
  type UseMutationResult,
  useQuery,
  useQueryClient,
  type UseQueryResult,
} from '@tanstack/react-query';

import useShowApiError from '@/hooks/api/useShowApiError';
import { api } from '@/lib/api';
import { BOARD_REFRESH_MS } from '@/lib/board-refresh';
import { withItemChanges } from '@/lib/kot-items';

import { KotQueryKey } from '../types/KotQueryKey';
import { OrderQueryKey } from '../types/OrderQueryKey';
import { RestaurantQueryKey } from '../types/RestaurantQueryKey';
import { inventoryKey } from './inventory';

type UpdateItemsContext = { previous: KotQueueItem | undefined };

export function useKotQueue(
  destination: KotDestination,
  enabled: boolean,
): UseQueryResult<KotQueueItem[]> {
  const pending = useIsMutating({ mutationKey: [KotQueryKey.Transition, destination] });
  return useQuery({
    queryKey: [KotQueryKey.Queue, destination],
    queryFn: async ({ signal }): Promise<KotQueueItem[]> => {
      const response = await api.get('/kots/board', {
        params: { destination },
        signal,
        errorDisplay: 'inline',
      });
      return kotBoardResponseSchema.parse(response.data).data;
    },
    // Cancel an overlapping read in onMutate, then suspend further reads until all
    // local changes settle. A stale poll can never overwrite an optimistic tick.
    enabled: enabled && pending === 0,
    refetchInterval: BOARD_REFRESH_MS,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
    retry: false,
  });
}

/** Starts dishes, ticks them ready (or undoes it) and completes them, shown at once (REST-182). */
export function useUpdateKotItems(
  destination: KotDestination,
  ticketId: string,
): UseMutationResult<KotQueueItem, Error, UpdateKotItemsRequest, UpdateItemsContext> {
  const queryClient = useQueryClient();
  const showApiError = useShowApiError('Unable to update the ticket.');
  const queryKey = [KotQueryKey.Queue, destination];
  const mutationKey = [KotQueryKey.Transition, destination, ticketId];

  return useMutation<KotQueueItem, Error, UpdateKotItemsRequest, UpdateItemsContext>({
    mutationKey,
    mutationFn: async (input) => {
      const response = await api.patch(
        `/kots/${ticketId}/items`,
        updateKotItemsRequestSchema.parse(input),
      );
      return kotQueueItemSchema.parse(response.data);
    },
    onMutate: async (input) => {
      await queryClient.cancelQueries({ queryKey });
      const previous = queryClient
        .getQueryData<KotQueueItem[]>(queryKey)
        ?.find((ticket) => ticket.id === ticketId);
      queryClient.setQueryData<KotQueueItem[]>(queryKey, (tickets) =>
        tickets?.flatMap((ticket) => {
          if (ticket.id !== ticketId) return [ticket];
          const next = withItemChanges(ticket, input);
          return next.status === 'COMPLETED' ? [] : [next];
        }),
      );
      return { previous };
    },
    onSuccess: (updated) => {
      queryClient.setQueryData<KotQueueItem[]>(queryKey, (tickets) =>
        tickets?.map((ticket) => (ticket.id === updated.id ? updated : ticket)),
      );
      if (updated.status === 'COMPLETED') {
        void queryClient.invalidateQueries({ queryKey: inventoryKey });
      }
    },
    onError: (error, input, context) => {
      // Restore only this ticket; another card may have changed concurrently.
      const previous = context?.previous;
      if (previous) {
        queryClient.setQueryData<KotQueueItem[]>(queryKey, (tickets) => [
          ...(tickets ?? []).filter((ticket) => ticket.id !== ticketId),
          previous,
        ]);
      }
      if (input.action === 'SERVE') {
        // Dispatch may have been turned on since this screen last checked (REST-180).
        void queryClient.invalidateQueries({ queryKey: [RestaurantQueryKey.DispatchSettings] });
      }
      showApiError(error);
    },
    onSettled: async () => {
      if (queryClient.isMutating({ mutationKey: [KotQueryKey.Transition, destination] }) === 1) {
        await queryClient.invalidateQueries({ queryKey });
      }
      await queryClient.invalidateQueries({ queryKey: [OrderQueryKey.Current] });
    },
  });
}

export function useControlPreparation(
  destination: KotDestination,
  ticketId: string,
): UseMutationResult<KotQueueItem, Error, PreparationControlRequest> {
  const queryClient = useQueryClient();
  const showApiError = useShowApiError('Unable to update preparation controls.');
  const queryKey = [KotQueryKey.Queue, destination];
  return useMutation<KotQueueItem, Error, PreparationControlRequest>({
    mutationKey: [KotQueryKey.Transition, destination, ticketId],
    mutationFn: async (input: PreparationControlRequest): Promise<KotQueueItem> => {
      const response = await api.patch(
        `/kots/${ticketId}/preparation`,
        preparationControlRequestSchema.parse(input),
      );
      return kotQueueItemSchema.parse(response.data);
    },
    onMutate: async () => {
      await queryClient.cancelQueries({ queryKey });
    },
    onSuccess: (updated) => {
      queryClient.setQueryData<KotQueueItem[]>(queryKey, (tickets) =>
        tickets?.map((ticket) => (ticket.id === updated.id ? updated : ticket)),
      );
    },
    onError: showApiError,
    onSettled: async () => {
      if (queryClient.isMutating({ mutationKey: [KotQueryKey.Transition, destination] }) === 1) {
        await queryClient.invalidateQueries({ queryKey });
      }
      await queryClient.invalidateQueries({ queryKey: [KotQueryKey.History, ticketId] });
    },
  });
}

export function usePreparationHistory(
  ticketId: string,
  query: PreparationHistoryQuery,
): UseQueryResult<PreparationHistoryResponse> {
  return useQuery({
    queryKey: [KotQueryKey.History, ticketId, query],
    queryFn: async ({ signal }) => {
      const response = await api.get(`/kots/${ticketId}/preparation-history`, {
        params: query,
        signal,
      });
      return preparationHistoryResponseSchema.parse(response.data);
    },
    retry: false,
  });
}
