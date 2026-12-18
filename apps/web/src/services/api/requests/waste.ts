import {
  type CreateWasteEntryRequest,
  type CreateWasteReasonRequest,
  type ReviewWasteEntryRequest,
  type UpdateWastePolicyRequest,
  type UpdateWasteReasonRequest,
  wasteDaySchema,
  type WasteEntry,
  type WasteEntryListQuery,
  wasteEntryListResponseSchema,
  wasteEntrySchema,
  type WasteEstimateRequest,
  wasteEstimateResponseSchema,
  wasteOptionsResponseSchema,
  type WasteOverviewQuery,
  wasteOverviewResponseSchema,
  wastePolicySchema,
  wasteReasonListResponseSchema,
  wasteReasonSchema,
} from '@rms/api-contract';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';

import useShowApiError from '@/hooks/api/useShowApiError';
import { api } from '@/lib/api';

/** Every waste query lives under this key, so one invalidation refreshes them all. */
export const WASTE_QUERY_KEY = 'waste';

export function useWasteOptions(enabled = true) {
  return useQuery({
    queryKey: [WASTE_QUERY_KEY, 'options'],
    queryFn: async ({ signal }) =>
      wasteOptionsResponseSchema.parse((await api.get('/waste/options', { signal })).data),
    enabled,
    staleTime: 60_000,
  });
}

export function useWasteEstimate(input: WasteEstimateRequest | null) {
  return useQuery({
    queryKey: [WASTE_QUERY_KEY, 'estimate', input],
    queryFn: async ({ signal }) =>
      wasteEstimateResponseSchema.parse(
        (await api.post('/waste/estimate', input, { signal, errorDisplay: 'inline' })).data,
      ),
    enabled: input !== null,
    retry: false,
    placeholderData: keepPreviousData,
  });
}

export function useWasteToday(enabled = true) {
  return useQuery({
    queryKey: [WASTE_QUERY_KEY, 'today'],
    queryFn: async ({ signal }) =>
      wasteDaySchema.parse((await api.get('/waste/today', { signal })).data),
    enabled,
  });
}

export function useWasteEntries(query: Partial<WasteEntryListQuery>, enabled = true) {
  return useQuery({
    queryKey: [WASTE_QUERY_KEY, 'entries', query],
    queryFn: async ({ signal }) =>
      wasteEntryListResponseSchema.parse(
        (await api.get('/waste/entries', { params: query, signal })).data,
      ),
    enabled,
    placeholderData: keepPreviousData,
  });
}

export function useWasteEntry(id: string | null) {
  return useQuery({
    queryKey: [WASTE_QUERY_KEY, 'entry', id],
    queryFn: async ({ signal }) =>
      wasteEntrySchema.parse((await api.get(`/waste/entries/${id}`, { signal })).data),
    enabled: Boolean(id),
  });
}

/** Entries waiting for the viewer's review (sidebar badge and inbox count). */
export function useWasteReviewCount(enabled: boolean): number {
  const query = useQuery({
    queryKey: [WASTE_QUERY_KEY, 'entries', { status: 'NEEDS_REVIEW', pageSize: 1 }],
    queryFn: async ({ signal }) =>
      wasteEntryListResponseSchema.parse(
        (
          await api.get('/waste/entries', {
            params: { status: 'NEEDS_REVIEW', page: 1, pageSize: 1 },
            signal,
            errorDisplay: 'inline',
          })
        ).data,
      ),
    enabled,
    refetchInterval: 60_000,
    retry: false,
  });
  return query.data?.meta.total ?? 0;
}

export function useWasteOverview(query: WasteOverviewQuery, enabled = true) {
  return useQuery({
    queryKey: [WASTE_QUERY_KEY, 'overview', query],
    queryFn: async ({ signal }) =>
      wasteOverviewResponseSchema.parse(
        (await api.get('/waste/overview', { params: query, signal })).data,
      ),
    enabled,
    placeholderData: keepPreviousData,
  });
}

/** Object URL of an entry's proof photo, fetched with the user's token (photos aren't public). */
export function useWastePhotoUrl(id: string | null): string | null {
  const query = useQuery({
    queryKey: [WASTE_QUERY_KEY, 'photo', id],
    queryFn: async ({ signal }) =>
      (
        await api.get(`/waste/entries/${id}/photo`, {
          responseType: 'blob',
          signal,
          errorDisplay: 'inline',
        })
      ).data as Blob,
    enabled: Boolean(id),
    staleTime: Infinity,
    retry: false,
  });
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!query.data) {
      setUrl(null);
      return;
    }
    const next = URL.createObjectURL(query.data);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [query.data]);
  return url;
}

export function useLogWaste() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ entry, photo }: { entry: CreateWasteEntryRequest; photo: Blob }) => {
      const form = new FormData();
      form.append('photo', photo, 'waste.jpg');
      form.append('entry', JSON.stringify(entry));
      return wasteEntrySchema.parse(
        (await api.post('/waste/entries', form, { errorDisplay: 'inline' })).data,
      );
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: [WASTE_QUERY_KEY] });
      await queryClient.invalidateQueries({ queryKey: ['inventory'] });
    },
  });
}

/** Adds the photo to an entry logged from a display without a camera (REST-151). */
export function useAddWastePhoto() {
  const queryClient = useQueryClient();
  const showApiError = useShowApiError('Could not add the photo.');
  return useMutation({
    mutationFn: async ({ id, photo }: { id: string; photo: Blob }) => {
      const form = new FormData();
      form.append('photo', photo, 'waste.jpg');
      return wasteEntrySchema.parse((await api.post(`/waste/entries/${id}/photo`, form)).data);
    },
    onError: showApiError,
    onSuccess: async (entry: WasteEntry) => {
      toast.success('Photo added');
      queryClient.setQueryData([WASTE_QUERY_KEY, 'entry', entry.id], entry);
      await queryClient.invalidateQueries({ queryKey: [WASTE_QUERY_KEY] });
    },
  });
}

export function useReviewWaste() {
  const queryClient = useQueryClient();
  const showApiError = useShowApiError('Could not save the review.');
  return useMutation({
    mutationFn: async ({ id, input }: { id: string; input: ReviewWasteEntryRequest }) =>
      wasteEntrySchema.parse((await api.post(`/waste/entries/${id}/review`, input)).data),
    onError: showApiError,
    onSuccess: async (entry: WasteEntry) => {
      queryClient.setQueryData([WASTE_QUERY_KEY, 'entry', entry.id], entry);
      await queryClient.invalidateQueries({ queryKey: [WASTE_QUERY_KEY] });
    },
  });
}

// ---- Settings ----------------------------------------------------------------

export function useWastePolicy(enabled = true) {
  return useQuery({
    queryKey: [WASTE_QUERY_KEY, 'policy'],
    queryFn: async ({ signal }) =>
      wastePolicySchema.parse((await api.get('/waste/policy', { signal })).data),
    enabled,
  });
}

export function useUpdateWastePolicy() {
  const queryClient = useQueryClient();
  const showApiError = useShowApiError('Could not save the waste policy.');
  return useMutation({
    mutationFn: async (input: UpdateWastePolicyRequest) =>
      wastePolicySchema.parse((await api.patch('/waste/policy', input)).data),
    onError: showApiError,
    onSuccess: async () => {
      toast.success('Waste policy saved');
      await queryClient.invalidateQueries({ queryKey: [WASTE_QUERY_KEY] });
    },
  });
}

export function useWasteReasons(enabled = true) {
  return useQuery({
    queryKey: [WASTE_QUERY_KEY, 'reasons'],
    queryFn: async ({ signal }) =>
      wasteReasonListResponseSchema.parse((await api.get('/waste/reasons', { signal })).data),
    enabled,
  });
}

export function useCreateWasteReason() {
  const queryClient = useQueryClient();
  const showApiError = useShowApiError('Could not add the reason.');
  return useMutation({
    mutationFn: async (input: CreateWasteReasonRequest) =>
      wasteReasonSchema.parse((await api.post('/waste/reasons', input)).data),
    onError: showApiError,
    onSuccess: async () => {
      toast.success('Reason added');
      await queryClient.invalidateQueries({ queryKey: [WASTE_QUERY_KEY] });
    },
  });
}

export function useUpdateWasteReason() {
  const queryClient = useQueryClient();
  const showApiError = useShowApiError('Could not save the reason.');
  return useMutation({
    mutationFn: async ({ id, input }: { id: string; input: UpdateWasteReasonRequest }) =>
      wasteReasonSchema.parse((await api.patch(`/waste/reasons/${id}`, input)).data),
    onError: showApiError,
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: [WASTE_QUERY_KEY] });
    },
  });
}
