import {
  type CreateServicePeriodRequest,
  createServicePeriodRequestSchema,
  type LossSettings,
  lossSettingsSchema,
  type ServicePeriod,
  servicePeriodListResponseSchema,
  servicePeriodSchema,
  type UpdateLossSettingsRequest,
  updateLossSettingsRequestSchema,
  type UpdateServicePeriodRequest,
  updateServicePeriodRequestSchema,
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

export const LOSS_QUERY_KEY = 'loss';

export function useLossSettings(enabled = true): UseQueryResult<LossSettings> {
  return useQuery({
    queryKey: [LOSS_QUERY_KEY, 'settings'],
    queryFn: async ({ signal }) =>
      lossSettingsSchema.parse((await api.get('/restaurant/settings/loss', { signal })).data),
    enabled,
  });
}

export function useUpdateLossSettings(): UseMutationResult<
  LossSettings,
  Error,
  UpdateLossSettingsRequest
> {
  const queryClient = useQueryClient();
  const showApiError = useShowApiError('Could not save the Loss Detective settings.');
  return useMutation<LossSettings, Error, UpdateLossSettingsRequest>({
    mutationFn: async (input) =>
      lossSettingsSchema.parse(
        (await api.put('/restaurant/settings/loss', updateLossSettingsRequestSchema.parse(input)))
          .data,
      ),
    onError: showApiError,
    onSuccess: async (settings) => {
      toast.success('Loss Detective settings saved');
      queryClient.setQueryData([LOSS_QUERY_KEY, 'settings'], settings);
    },
  });
}

export function useServicePeriods(enabled = true): UseQueryResult<ServicePeriod[]> {
  return useQuery({
    queryKey: [LOSS_QUERY_KEY, 'service-periods'],
    queryFn: async ({ signal }) =>
      servicePeriodListResponseSchema.parse(
        (await api.get('/restaurant/service-periods', { signal })).data,
      ),
    enabled,
  });
}

export function useCreateServicePeriod(): UseMutationResult<
  ServicePeriod,
  Error,
  CreateServicePeriodRequest
> {
  const queryClient = useQueryClient();
  const showApiError = useShowApiError('Could not add the service period.');
  return useMutation<ServicePeriod, Error, CreateServicePeriodRequest>({
    mutationFn: async (input) =>
      servicePeriodSchema.parse(
        (
          await api.post(
            '/restaurant/service-periods',
            createServicePeriodRequestSchema.parse(input),
          )
        ).data,
      ),
    onError: showApiError,
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: [LOSS_QUERY_KEY, 'service-periods'] });
    },
  });
}

export function useUpdateServicePeriod(): UseMutationResult<
  ServicePeriod,
  Error,
  { id: string; input: UpdateServicePeriodRequest }
> {
  const queryClient = useQueryClient();
  const showApiError = useShowApiError('Could not save the service period.');
  return useMutation<ServicePeriod, Error, { id: string; input: UpdateServicePeriodRequest }>({
    mutationFn: async ({ id, input }) =>
      servicePeriodSchema.parse(
        (
          await api.patch(
            `/restaurant/service-periods/${id}`,
            updateServicePeriodRequestSchema.parse(input),
          )
        ).data,
      ),
    onError: showApiError,
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: [LOSS_QUERY_KEY, 'service-periods'] });
    },
  });
}

export function useDeleteServicePeriod(): UseMutationResult<void, Error, string> {
  const queryClient = useQueryClient();
  const showApiError = useShowApiError('Could not remove the service period.');
  return useMutation<void, Error, string>({
    mutationFn: async (id) => {
      await api.delete(`/restaurant/service-periods/${id}`);
    },
    onError: showApiError,
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: [LOSS_QUERY_KEY, 'service-periods'] });
    },
  });
}
