import { type AdminRefundListResponse, adminRefundListResponseSchema } from '@rms/api-contract';
import {
  useMutation,
  type UseMutationResult,
  useQuery,
  useQueryClient,
  type UseQueryResult,
} from '@tanstack/react-query';

import { api } from '@/lib/api';

import { AdminQueryKey } from './query-keys';

/** Plan payments still due a refund, oldest first. */
export function useAdminRefunds(): UseQueryResult<AdminRefundListResponse> {
  return useQuery({
    queryKey: [AdminQueryKey.Refunds],
    queryFn: async (): Promise<AdminRefundListResponse> => {
      const { data } = await api.get<unknown>('/admin/refunds');
      return adminRefundListResponseSchema.parse(data);
    },
  });
}

/** Records a refund that was sent from the Razorpay dashboard. */
export function useMarkRefunded(): UseMutationResult<AdminRefundListResponse, Error, string> {
  const queryClient = useQueryClient();

  return useMutation<AdminRefundListResponse, Error, string>({
    mutationFn: async (id) => {
      const { data } = await api.post<unknown>(`/admin/refunds/${id}/refunded`);
      return adminRefundListResponseSchema.parse(data);
    },
    onSuccess: (refunds) => {
      queryClient.setQueryData([AdminQueryKey.Refunds], refunds);
      // The restaurant's audit trail gains a row.
      return queryClient.invalidateQueries({ queryKey: [AdminQueryKey.Restaurant] });
    },
    // Another admin may have marked it first.
    onError: () => queryClient.invalidateQueries({ queryKey: [AdminQueryKey.Refunds] }),
  });
}
