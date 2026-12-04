import {
  type AddLossCaseNoteRequest,
  addLossCaseNoteRequestSchema,
  type AnalyseLossAnalysisResponse,
  analyseLossAnalysisResponseSchema,
  type AssignLossCaseRequest,
  assignLossCaseRequestSchema,
  type CreateServicePeriodRequest,
  createServicePeriodRequestSchema,
  type ExportLossCaseRequest,
  exportLossCaseRequestSchema,
  type LossAnalysisDetail,
  lossAnalysisDetailSchema,
  type LossAnalysisListResponse,
  lossAnalysisListResponseSchema,
  type LossCaseActionRequest,
  lossCaseActionRequestSchema,
  type LossCaseDetail,
  lossCaseDetailSchema,
  type LossCaseListQuery,
  type LossCaseListResponse,
  lossCaseListResponseSchema,
  type LossEvidence,
  lossEvidenceSchema,
  type LossEvidenceType,
  type LossFlag,
  type LossFlagListQuery,
  type LossFlagListResponse,
  lossFlagListResponseSchema,
  lossFlagSchema,
  type LossIngredientDetail,
  lossIngredientDetailSchema,
  type LossSettings,
  lossSettingsSchema,
  type ServicePeriod,
  servicePeriodListResponseSchema,
  servicePeriodSchema,
  type UpdateLossCaseStatusRequest,
  updateLossCaseStatusRequestSchema,
  type UpdateLossFlagStatusRequest,
  updateLossFlagStatusRequestSchema,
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

// ---- Analyses & Ingredient -----------------------------------------------------

export function useLossAnalyses(
  page = 1,
  enabled = true,
): UseQueryResult<LossAnalysisListResponse> {
  return useQuery({
    queryKey: [LOSS_QUERY_KEY, 'analyses', page],
    queryFn: async ({ signal }) =>
      lossAnalysisListResponseSchema.parse(
        (await api.get('/loss/analyses', { params: { page, pageSize: 20 }, signal })).data,
      ),
    enabled,
  });
}

export function useLossAnalysis(
  id: string | undefined,
  enabled = true,
): UseQueryResult<LossAnalysisDetail> {
  return useQuery({
    queryKey: [LOSS_QUERY_KEY, 'analysis', id],
    queryFn: async ({ signal }) =>
      lossAnalysisDetailSchema.parse((await api.get(`/loss/analyses/${id}`, { signal })).data),
    enabled: enabled && Boolean(id),
    refetchInterval: (query) =>
      query.state.data?.status === 'ANALYSING' || query.state.data?.summaryStatus === 'PENDING'
        ? 2500
        : false,
    refetchIntervalInBackground: false,
  });
}

export function useLossIngredient(
  analysisId: string | undefined,
  stockItemId: string,
  enabled = true,
): UseQueryResult<LossIngredientDetail> {
  return useQuery({
    queryKey: [LOSS_QUERY_KEY, 'ingredient', analysisId, stockItemId],
    queryFn: async ({ signal }) =>
      lossIngredientDetailSchema.parse(
        (await api.get(`/loss/analyses/${analysisId}/ingredients/${stockItemId}`, { signal })).data,
      ),
    enabled: enabled && Boolean(analysisId) && Boolean(stockItemId),
  });
}

// ---- Live Flags ----------------------------------------------------------------

export function useLossFlags(
  query: LossFlagListQuery,
  enabled = true,
): UseQueryResult<LossFlagListResponse> {
  return useQuery({
    queryKey: [LOSS_QUERY_KEY, 'flags', query],
    queryFn: async ({ signal }) =>
      lossFlagListResponseSchema.parse(
        (await api.get('/loss/flags', { params: query, signal })).data,
      ),
    enabled,
  });
}

export function useUpdateLossFlagStatus(): UseMutationResult<
  LossFlag,
  Error,
  { id: string; input: UpdateLossFlagStatusRequest }
> {
  const queryClient = useQueryClient();
  const showApiError = useShowApiError('Could not update the flag.');
  return useMutation<LossFlag, Error, { id: string; input: UpdateLossFlagStatusRequest }>({
    mutationFn: async ({ id, input }) =>
      lossFlagSchema.parse(
        (await api.patch(`/loss/flags/${id}`, updateLossFlagStatusRequestSchema.parse(input))).data,
      ),
    onError: showApiError,
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: [LOSS_QUERY_KEY, 'flags'] });
    },
  });
}

// ---- Cases & Evidence ----------------------------------------------------------

export function useLossCases(
  query: LossCaseListQuery,
  enabled = true,
): UseQueryResult<LossCaseListResponse> {
  return useQuery({
    queryKey: [LOSS_QUERY_KEY, 'cases', query],
    queryFn: async ({ signal }) =>
      lossCaseListResponseSchema.parse(
        (await api.get('/loss/cases', { params: query, signal })).data,
      ),
    enabled,
  });
}

export function useLossCase(
  id: string | undefined,
  enabled = true,
): UseQueryResult<LossCaseDetail> {
  return useQuery({
    queryKey: [LOSS_QUERY_KEY, 'case', id],
    queryFn: async ({ signal }) =>
      lossCaseDetailSchema.parse((await api.get(`/loss/cases/${id}`, { signal })).data),
    enabled: enabled && Boolean(id),
    refetchInterval: (query) => (query.state.data?.narrativeStatus === 'PENDING' ? 2500 : false),
    refetchIntervalInBackground: false,
  });
}

export function useLossEvidence(
  type: LossEvidenceType | undefined,
  id: string | undefined,
  enabled = true,
): UseQueryResult<LossEvidence> {
  return useQuery({
    queryKey: [LOSS_QUERY_KEY, 'evidence', type, id],
    queryFn: async ({ signal }) =>
      lossEvidenceSchema.parse((await api.get(`/loss/evidence/${type}/${id}`, { signal })).data),
    enabled: enabled && Boolean(type) && Boolean(id),
  });
}

function useCaseMutation<TVariables extends { id: string }>(
  request: (variables: TVariables) => Promise<unknown>,
  fallbackError: string,
  successMessage?: string,
): UseMutationResult<LossCaseDetail, Error, TVariables> {
  const queryClient = useQueryClient();
  const showApiError = useShowApiError(fallbackError);
  return useMutation<LossCaseDetail, Error, TVariables>({
    mutationFn: async (variables) => lossCaseDetailSchema.parse(await request(variables)),
    onError: showApiError,
    onSuccess: async (detail) => {
      if (successMessage) toast.success(successMessage);
      queryClient.setQueryData([LOSS_QUERY_KEY, 'case', detail.id], detail);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: [LOSS_QUERY_KEY, 'cases'] }),
        queryClient.invalidateQueries({
          queryKey: [LOSS_QUERY_KEY, 'analysis', detail.analysisId],
        }),
      ]);
    },
  });
}

export function useUpdateLossCaseStatus(): UseMutationResult<
  LossCaseDetail,
  Error,
  { id: string; input: UpdateLossCaseStatusRequest }
> {
  return useCaseMutation(
    async ({ id, input }) =>
      (await api.patch(`/loss/cases/${id}/status`, updateLossCaseStatusRequestSchema.parse(input)))
        .data,
    'Could not update the case status.',
    'Case status updated',
  );
}

export function useAssignLossCase(): UseMutationResult<
  LossCaseDetail,
  Error,
  { id: string; input: AssignLossCaseRequest }
> {
  return useCaseMutation(
    async ({ id, input }) =>
      (await api.patch(`/loss/cases/${id}/assignee`, assignLossCaseRequestSchema.parse(input)))
        .data,
    'Could not update the assignee.',
  );
}

export function useAddLossCaseNote(): UseMutationResult<
  LossCaseDetail,
  Error,
  { id: string; input: AddLossCaseNoteRequest }
> {
  return useCaseMutation(
    async ({ id, input }) =>
      (await api.post(`/loss/cases/${id}/notes`, addLossCaseNoteRequestSchema.parse(input))).data,
    'Could not add the note.',
    'Note added',
  );
}

export function useLossCaseAction(): UseMutationResult<
  LossCaseDetail,
  Error,
  { id: string; input: LossCaseActionRequest }
> {
  return useCaseMutation(
    async ({ id, input }) =>
      (await api.post(`/loss/cases/${id}/actions`, lossCaseActionRequestSchema.parse(input))).data,
    'Could not record the action.',
  );
}

export function useAnalyseLossAnalysis(): UseMutationResult<
  AnalyseLossAnalysisResponse,
  Error,
  { id: string }
> {
  const queryClient = useQueryClient();
  const showApiError = useShowApiError('Could not analyse this count.');
  return useMutation<AnalyseLossAnalysisResponse, Error, { id: string }>({
    mutationFn: async ({ id }) =>
      analyseLossAnalysisResponseSchema.parse(
        (await api.post(`/loss/analyses/${id}/analyze`)).data,
      ),
    onError: showApiError,
    onSuccess: async ({ queued, analysis }) => {
      toast.success(
        queued
          ? `Analysed: ${queued} critical ingredient${queued === 1 ? '' : 's'} sent for case files`
          : 'Analysed: no critical ingredients',
      );
      queryClient.setQueryData([LOSS_QUERY_KEY, 'analysis', analysis.id], analysis);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: [LOSS_QUERY_KEY, 'analyses'] }),
        queryClient.invalidateQueries({ queryKey: [LOSS_QUERY_KEY, 'cases'] }),
      ]);
    },
  });
}

export function useRetryLossNarrative(): UseMutationResult<LossCaseDetail, Error, { id: string }> {
  return useCaseMutation(
    async ({ id }) => (await api.post(`/loss/cases/${id}/retry-narrative`)).data,
    'Could not retry the AI summary.',
    'Retrying AI summary…',
  );
}

export function useRetryLossAnalysisSummary(): UseMutationResult<
  LossAnalysisDetail,
  Error,
  { id: string }
> {
  const queryClient = useQueryClient();
  const showApiError = useShowApiError('Could not retry the combined AI summary.');
  return useMutation<LossAnalysisDetail, Error, { id: string }>({
    mutationFn: async ({ id }) =>
      lossAnalysisDetailSchema.parse((await api.post(`/loss/analyses/${id}/retry-summary`)).data),
    onError: showApiError,
    onSuccess: (analysis) => {
      toast.success('Retrying combined AI summary…');
      queryClient.setQueryData([LOSS_QUERY_KEY, 'analysis', analysis.id], analysis);
    },
  });
}

export function useRecordLossCaseExport(): UseMutationResult<
  LossCaseDetail,
  Error,
  { id: string; input: ExportLossCaseRequest }
> {
  return useCaseMutation(
    async ({ id, input }) =>
      (await api.post(`/loss/cases/${id}/export`, exportLossCaseRequestSchema.parse(input))).data,
    'Could not record the PDF export.',
  );
}
