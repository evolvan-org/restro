import {
  type ConnectWhatsAppRequest,
  connectWhatsAppRequestSchema,
  type DisconnectWhatsAppResponse,
  disconnectWhatsAppResponseSchema,
  type ResubmitTemplateResponse,
  resubmitTemplateResponseSchema,
  type SendTestWhatsAppRequest,
  sendTestWhatsAppRequestSchema,
  type SendTestWhatsAppResponse,
  sendTestWhatsAppResponseSchema,
  type UpdateWhatsAppSettingsRequest,
  updateWhatsAppSettingsSchema,
  type WhatsAppMessage,
  whatsAppMessageSchema,
  type WhatsAppSettings,
  whatsAppSettingsSchema,
} from '@rms/api-contract';
import {
  useMutation,
  type UseMutationResult,
  useQuery,
  useQueryClient,
  type UseQueryResult,
} from '@tanstack/react-query';
import { z } from 'zod';

import useShowApiError from '@/hooks/api/useShowApiError';
import { api } from '@/lib/api';

export const WA_SETTINGS_QUERY_KEY = 'wa-settings';
export const WA_MESSAGES_QUERY_KEY = 'wa-messages';

// ---------------------------------------------------------------------------
// Queries
// ---------------------------------------------------------------------------

export function useWhatsAppSettings(enabled: boolean): UseQueryResult<WhatsAppSettings> {
  const showError = useShowApiError();
  return useQuery({
    queryKey: [WA_SETTINGS_QUERY_KEY],
    enabled,
    queryFn: async () => {
      const { data } = await api.get('/restaurant/whatsapp');
      return whatsAppSettingsSchema.parse(data);
    },
    meta: { onError: showError },
  });
}

export function useWhatsAppMessages(billId: string, enabled: boolean): UseQueryResult<WhatsAppMessage[]> {
  return useQuery({
    queryKey: [WA_MESSAGES_QUERY_KEY, billId],
    enabled,
    queryFn: async () => {
      const { data } = await api.get(`/bills/${billId}/whatsapp-messages`);
      return z.array(whatsAppMessageSchema).parse(data);
    },
    refetchInterval: (query) => {
      // Poll every 5s while any message is in a non-terminal state.
      const messages = query.state.data;
      if (!messages) return false;
      const terminal = new Set(['READ', 'FAILED', 'NOT_SENT']);
      return messages.some((m) => !terminal.has(m.status)) ? 5000 : false;
    },
  });
}

// ---------------------------------------------------------------------------
// Mutations
// ---------------------------------------------------------------------------

export function useUpdateWhatsAppSettings(): UseMutationResult<
  WhatsAppSettings,
  unknown,
  UpdateWhatsAppSettingsRequest
> {
  const qc = useQueryClient();
  const showError = useShowApiError();
  return useMutation({
    mutationFn: async (input: UpdateWhatsAppSettingsRequest) => {
      const { data } = await api.patch('/restaurant/whatsapp', updateWhatsAppSettingsSchema.parse(input));
      return whatsAppSettingsSchema.parse(data);
    },
    onSuccess: (data) => {
      qc.setQueryData([WA_SETTINGS_QUERY_KEY], data);
    },
    onError: showError,
  });
}

export function useConnectWhatsApp(): UseMutationResult<WhatsAppSettings, unknown, ConnectWhatsAppRequest> {
  const qc = useQueryClient();
  const showError = useShowApiError();
  return useMutation({
    mutationFn: async (input: ConnectWhatsAppRequest) => {
      const { data } = await api.post(
        '/restaurant/whatsapp/connect',
        connectWhatsAppRequestSchema.parse(input),
      );
      return whatsAppSettingsSchema.parse(data);
    },
    onSuccess: (data) => {
      qc.setQueryData([WA_SETTINGS_QUERY_KEY], data);
    },
    onError: showError,
  });
}

export function useDisconnectWhatsApp(): UseMutationResult<DisconnectWhatsAppResponse, unknown, void> {
  const qc = useQueryClient();
  const showError = useShowApiError();
  return useMutation({
    mutationFn: async () => {
      const { data } = await api.delete('/restaurant/whatsapp/connect');
      return disconnectWhatsAppResponseSchema.parse(data);
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: [WA_SETTINGS_QUERY_KEY] });
    },
    onError: showError,
  });
}

export function useSendTestWhatsApp(): UseMutationResult<
  SendTestWhatsAppResponse,
  unknown,
  SendTestWhatsAppRequest
> {
  const showError = useShowApiError();
  return useMutation({
    mutationFn: async (input: SendTestWhatsAppRequest) => {
      const { data } = await api.post(
        '/restaurant/whatsapp/test',
        sendTestWhatsAppRequestSchema.parse(input),
      );
      return sendTestWhatsAppResponseSchema.parse(data);
    },
    onError: showError,
  });
}

export function useResubmitTemplate(): UseMutationResult<ResubmitTemplateResponse, unknown, void> {
  const qc = useQueryClient();
  const showError = useShowApiError();
  return useMutation({
    mutationFn: async () => {
      const { data } = await api.post('/restaurant/whatsapp/template/resubmit');
      return resubmitTemplateResponseSchema.parse(data);
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: [WA_SETTINGS_QUERY_KEY] });
    },
    onError: showError,
  });
}
