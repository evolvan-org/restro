import {
  type AssistantBoard,
  type AssistantThread,
  assistantThreadListSchema,
  assistantThreadSchema,
  type AssistantThreadSummary,
  type AssistantUsage,
  assistantUsageSchema,
} from '@rms/api-contract';
import {
  useMutation,
  type UseMutationResult,
  useQuery,
  type UseQueryResult,
} from '@tanstack/react-query';

import { api } from '@/lib/api';

export const ASSISTANT_USAGE_KEY = ['assistant', 'usage'] as const;
export const ASSISTANT_THREADS_KEY = ['assistant', 'threads'] as const;

/** Today's question count; `enabled: false` hides Chotu (no AI provider configured). */
export function useAssistantUsage(enabled: boolean): UseQueryResult<AssistantUsage> {
  return useQuery({
    queryKey: ASSISTANT_USAGE_KEY,
    enabled,
    staleTime: 30_000,
    queryFn: async ({ signal }) => {
      const response = await api.get('/assistant/usage', { signal, errorDisplay: 'inline' });
      return assistantUsageSchema.parse(response.data);
    },
  });
}

export function useAssistantThreads(enabled: boolean): UseQueryResult<AssistantThreadSummary[]> {
  return useQuery({
    queryKey: ASSISTANT_THREADS_KEY,
    enabled,
    queryFn: async ({ signal }) => {
      const response = await api.get('/assistant/threads', { signal, errorDisplay: 'inline' });
      return assistantThreadListSchema.parse(response.data).threads;
    },
  });
}

export function useAssistantThread(id: string | null): UseQueryResult<AssistantThread> {
  return useQuery({
    queryKey: ['assistant', 'thread', id],
    enabled: id !== null,
    staleTime: Infinity,
    retry: false,
    queryFn: async ({ signal }) => {
      const response = await api.get(`/assistant/threads/${id}`, {
        signal,
        errorDisplay: 'inline',
      });
      return assistantThreadSchema.parse(response.data);
    },
  });
}

export function useSaveAssistantBoard(): UseMutationResult<
  void,
  Error,
  { threadId: string; board: AssistantBoard }
> {
  return useMutation({
    mutationFn: async ({ threadId, board }) => {
      await api.put(`/assistant/threads/${threadId}/board`, board, { errorDisplay: 'inline' });
    },
  });
}
