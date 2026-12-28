import {
  type DispatchBoardResponse,
  dispatchBoardResponseSchema,
  type SendDispatchRequest,
  sendDispatchRequestSchema,
  type SendDispatchResponse,
  sendDispatchResponseSchema,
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

import { KotQueryKey } from '../types/KotQueryKey';
import { OrderQueryKey } from '../types/OrderQueryKey';
import { TableQueryKey } from '../types/TableQueryKey';

// Under the ticket queue key, so the live channel that refreshes the stations refreshes this too.
const BOARD_KEY = [KotQueryKey.Queue, 'DISPATCH'];
const SEND_KEY = [KotQueryKey.Transition, 'DISPATCH'];

/** REST-180: ready orders waiting at the dispatch table, and what is still cooking. */
export function useDispatchBoard(enabled: boolean): UseQueryResult<DispatchBoardResponse> {
  const sending = useIsMutating({ mutationKey: SEND_KEY });
  return useQuery({
    queryKey: BOARD_KEY,
    queryFn: async ({ signal }): Promise<DispatchBoardResponse> => {
      const response = await api.get('/kots/dispatch', { signal, errorDisplay: 'inline' });
      return dispatchBoardResponseSchema.parse(response.data);
    },
    // Pause reads while a slip is being sent, so a stale poll can't bring it back.
    enabled: enabled && sending === 0,
    refetchInterval: BOARD_REFRESH_MS,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
    retry: false,
  });
}

/** Sends one slip: exactly the dishes it shows, or nothing if they changed. */
export function useSendDispatch(): UseMutationResult<
  SendDispatchResponse,
  Error,
  SendDispatchRequest
> {
  const queryClient = useQueryClient();
  const showApiError = useShowApiError('Unable to send this order.');

  return useMutation<SendDispatchResponse, Error, SendDispatchRequest>({
    mutationKey: SEND_KEY,
    mutationFn: async (input): Promise<SendDispatchResponse> => {
      const response = await api.post('/kots/dispatch', sendDispatchRequestSchema.parse(input));
      return sendDispatchResponseSchema.parse(response.data);
    },
    onMutate: async () => {
      await queryClient.cancelQueries({ queryKey: BOARD_KEY });
    },
    onSuccess: ({ items }) => {
      const sent = new Set(items.map(({ kotItemId }) => kotItemId));
      queryClient.setQueryData<DispatchBoardResponse>(
        BOARD_KEY,
        (board) =>
          board && {
            ...board,
            ready: board.ready.flatMap((order) => {
              const tickets = order.tickets.flatMap((ticket) => {
                const left = ticket.items.filter(({ kotItemId }) => !sent.has(kotItemId));
                return left.length > 0 ? [{ ...ticket, items: left }] : [];
              });
              return tickets.length > 0 ? [{ ...order, tickets }] : [];
            }),
          },
      );
      void queryClient.invalidateQueries({ queryKey: [OrderQueryKey.Current] });
      void queryClient.invalidateQueries({ queryKey: [TableQueryKey.Tables, 'board'] });
    },
    onError: showApiError,
    // Reads are paused until the last send settles; marking the board stale makes it refresh then.
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: [KotQueryKey.Queue] });
    },
  });
}
