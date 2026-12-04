import {
  type StartStockCountRequest,
  startStockCountRequestSchema,
  stockCountLabel,
  type StockCountListResponse,
  stockCountListResponseSchema,
  type StockCountSheet,
  stockCountSheetSchema,
  type StockCountSummary,
  stockCountSummarySchema,
  type UpsertStockCountLineRequest,
  upsertStockCountLineRequestSchema,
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

import { inventoryKey } from './inventory';
import { LOSS_QUERY_KEY } from './loss';

export const STOCK_COUNT_QUERY_KEY = 'stock-counts';
/** Line saves and clears, so Submit can wait for rows still saving. */
export const STOCK_COUNT_LINE_MUTATION = [STOCK_COUNT_QUERY_KEY, 'line'] as const;
const sheetKey = (id: string) => [STOCK_COUNT_QUERY_KEY, 'sheet', id] as const;

export function useStockCounts(page = 1, enabled = true): UseQueryResult<StockCountListResponse> {
  return useQuery({
    queryKey: [STOCK_COUNT_QUERY_KEY, 'list', page],
    queryFn: async ({ signal }) =>
      stockCountListResponseSchema.parse(
        (await api.get('/stock-counts', { params: { page, pageSize: 20 }, signal })).data,
      ),
    enabled,
  });
}

/** The sheet; refreshed while open so several people counting see each other's lines. */
export function useStockCountSheet(id: string, enabled = true): UseQueryResult<StockCountSheet> {
  return useQuery({
    queryKey: sheetKey(id),
    queryFn: async ({ signal }) =>
      stockCountSheetSchema.parse((await api.get(`/stock-counts/${id}`, { signal })).data),
    enabled,
    refetchInterval: (query) => (query.state.data?.status === 'DRAFT' ? 30_000 : false),
    refetchIntervalInBackground: false,
  });
}

async function refreshLists(queryClient: QueryClient) {
  await queryClient.invalidateQueries({ queryKey: [STOCK_COUNT_QUERY_KEY, 'list'] });
}

export function useStartStockCount(): UseMutationResult<
  StockCountSheet,
  Error,
  StartStockCountRequest
> {
  const queryClient = useQueryClient();
  const showApiError = useShowApiError('Could not start the count.');
  return useMutation<StockCountSheet, Error, StartStockCountRequest>({
    mutationFn: async (input: StartStockCountRequest) =>
      stockCountSheetSchema.parse(
        (await api.post('/stock-counts', startStockCountRequestSchema.parse(input))).data,
      ),
    onError: showApiError,
    onSuccess: async (sheet) => {
      queryClient.setQueryData(sheetKey(sheet.id), sheet);
      await refreshLists(queryClient);
    },
  });
}

type LineVariables = UpsertStockCountLineRequest & { countId: string; stockItemId: string };

/**
 * Puts one item's line from a response into the cached sheet. Responses carry the whole sheet, but
 * rows are saved in parallel, so taking the whole of a late response could undo a newer save.
 */
function mergeLine(queryClient: QueryClient, response: StockCountSheet, stockItemId: string) {
  const fresh = response.areas
    .flatMap((area) => area.items)
    .find((i) => i.stockItemId === stockItemId);
  queryClient.setQueryData<StockCountSheet>(sheetKey(response.id), (current) =>
    current
      ? {
          ...current,
          countedItems: response.countedItems,
          areas: current.areas.map((area) => ({
            ...area,
            items: area.items.map((item) =>
              item.stockItemId === stockItemId ? { ...item, line: fresh?.line ?? null } : item,
            ),
          })),
        }
      : response,
  );
}

/** Errors stay inline on the row; a 409 means the count was closed elsewhere, so it refetches. */
export function useSaveStockCountLine(): UseMutationResult<StockCountSheet, Error, LineVariables> {
  const queryClient = useQueryClient();
  return useMutation<StockCountSheet, Error, LineVariables>({
    mutationKey: STOCK_COUNT_LINE_MUTATION,
    mutationFn: async ({ countId, stockItemId, ...input }: LineVariables) =>
      stockCountSheetSchema.parse(
        (
          await api.put(
            `/stock-counts/${countId}/lines/${stockItemId}`,
            upsertStockCountLineRequestSchema.parse(input),
            { errorDisplay: 'inline' },
          )
        ).data,
      ),
    onSuccess: (sheet, { stockItemId }) => mergeLine(queryClient, sheet, stockItemId),
    onError: async (_error, { countId }) => {
      await queryClient.invalidateQueries({ queryKey: sheetKey(countId) });
    },
  });
}

/** "Fill with expected": never-counted ingredients take today's system quantity (assumed lines). */
export function useFillStockCountExpected(): UseMutationResult<StockCountSheet, Error, string> {
  const queryClient = useQueryClient();
  const showApiError = useShowApiError('Could not fill the expected quantities.');
  return useMutation<StockCountSheet, Error, string>({
    mutationKey: STOCK_COUNT_LINE_MUTATION,
    mutationFn: async (id: string) =>
      stockCountSheetSchema.parse((await api.post(`/stock-counts/${id}/fill-expected`)).data),
    onError: async (error, id) => {
      showApiError(error);
      await queryClient.invalidateQueries({ queryKey: sheetKey(id) });
    },
    onSuccess: async (sheet) => {
      const before = queryClient.getQueryData<StockCountSheet>(sheetKey(sheet.id))?.countedItems;
      const filled = before === undefined ? null : sheet.countedItems - before;
      toast.success(
        filled === null
          ? 'Filled with expected quantities'
          : `Filled ${filled} ingredient${filled === 1 ? '' : 's'} with expected quantities`,
      );
      queryClient.setQueryData(sheetKey(sheet.id), sheet);
      await refreshLists(queryClient);
    },
  });
}

export function useClearStockCountLine(): UseMutationResult<
  StockCountSheet,
  Error,
  { countId: string; stockItemId: string }
> {
  const queryClient = useQueryClient();
  const showApiError = useShowApiError('Could not clear the count.');
  return useMutation<StockCountSheet, Error, { countId: string; stockItemId: string }>({
    mutationKey: STOCK_COUNT_LINE_MUTATION,
    mutationFn: async ({ countId, stockItemId }) =>
      stockCountSheetSchema.parse(
        (await api.delete(`/stock-counts/${countId}/lines/${stockItemId}`)).data,
      ),
    onSuccess: (sheet, { stockItemId }) => mergeLine(queryClient, sheet, stockItemId),
    onError: async (error, { countId }) => {
      showApiError(error);
      await queryClient.invalidateQueries({ queryKey: sheetKey(countId) });
    },
  });
}

function useCloseMutation(
  action: 'submit' | 'apply',
  fallback: string,
  success: (sheet: StockCountSheet) => string,
): UseMutationResult<StockCountSheet, Error, string> {
  const queryClient = useQueryClient();
  const showApiError = useShowApiError(fallback);
  return useMutation<StockCountSheet, Error, string>({
    mutationFn: async (id: string) =>
      stockCountSheetSchema.parse((await api.post(`/stock-counts/${id}/${action}`)).data),
    onError: async (error, id) => {
      showApiError(error);
      await queryClient.invalidateQueries({ queryKey: sheetKey(id) });
    },
    onSuccess: async (sheet) => {
      toast.success(success(sheet));
      queryClient.setQueryData(sheetKey(sheet.id), sheet);
      await Promise.all([
        refreshLists(queryClient),
        action === 'apply' && queryClient.invalidateQueries({ queryKey: inventoryKey }),
        action === 'submit' && queryClient.invalidateQueries({ queryKey: [LOSS_QUERY_KEY] }),
      ]);
    },
  });
}

export function useSubmitStockCount(): UseMutationResult<StockCountSheet, Error, string> {
  return useCloseMutation(
    'submit',
    'Could not submit the count.',
    (sheet) => `${stockCountLabel(sheet.number)} submitted`,
  );
}

export function useApplyStockCount(): UseMutationResult<StockCountSheet, Error, string> {
  return useCloseMutation(
    'apply',
    'Could not apply the count to stock.',
    (sheet) => `${stockCountLabel(sheet.number)} applied to stock`,
  );
}

export function useCancelStockCount(): UseMutationResult<StockCountSummary, Error, string> {
  const queryClient = useQueryClient();
  const showApiError = useShowApiError('Could not cancel the count.');
  return useMutation<StockCountSummary, Error, string>({
    mutationFn: async (id: string) =>
      stockCountSummarySchema.parse((await api.delete(`/stock-counts/${id}`)).data),
    onError: showApiError,
    onSuccess: async (summary) => {
      toast.success(`${stockCountLabel(summary.number)} cancelled`);
      await Promise.all([
        refreshLists(queryClient),
        queryClient.invalidateQueries({ queryKey: sheetKey(summary.id) }),
      ]);
    },
  });
}
