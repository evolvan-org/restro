import {
  type CreateVoidReasonRequest,
  createVoidReasonRequestSchema,
  type ItemVoid,
  itemVoidSchema,
  type KotDestination,
  type MyVoidRestrictionResponse,
  myVoidRestrictionResponseSchema,
  pendingVoidsResponseSchema,
  type ResolveVoidRequest,
  resolveVoidRequestSchema,
  type ServeTarget,
  serveTargetsResponseSchema,
  type SettleKitchenWasteRequest,
  settleKitchenWasteRequestSchema,
  type UpdateVoidReasonRequest,
  updateVoidReasonRequestSchema,
  type VoidOrderItemRequest,
  voidOrderItemRequestSchema,
  type VoidOrderRequest,
  voidOrderRequestSchema,
  type VoidOrderResponse,
  voidOrderResponseSchema,
  type VoidReason,
  voidReasonListResponseSchema,
  voidReasonSchema,
  type VoidReasonScope,
  type WasteOrderItemRequest,
  wasteOrderItemRequestSchema,
  type WasteVoidRequest,
  wasteVoidRequestSchema,
} from '@rms/api-contract';
import {
  type QueryClient,
  useMutation,
  type UseMutationResult,
  useQuery,
  useQueryClient,
  type UseQueryResult,
} from '@tanstack/react-query';
import { toast } from 'sonner';

import useShowApiError from '@/hooks/api/useShowApiError';
import { api } from '@/lib/api';

import { KotQueryKey } from '../types/KotQueryKey';
import { OrderQueryKey } from '../types/OrderQueryKey';
import { TableQueryKey } from '../types/TableQueryKey';
import { BILL_QUERY_KEY } from './bills';
import { WASTE_QUERY_KEY } from './waste';

export const VOID_QUERY_KEY = 'voids';

/** Active reasons for one void dialog. */
export function useVoidReasons(
  scope: VoidReasonScope,
  enabled = true,
): UseQueryResult<VoidReason[]> {
  return useQuery({
    queryKey: [VOID_QUERY_KEY, 'reasons', scope],
    queryFn: async ({ signal }) =>
      voidReasonListResponseSchema.parse(
        (await api.get('/orders/void-reasons', { params: { scope }, signal })).data,
      ),
    enabled,
    staleTime: 60_000,
  });
}

/** The signed-in user's void restriction from a Loss Detective case (null when none). */
export function useMyVoidRestriction(enabled = true): UseQueryResult<MyVoidRestrictionResponse> {
  return useQuery({
    queryKey: [VOID_QUERY_KEY, 'my-restriction'],
    queryFn: async ({ signal }) =>
      myVoidRestrictionResponseSchema.parse(
        (await api.get('/orders/voids/my-restriction', { signal })).data,
      ),
    enabled,
    staleTime: 60_000,
  });
}

/** Everything a void changes on other screens: the order, floor, station queues and the bill. */
async function refreshAfterVoid(queryClient: QueryClient, response: VoidOrderResponse) {
  queryClient.setQueryData(
    [OrderQueryKey.Current, response.order.tableId],
    response.order.status === 'CANCELLED' ? null : response.order,
  );
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: [OrderQueryKey.Current] }),
    queryClient.invalidateQueries({ queryKey: [OrderQueryKey.Captain] }),
    queryClient.invalidateQueries({ queryKey: [OrderQueryKey.List] }),
    queryClient.invalidateQueries({ queryKey: [TableQueryKey.Tables] }),
    queryClient.invalidateQueries({ queryKey: [KotQueryKey.Queue] }),
    queryClient.invalidateQueries({ queryKey: [BILL_QUERY_KEY] }),
  ]);
}

export function useVoidOrder(): UseMutationResult<
  VoidOrderResponse,
  Error,
  VoidOrderRequest & { orderId: string }
> {
  const queryClient = useQueryClient();
  const showApiError = useShowApiError('Could not void the order.');
  return useMutation<VoidOrderResponse, Error, VoidOrderRequest & { orderId: string }>({
    mutationFn: async ({ orderId, ...input }: VoidOrderRequest & { orderId: string }) =>
      voidOrderResponseSchema.parse(
        (await api.post(`/orders/${orderId}/void`, voidOrderRequestSchema.parse(input))).data,
      ),
    onError: showApiError,
    onSuccess: async (response) => {
      toast.success(`Order voided · Table ${response.order.table.tableNumber}`);
      await refreshAfterVoid(queryClient, response);
    },
  });
}

export function useVoidOrderItem(): UseMutationResult<
  VoidOrderResponse,
  Error,
  VoidOrderItemRequest & { orderId: string; itemId: string }
> {
  const queryClient = useQueryClient();
  const showApiError = useShowApiError('Could not void the item.');
  return useMutation<
    VoidOrderResponse,
    Error,
    VoidOrderItemRequest & { orderId: string; itemId: string }
  >({
    mutationFn: async ({
      orderId,
      itemId,
      ...input
    }: VoidOrderItemRequest & { orderId: string; itemId: string }) =>
      voidOrderResponseSchema.parse(
        (
          await api.post(
            `/orders/${orderId}/items/${itemId}/void`,
            voidOrderItemRequestSchema.parse(input),
          )
        ).data,
      ),
    onError: async (error) => {
      showApiError(error);
      await queryClient.invalidateQueries({ queryKey: [OrderQueryKey.Current] });
    },
    onSuccess: async (response) => {
      toast.success('Item voided');
      await refreshAfterVoid(queryClient, response);
    },
  });
}

/**
 * Send started units to waste (REST-151): from the order screen (photo required, off the bill) or
 * a kitchen / bar display (photo optional, stays billed until the captain decides).
 */
export function useWasteOrderItem(): UseMutationResult<
  VoidOrderResponse,
  Error,
  WasteOrderItemRequest & { orderId: string; itemId: string; photo: Blob | null }
> {
  const queryClient = useQueryClient();
  const showApiError = useShowApiError('Could not send it to waste.');
  return useMutation<
    VoidOrderResponse,
    Error,
    WasteOrderItemRequest & { orderId: string; itemId: string; photo: Blob | null }
  >({
    mutationFn: async ({ orderId, itemId, photo, ...input }) => {
      const form = new FormData();
      if (photo) form.append('photo', photo, 'waste.jpg');
      form.append('entry', JSON.stringify(wasteOrderItemRequestSchema.parse(input)));
      return voidOrderResponseSchema.parse(
        (await api.post(`/orders/${orderId}/items/${itemId}/waste`, form)).data,
      );
    },
    onError: async (error) => {
      showApiError(error);
      await queryClient.invalidateQueries({ queryKey: [OrderQueryKey.Current] });
    },
    onSuccess: async (response) => {
      toast.success('Sent to waste');
      await refreshAfterVoid(queryClient, response);
      await queryClient.invalidateQueries({ queryKey: [WASTE_QUERY_KEY] });
    },
  });
}

/** The captain's answer to a dish the kitchen wasted: remake it, or take it off the bill. */
export function useSettleKitchenWaste(): UseMutationResult<
  VoidOrderResponse,
  Error,
  SettleKitchenWasteRequest & { orderId: string; voidId: string }
> {
  const queryClient = useQueryClient();
  const showApiError = useShowApiError('Could not update the order.');
  return useMutation<
    VoidOrderResponse,
    Error,
    SettleKitchenWasteRequest & { orderId: string; voidId: string }
  >({
    mutationFn: async ({ orderId, voidId, ...input }) =>
      voidOrderResponseSchema.parse(
        (
          await api.post(
            `/orders/${orderId}/kitchen-waste/${voidId}`,
            settleKitchenWasteRequestSchema.parse(input),
          )
        ).data,
      ),
    onError: async (error) => {
      showApiError(error);
      await queryClient.invalidateQueries({ queryKey: [OrderQueryKey.Current] });
    },
    onSuccess: async (response, input) => {
      toast.success(
        input.decision === 'REMAKE' ? 'Sent to the kitchen again' : 'Taken off the bill',
      );
      await refreshAfterVoid(queryClient, response);
    },
  });
}

// ---- Station phone: resolving voids after cooking ------------------------------

export function useItemVoid(id: string | null): UseQueryResult<ItemVoid> {
  return useQuery({
    queryKey: [VOID_QUERY_KEY, 'void', id],
    queryFn: async ({ signal }) =>
      itemVoidSchema.parse((await api.get(`/orders/voids/${id}`, { signal })).data),
    enabled: Boolean(id),
  });
}

export function usePendingVoids(
  destination: KotDestination | undefined,
  enabled = true,
): UseQueryResult<ItemVoid[]> {
  return useQuery({
    queryKey: [VOID_QUERY_KEY, 'pending', destination ?? 'all'],
    queryFn: async ({ signal }) =>
      pendingVoidsResponseSchema.parse(
        (await api.get('/orders/voids/pending', { params: { destination }, signal })).data,
      ),
    enabled,
    refetchInterval: 15_000,
    refetchIntervalInBackground: false,
  });
}

/** Errors stay inline: a 409 means a teammate resolved it first, which the sheet shows. */
/** Other tables' ticket lines a voided dish can be served to (REST-151). */
export function useServeTargets(
  voidId: string | null,
  enabled: boolean,
): UseQueryResult<ServeTarget[]> {
  return useQuery({
    queryKey: [VOID_QUERY_KEY, 'serve-targets', voidId],
    queryFn: async ({ signal }) =>
      serveTargetsResponseSchema.parse(
        (await api.get(`/orders/voids/${voidId}/serve-targets`, { signal })).data,
      ),
    enabled: enabled && Boolean(voidId),
  });
}

export function useResolveVoid(): UseMutationResult<
  ItemVoid,
  Error,
  ResolveVoidRequest & { id: string }
> {
  const queryClient = useQueryClient();
  return useMutation<ItemVoid, Error, ResolveVoidRequest & { id: string }>({
    mutationFn: async ({ id, ...input }: ResolveVoidRequest & { id: string }) =>
      itemVoidSchema.parse(
        (
          await api.post(`/orders/voids/${id}/resolve`, resolveVoidRequestSchema.parse(input), {
            errorDisplay: 'inline',
          })
        ).data,
      ),
    onSettled: async (_data, _error, { id }) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: [VOID_QUERY_KEY, 'void', id] }),
        queryClient.invalidateQueries({ queryKey: [VOID_QUERY_KEY, 'pending'] }),
        queryClient.invalidateQueries({ queryKey: [VOID_QUERY_KEY, 'serve-targets'] }),
        queryClient.invalidateQueries({ queryKey: ['inventory'] }),
        queryClient.invalidateQueries({ queryKey: [WASTE_QUERY_KEY] }),
        // The covered ticket line shows "Covered by T12" on the displays.
        queryClient.invalidateQueries({ queryKey: [KotQueryKey.Queue] }),
      ]);
    },
  });
}

// ---- Settings ------------------------------------------------------------------

export function useVoidReasonSettings(enabled = true): UseQueryResult<VoidReason[]> {
  return useQuery({
    queryKey: [VOID_QUERY_KEY, 'settings'],
    queryFn: async ({ signal }) =>
      voidReasonListResponseSchema.parse(
        (await api.get('/restaurant/void-reasons', { signal })).data,
      ),
    enabled,
  });
}

export function useCreateVoidReason(): UseMutationResult<
  VoidReason,
  Error,
  CreateVoidReasonRequest
> {
  const queryClient = useQueryClient();
  const showApiError = useShowApiError('Could not add the reason.');
  return useMutation<VoidReason, Error, CreateVoidReasonRequest>({
    mutationFn: async (input: CreateVoidReasonRequest) =>
      voidReasonSchema.parse(
        (await api.post('/restaurant/void-reasons', createVoidReasonRequestSchema.parse(input)))
          .data,
      ),
    onError: showApiError,
    onSuccess: async () => {
      toast.success('Reason added');
      await queryClient.invalidateQueries({ queryKey: [VOID_QUERY_KEY] });
    },
  });
}

export function useUpdateVoidReason(): UseMutationResult<
  VoidReason,
  Error,
  { id: string; input: UpdateVoidReasonRequest }
> {
  const queryClient = useQueryClient();
  const showApiError = useShowApiError('Could not save the reason.');
  return useMutation<VoidReason, Error, { id: string; input: UpdateVoidReasonRequest }>({
    mutationFn: async ({ id, input }: { id: string; input: UpdateVoidReasonRequest }) =>
      voidReasonSchema.parse(
        (
          await api.patch(
            `/restaurant/void-reasons/${id}`,
            updateVoidReasonRequestSchema.parse(input),
          )
        ).data,
      ),
    onError: showApiError,
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: [VOID_QUERY_KEY] });
    },
  });
}

/**
 * Log a dish voided after cooking as waste (REST-151): from the void dialog (photo required) or a
 * kitchen / bar display (the photo may follow). Errors stay inline, like resolving.
 */
export function useWasteVoid(): UseMutationResult<
  ItemVoid,
  Error,
  WasteVoidRequest & { id: string; photo: Blob | null }
> {
  const queryClient = useQueryClient();
  return useMutation<ItemVoid, Error, WasteVoidRequest & { id: string; photo: Blob | null }>({
    mutationFn: async ({ id, photo, ...input }) => {
      const form = new FormData();
      if (photo) form.append('photo', photo, 'waste.jpg');
      form.append('entry', JSON.stringify(wasteVoidRequestSchema.parse(input)));
      return itemVoidSchema.parse(
        (await api.post(`/orders/voids/${id}/waste`, form, { errorDisplay: 'inline' })).data,
      );
    },
    onSettled: async (_data, _error, { id }) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: [VOID_QUERY_KEY, 'void', id] }),
        queryClient.invalidateQueries({ queryKey: [VOID_QUERY_KEY, 'pending'] }),
        queryClient.invalidateQueries({ queryKey: ['inventory'] }),
        queryClient.invalidateQueries({ queryKey: [WASTE_QUERY_KEY] }),
      ]);
    },
  });
}
