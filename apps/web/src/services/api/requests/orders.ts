import {
  type AddOrderItemRequest,
  addOrderItemRequestSchema,
  API_ERROR_CODES,
  type ArrangeServingGroupsRequest,
  arrangeServingGroupsRequestSchema,
  type CaptainOrderListResponse,
  captainOrderListResponseSchema,
  type CaptainOrderView,
  type CompleteOrderResponse,
  completeOrderResponseSchema,
  type CreateOrderRequest,
  createOrderRequestSchema,
  fireOrderRequestSchema,
  type FireOrderResponse,
  fireOrderResponseSchema,
  type Order,
  orderAlreadyOpenErrorSchema,
  type OrderItem,
  type OrderItemMutationResponse,
  orderItemMutationResponseSchema,
  orderItemSchema,
  type OrderListQuery,
  type OrderListResponse,
  orderListResponseSchema,
  orderSchema,
  type RestaurantTable,
  restaurantTableSchema,
  startNextGroupRequestSchema,
  type UpdateOrderItemInstructionsRequest,
  updateOrderItemInstructionsRequestSchema,
  type UpdateOrderItemQuantityRequest,
  updateOrderItemQuantityRequestSchema,
} from '@rms/api-contract';
import {
  keepPreviousData,
  useMutation,
  type UseMutationResult,
  useQuery,
  useQueryClient,
  type UseQueryResult,
} from '@tanstack/react-query';
import axios from 'axios';

import useShowApiError from '@/hooks/api/useShowApiError';
import { api } from '@/lib/api';
import { getApiErrorCode } from '@/lib/api-error';
import { BOARD_REFRESH_MS } from '@/lib/board-refresh';

import { OrderQueryKey } from '../types/OrderQueryKey';
import { TableQueryKey } from '../types/TableQueryKey';

export function useOrderingTable(
  tableId: string,
  enabled: boolean,
): UseQueryResult<RestaurantTable> {
  const query = useQuery({
    queryKey: [TableQueryKey.Tables, 'ordering', tableId],
    queryFn: async ({ signal }): Promise<RestaurantTable> => {
      const response = await api.get(`/table/${tableId}`, { signal, errorDisplay: 'inline' });
      return restaurantTableSchema.parse(response.data);
    },
    enabled,
    retry: false,
  });
  return query;
}

export function useCurrentOrder(tableId: string, enabled: boolean): UseQueryResult<Order | null> {
  const query = useQuery({
    queryKey: [OrderQueryKey.Current, tableId],
    queryFn: async ({ signal }): Promise<Order | null> => {
      try {
        const response = await api.get('/orders/current', {
          params: { tableId },
          signal,
          errorDisplay: 'inline',
        });
        return orderSchema.parse(response.data);
      } catch (error) {
        // No active order is an expected state on a table's first visit.
        if (axios.isAxiosError(error) && error.response?.status === 404) return null;
        throw error;
      }
    },
    enabled,
    retry: false,
    staleTime: 0,
    // While a group waits, the captain is watching for the last dish to be served (REST-182).
    refetchInterval: ({ state }) => (state.data?.nextServingGroup ? BOARD_REFRESH_MS : false),
  });

  return query;
}

export function useOpenOrder(): UseMutationResult<Order, Error, CreateOrderRequest> {
  const queryClient = useQueryClient();
  const showApiError = useShowApiError('Unable to open the order.');
  return useMutation<Order, Error, CreateOrderRequest>({
    mutationFn: async (input: CreateOrderRequest): Promise<Order> => {
      try {
        const response = await api.post('/orders', createOrderRequestSchema.parse(input));
        return orderSchema.parse(response.data);
      } catch (error) {
        if (axios.isAxiosError(error) && error.response?.status === 409) {
          const conflict = orderAlreadyOpenErrorSchema.safeParse(error.response.data);
          if (conflict.success) return conflict.data.existingOrder;
        }
        throw error;
      }
    },
    onSuccess: async (order) => {
      const queryKey = [OrderQueryKey.Current, order.tableId];
      await queryClient.cancelQueries({ queryKey });
      queryClient.setQueryData(queryKey, order);
      await queryClient.invalidateQueries({ queryKey: [TableQueryKey.Tables] });
    },
    onError: (error) => {
      // The Start order form asks staff whether this is the party already ordering by QR.
      if (getApiErrorCode(error) === API_ERROR_CODES.TABLE_HAS_OPEN_QR_VISIT) return;
      showApiError(error);
    },
  });
}

export function useCompleteOrder(): UseMutationResult<CompleteOrderResponse, Error, string> {
  const queryClient = useQueryClient();
  const showApiError = useShowApiError('Unable to complete the order.');
  return useMutation<CompleteOrderResponse, Error, string>({
    mutationFn: async (orderId: string) => {
      const response = await api.patch(`/orders/${orderId}/complete`);
      return completeOrderResponseSchema.parse(response.data);
    },
    onSuccess: async (order) => {
      queryClient.setQueryData([OrderQueryKey.Current, order.tableId], null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: [TableQueryKey.Tables] }),
        queryClient.invalidateQueries({ queryKey: [OrderQueryKey.Current, order.tableId] }),
      ]);
    },
    onError: showApiError,
  });
}

export function useFireOrder(): UseMutationResult<FireOrderResponse, Error, string> {
  const queryClient = useQueryClient();
  const showApiError = useShowApiError('Unable to send the order.');
  return useMutation<FireOrderResponse, Error, string>({
    mutationFn: async (orderId: string) => {
      const response = await api.post(`/orders/${orderId}/kots`, fireOrderRequestSchema.parse({}));
      return fireOrderResponseSchema.parse(response.data);
    },
    onSuccess: async ({ order }) => {
      const queryKey = [OrderQueryKey.Current, order.tableId];
      await queryClient.cancelQueries({ queryKey });
      queryClient.setQueryData(queryKey, order);
      await queryClient.invalidateQueries({ queryKey: [TableQueryKey.Tables] });
    },
    onError: async (error) => {
      showApiError(error);
      await queryClient.invalidateQueries({ queryKey: [OrderQueryKey.Current] });
    },
  });
}

function useServingGroupMutation<T extends { orderId: string }>(
  request: (input: T) => Promise<{ data: unknown }>,
  errorMessage: string,
): UseMutationResult<Order, Error, T> {
  const queryClient = useQueryClient();
  const showApiError = useShowApiError(errorMessage);
  return useMutation<Order, Error, T>({
    mutationFn: async (input) => orderSchema.parse((await request(input)).data),
    onSuccess: async (order) => {
      const queryKey = [OrderQueryKey.Current, order.tableId];
      await queryClient.cancelQueries({ queryKey });
      queryClient.setQueryData(queryKey, order);
    },
    onError: async (error) => {
      showApiError(error);
      // The kitchen may have started the dish, or someone else the group.
      await queryClient.invalidateQueries({ queryKey: [OrderQueryKey.Current] });
    },
  });
}

/** Moves dishes between Serve 1st, 2nd and 3rd until they are started (REST-182). */
export function useArrangeServingGroups(): UseMutationResult<
  Order,
  Error,
  ArrangeServingGroupsRequest & { orderId: string }
> {
  return useServingGroupMutation(
    ({ orderId, items }) =>
      api.put(
        `/orders/${orderId}/serving-groups`,
        arrangeServingGroupsRequestSchema.parse({ items }),
      ),
    'Unable to move the dish.',
  );
}

/** Starts the group on the button; a second tap or another captain's is refused (REST-182). */
export function useStartNextGroup(): UseMutationResult<
  Order,
  Error,
  { orderId: string; expectedGroup: number }
> {
  return useServingGroupMutation(
    ({ orderId, expectedGroup }) =>
      api.post(
        `/orders/${orderId}/serving-groups/next`,
        startNextGroupRequestSchema.parse({ expectedGroup }),
      ),
    'Unable to start the next dishes.',
  );
}

export function useAddOrderItem(): UseMutationResult<
  OrderItemMutationResponse,
  Error,
  AddOrderItemRequest & { orderId: string }
> {
  const queryClient = useQueryClient();
  const showApiError = useShowApiError('Unable to add the order item.');
  return useMutation<OrderItemMutationResponse, Error, AddOrderItemRequest & { orderId: string }>({
    mutationFn: async ({
      orderId,
      ...input
    }: AddOrderItemRequest & { orderId: string }): Promise<OrderItemMutationResponse> => {
      const response = await api.post(
        `/orders/${orderId}/items`,
        addOrderItemRequestSchema.parse(input),
      );
      return orderItemMutationResponseSchema.parse(response.data);
    },
    onSuccess: async ({ order }) => {
      const queryKey = [OrderQueryKey.Current, order.tableId];
      await queryClient.cancelQueries({ queryKey });
      queryClient.setQueryData(queryKey, order);
    },
    onError: async (error) => {
      showApiError(error);
      await queryClient.invalidateQueries({ queryKey: [OrderQueryKey.Current] });
    },
  });
}

export function useRemoveOrderItem(): UseMutationResult<
  OrderItemMutationResponse,
  Error,
  { orderId: string; itemId: string }
> {
  const queryClient = useQueryClient();
  const showApiError = useShowApiError('Unable to remove the order item.');
  return useMutation<OrderItemMutationResponse, Error, { orderId: string; itemId: string }>({
    mutationFn: async ({
      orderId,
      itemId,
    }: {
      orderId: string;
      itemId: string;
    }): Promise<OrderItemMutationResponse> => {
      const response = await api.delete(`/orders/${orderId}/items/${itemId}`);
      return orderItemMutationResponseSchema.parse(response.data);
    },
    onSuccess: async ({ order }) => {
      const queryKey = [OrderQueryKey.Current, order.tableId];
      await queryClient.cancelQueries({ queryKey });
      queryClient.setQueryData(queryKey, order);
    },
    onError: async (error) => {
      showApiError(error);
      // Refresh stale order state, including lines sent to the kitchen by another captain.
      await queryClient.invalidateQueries({ queryKey: [OrderQueryKey.Current] });
    },
  });
}

type ItemEdit<T> = { orderId: string; itemId: string; input: T };

function useOrderItemEdit<T>(
  field: 'quantity' | 'instructions',
  parse: (input: T) => T,
): UseMutationResult<OrderItem, Error, ItemEdit<T>> {
  const queryClient = useQueryClient();
  const showApiError = useShowApiError(`Unable to update item ${field}.`);
  return useMutation<OrderItem, Error, ItemEdit<T>>({
    mutationFn: async ({ orderId, itemId, input }) => {
      const response = await api.patch(`/orders/${orderId}/items/${itemId}/${field}`, parse(input));
      return orderItemSchema.parse(response.data);
    },
    // Refetch server-derived order totals and preserve all other line updates.
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: [OrderQueryKey.Current] });
    },
    onError: async (error) => {
      showApiError(error);
      await queryClient.invalidateQueries({ queryKey: [OrderQueryKey.Current] });
    },
  });
}

export function useUpdateOrderItemQuantity(): UseMutationResult<
  OrderItem,
  Error,
  ItemEdit<UpdateOrderItemQuantityRequest>
> {
  return useOrderItemEdit('quantity', (input: UpdateOrderItemQuantityRequest) =>
    updateOrderItemQuantityRequestSchema.parse(input),
  );
}

export function useUpdateOrderItemInstructions(): UseMutationResult<
  OrderItem,
  Error,
  ItemEdit<UpdateOrderItemInstructionsRequest>
> {
  return useOrderItemEdit('instructions', (input: UpdateOrderItemInstructionsRequest) =>
    updateOrderItemInstructionsRequestSchema.parse(input),
  );
}

/** Orders on the caller's own tables (scoped by the API); polls with the floor board. */
export function useCaptainOrders(
  view: CaptainOrderView,
  enabled: boolean,
): UseQueryResult<CaptainOrderListResponse> {
  return useQuery({
    queryKey: [OrderQueryKey.Captain, view],
    queryFn: async ({ signal }): Promise<CaptainOrderListResponse> => {
      const response = await api.get('/orders/mine', {
        params: { view },
        signal,
        errorDisplay: 'inline',
      });
      return captainOrderListResponseSchema.parse(response.data);
    },
    enabled,
    staleTime: 0,
    refetchInterval: BOARD_REFRESH_MS,
  });
}

/** Orders page list; the API scopes captains to their own tables. */
export function useOrderList(
  query: Partial<OrderListQuery>,
  enabled: boolean,
): UseQueryResult<OrderListResponse> {
  return useQuery({
    queryKey: [OrderQueryKey.List, query],
    queryFn: async ({ signal }) => {
      const response = await api.get('/orders', { params: query, signal, errorDisplay: 'inline' });
      return orderListResponseSchema.parse(response.data);
    },
    enabled,
    retry: false,
    staleTime: 0,
    placeholderData: keepPreviousData,
  });
}
