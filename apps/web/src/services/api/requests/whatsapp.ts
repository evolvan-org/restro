import {
  type ChooseWhatsAppNumberRequest,
  chooseWhatsAppNumberRequestSchema,
  type ConnectWhatsAppRequest,
  connectWhatsAppRequestSchema,
  type ConnectWhatsAppResponse,
  connectWhatsAppResponseSchema,
  type DisconnectWhatsAppResponse,
  disconnectWhatsAppResponseSchema,
  type OwnerWhatsApp,
  ownerWhatsAppSchema,
  type ResubmitTemplateResponse,
  resubmitTemplateResponseSchema,
  type SendOwnerWhatsAppCodeRequest,
  sendOwnerWhatsAppCodeRequestSchema,
  type SendTestWhatsAppRequest,
  sendTestWhatsAppRequestSchema,
  type SendTestWhatsAppResponse,
  sendTestWhatsAppResponseSchema,
  type UpdateOwnerWhatsAppRequest,
  updateOwnerWhatsAppRequestSchema,
  type UpdateWhatsAppSettingsRequest,
  updateWhatsAppSettingsSchema,
  type VerifyOwnerWhatsAppCodeRequest,
  verifyOwnerWhatsAppCodeRequestSchema,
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

export function useWhatsAppMessages(
  billId: string,
  enabled: boolean,
): UseQueryResult<WhatsAppMessage[]> {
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
      const { data } = await api.patch(
        '/restaurant/whatsapp',
        updateWhatsAppSettingsSchema.parse(input),
      );
      return whatsAppSettingsSchema.parse(data);
    },
    onSuccess: (data) => {
      qc.setQueryData([WA_SETTINGS_QUERY_KEY], data);
    },
    onError: showError,
  });
}

export function useConnectWhatsApp(): UseMutationResult<
  ConnectWhatsAppResponse,
  unknown,
  ConnectWhatsAppRequest
> {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: ConnectWhatsAppRequest) => {
      // The setup dialog shows the error next to the Connect button.
      const { data } = await api.post(
        '/restaurant/whatsapp/connect',
        connectWhatsAppRequestSchema.parse(input),
        { errorDisplay: 'inline' },
      );
      return connectWhatsAppResponseSchema.parse(data);
    },
    onSuccess: (data) => {
      if (data.status === 'connected') qc.setQueryData([WA_SETTINGS_QUERY_KEY], data.settings);
    },
  });
}

/** Finishes a connect that asked the owner to pick one of several shared numbers. */
export function useChooseWhatsAppNumber(): UseMutationResult<
  WhatsAppSettings,
  unknown,
  ChooseWhatsAppNumberRequest
> {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: ChooseWhatsAppNumberRequest) => {
      const { data } = await api.post(
        '/restaurant/whatsapp/connect/number',
        chooseWhatsAppNumberRequestSchema.parse(input),
        { errorDisplay: 'inline' },
      );
      return whatsAppSettingsSchema.parse(data);
    },
    onSuccess: (data) => {
      qc.setQueryData([WA_SETTINGS_QUERY_KEY], data);
    },
  });
}

export function useDisconnectWhatsApp(): UseMutationResult<
  DisconnectWhatsAppResponse,
  unknown,
  void
> {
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

// ---------------------------------------------------------------------------
// Owner WhatsApp number
// ---------------------------------------------------------------------------

export const OWNER_WA_QUERY_KEY = 'owner-whatsapp';

export function useOwnerWhatsApp(): UseQueryResult<OwnerWhatsApp> {
  return useQuery({
    queryKey: [OWNER_WA_QUERY_KEY],
    queryFn: async () => {
      const { data } = await api.get('/users/profile/whatsapp');
      return ownerWhatsAppSchema.parse(data);
    },
    // Watch the code's delivery so an undeliverable number shows up without a reload.
    refetchInterval: (query) => {
      const pending = query.state.data?.pending;
      return pending && !pending.expired && ['QUEUED', 'SENT'].includes(pending.delivery)
        ? 4000
        : false;
    },
  });
}

function useOwnerWhatsAppMutation<TInput>(
  request: (input: TInput) => Promise<unknown>,
): UseMutationResult<OwnerWhatsApp, unknown, TInput> {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: TInput) => ownerWhatsAppSchema.parse(await request(input)),
    onSuccess: (data) => qc.setQueryData([OWNER_WA_QUERY_KEY], data),
    // A wrong code spends an attempt; refresh so tries left and expiry stay true.
    onError: () => void qc.invalidateQueries({ queryKey: [OWNER_WA_QUERY_KEY] }),
  });
}

export function useSendOwnerWhatsAppCode(): UseMutationResult<
  OwnerWhatsApp,
  unknown,
  SendOwnerWhatsAppCodeRequest
> {
  return useOwnerWhatsAppMutation(async (input: SendOwnerWhatsAppCodeRequest) => {
    const { data } = await api.post(
      '/users/profile/whatsapp/code',
      sendOwnerWhatsAppCodeRequestSchema.parse(input),
      { errorDisplay: 'inline' },
    );
    return data;
  });
}

export function useVerifyOwnerWhatsAppCode(): UseMutationResult<
  OwnerWhatsApp,
  unknown,
  VerifyOwnerWhatsAppCodeRequest
> {
  return useOwnerWhatsAppMutation(async (input: VerifyOwnerWhatsAppCodeRequest) => {
    const { data } = await api.post(
      '/users/profile/whatsapp/verify',
      verifyOwnerWhatsAppCodeRequestSchema.parse(input),
      { errorDisplay: 'inline' },
    );
    return data;
  });
}

export function useUpdateOwnerWhatsApp(): UseMutationResult<
  OwnerWhatsApp,
  unknown,
  UpdateOwnerWhatsAppRequest
> {
  return useOwnerWhatsAppMutation(async (input: UpdateOwnerWhatsAppRequest) => {
    const { data } = await api.patch(
      '/users/profile/whatsapp',
      updateOwnerWhatsAppRequestSchema.parse(input),
      { errorDisplay: 'inline' },
    );
    return data;
  });
}

export function useRemoveOwnerWhatsApp(): UseMutationResult<OwnerWhatsApp, unknown, void> {
  return useOwnerWhatsAppMutation(async () => {
    const { data } = await api.delete('/users/profile/whatsapp', { errorDisplay: 'inline' });
    return data;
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
