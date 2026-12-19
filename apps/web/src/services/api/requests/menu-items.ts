import {
  type CreateMenuItemRequest,
  type MenuCustomizations,
  type MenuItem,
  type MenuItemHistoryQuery,
  type MenuItemHistoryResponse,
  menuItemHistoryResponseSchema,
  type MenuItemListQuery,
  menuItemListResponseSchema,
  menuItemSchema,
  type MenuItemSearchQuery,
  type MenuItemSearchResponse,
  menuItemSearchResponseSchema,
  type MenuItemStock,
  menuItemStockSchema,
  stockItemListResponseSchema,
  type StockItemListRow,
  type UpdateAddOnRecipesRequest,
  type UpdateMenuItemAvailabilityRequest,
  updateMenuItemAvailabilityRequestSchema,
  type UpdateMenuItemClassificationRequest,
  updateMenuItemClassificationRequestSchema,
  type UpdateMenuItemPriceRequest,
  updateMenuItemPriceRequestSchema,
  type UpdateMenuItemRequest,
} from '@rms/api-contract';
import {
  keepPreviousData,
  useMutation,
  type UseMutationResult,
  useQuery,
  useQueryClient,
  type UseQueryResult,
} from '@tanstack/react-query';

import useShowApiError from '@/hooks/api/useShowApiError';
import { api } from '@/lib/api';

import { MenuItemQueryKey } from '../types/MenuItemQueryKey';
import { OnboardingQueryKey } from '../types/OnboardingQueryKey';

type UpdateVariables = { id: string; input: UpdateMenuItemRequest };
type AvailabilityVariables = { id: string; input: UpdateMenuItemAvailabilityRequest };
type PriceVariables = { id: string; input: UpdateMenuItemPriceRequest };
type ClassificationVariables = { id: string; input: UpdateMenuItemClassificationRequest };

export function useMenuCustomizationOptions(): UseQueryResult<MenuItem[]> {
  return useQuery({
    queryKey: [MenuItemQueryKey.Items, 'customization-options'],
    queryFn: async ({ signal }): Promise<MenuItem[]> =>
      menuItemListResponseSchema.parse(
        (await api.get('/menu-items', { params: { activeOnly: true }, signal })).data,
      ),
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
}

export function useConfigureMenuItem(): UseMutationResult<
  MenuItem,
  Error,
  { id: string; input: MenuCustomizations }
> {
  const client = useQueryClient();
  const showApiError = useShowApiError('Unable to save menu choices.');
  return useMutation<MenuItem, Error, { id: string; input: MenuCustomizations }>({
    mutationFn: async ({ id, input }): Promise<MenuItem> =>
      menuItemSchema.parse((await api.put(`/menu-items/${id}/customizations`, input)).data),
    onError: showApiError,
    onSuccess: () => client.invalidateQueries({ queryKey: [MenuItemQueryKey.Items] }),
  });
}

/** Ingredients each add-on uses on top of the dish (REST-151). */
export function useUpdateAddOnRecipes(): UseMutationResult<
  MenuItem,
  Error,
  { id: string; input: UpdateAddOnRecipesRequest }
> {
  const client = useQueryClient();
  const showApiError = useShowApiError('Unable to save the add-on ingredients.');
  return useMutation<MenuItem, Error, { id: string; input: UpdateAddOnRecipesRequest }>({
    mutationFn: async ({ id, input }): Promise<MenuItem> =>
      menuItemSchema.parse((await api.put(`/menu-items/${id}/add-on-recipes`, input)).data),
    onError: showApiError,
    onSuccess: () => client.invalidateQueries({ queryKey: [MenuItemQueryKey.Items] }),
  });
}

export function useMenuItemHistory(
  id: string,
  query: MenuItemHistoryQuery,
): UseQueryResult<MenuItemHistoryResponse> {
  return useQuery({
    queryKey: [MenuItemQueryKey.Items, 'history', id, query],
    queryFn: async ({ signal }): Promise<MenuItemHistoryResponse> => {
      const response = await api.get(`/menu-items/${id}/history`, { params: query, signal });
      return menuItemHistoryResponseSchema.parse(response.data);
    },
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
}

/** A dish's ingredients with the stock behind them; stock fields are null without `stock:read`. */
export function useMenuItemStock(id: string, enabled: boolean): UseQueryResult<MenuItemStock> {
  return useQuery({
    // Under the items key, so saving an item or its recipe refreshes it too.
    queryKey: [MenuItemQueryKey.Items, 'stock', id],
    queryFn: async ({ signal }): Promise<MenuItemStock> =>
      menuItemStockSchema.parse((await api.get(`/menu-items/${id}/stock`, { signal })).data),
    enabled,
    staleTime: 0,
  });
}

/** Lists items (active and inactive unless `activeOnly`) with their recipes. */
export function useMenuItems(
  query: Partial<MenuItemListQuery>,
  enabled: boolean,
): UseQueryResult<MenuItem[]> {
  return useQuery({
    queryKey: [
      MenuItemQueryKey.Items,
      query.categoryId ?? 'all',
      query.itemType ?? 'all',
      query.activeOnly ?? false,
    ],
    queryFn: async ({ signal }): Promise<MenuItem[]> => {
      const response = await api.get('/menu-items', { params: query, signal });
      return menuItemListResponseSchema.parse(response.data);
    },
    enabled,
    staleTime: 0,
    placeholderData: keepPreviousData,
  });
}

/** Debounced search + filters, paginated; keeps the previous page visible while the next loads. */
export function useMenuItemSearch(
  query: MenuItemSearchQuery,
  enabled: boolean,
): UseQueryResult<MenuItemSearchResponse> {
  return useQuery({
    queryKey: [MenuItemQueryKey.Items, 'search', query],
    queryFn: async (): Promise<MenuItemSearchResponse> => {
      const response = await api.get('/menu-items/search', { params: query });
      return menuItemSearchResponseSchema.parse(response.data);
    },
    enabled,
    placeholderData: keepPreviousData,
  });
}

/**
 * Every menu item's name (all pages of the search, active or not): for checking scanned dishes
 * against the whole live menu, however long it is.
 */
export function useAllMenuItemNames(enabled: boolean): UseQueryResult<string[]> {
  return useQuery({
    queryKey: [MenuItemQueryKey.Items, 'all-names'],
    queryFn: async (): Promise<string[]> => {
      const names: string[] = [];
      for (let page = 1; ; page += 1) {
        const response = await api.get('/menu-items/search', {
          params: { page, pageSize: 100, activeOnly: false },
        });
        const result = menuItemSearchResponseSchema.parse(response.data);
        names.push(...result.data.map((item) => item.name));
        if (!result.data.length || names.length >= result.meta.total) return names;
      }
    },
    enabled,
  });
}

/** The seeded ingredient feeds the recipe picker. */
export function useStockItems(enabled: boolean): UseQueryResult<StockItemListRow[]> {
  return useQuery({
    queryKey: [MenuItemQueryKey.StockItems],
    queryFn: async (): Promise<StockItemListRow[]> => {
      const response = await api.get('/stock-items');
      return stockItemListResponseSchema.parse(response.data);
    },
    enabled,
    staleTime: 0,
  });
}

export function useCreateMenuItem(): UseMutationResult<MenuItem, Error, CreateMenuItemRequest> {
  const queryClient = useQueryClient();
  const showApiError = useShowApiError('Unable to create the menu item.');
  return useMutation<MenuItem, Error, CreateMenuItemRequest>({
    mutationFn: async (input): Promise<MenuItem> => {
      const response = await api.post('/menu-items', input);
      return menuItemSchema.parse(response.data);
    },
    onSuccess: () =>
      // Saving an item can change how many still need a recipe (banner, checklist, nav badge).
      Promise.all([
        queryClient.invalidateQueries({ queryKey: [MenuItemQueryKey.Items] }),
        queryClient.invalidateQueries({ queryKey: [OnboardingQueryKey.Checklist] }),
      ]),
    onError: showApiError,
  });
}

export function useUpdateMenuItem(): UseMutationResult<MenuItem, Error, UpdateVariables> {
  const queryClient = useQueryClient();
  const showApiError = useShowApiError('Unable to update the menu item.');
  return useMutation<MenuItem, Error, UpdateVariables>({
    mutationFn: async ({ id, input }): Promise<MenuItem> => {
      const response = await api.patch(`/menu-items/${id}`, input);
      return menuItemSchema.parse(response.data);
    },
    onSuccess: () =>
      // Saving an item can change how many still need a recipe (banner, checklist, nav badge).
      Promise.all([
        queryClient.invalidateQueries({ queryKey: [MenuItemQueryKey.Items] }),
        queryClient.invalidateQueries({ queryKey: [OnboardingQueryKey.Checklist] }),
      ]),
    onError: showApiError,
  });
}

export function useUpdateMenuItemAvailability(): UseMutationResult<
  MenuItem,
  Error,
  AvailabilityVariables
> {
  const queryClient = useQueryClient();
  const showApiError = useShowApiError('Unable to update item availability.');
  return useMutation<MenuItem, Error, AvailabilityVariables>({
    mutationFn: async ({ id, input }): Promise<MenuItem> => {
      const response = await api.patch(
        `/menu-items/${id}/availability`,
        updateMenuItemAvailabilityRequestSchema.parse(input),
      );
      return menuItemSchema.parse(response.data);
    },
    onSuccess: async (updated): Promise<void> => {
      // Stop an earlier list request from overwriting the confirmed availability.
      await queryClient.cancelQueries({ queryKey: [MenuItemQueryKey.Items] });
      queryClient.setQueriesData<MenuItem[]>({ queryKey: [MenuItemQueryKey.Items] }, (items) =>
        Array.isArray(items)
          ? items.map((item) => (item.id === updated.id ? updated : item))
          : items,
      );
      await queryClient.invalidateQueries({ queryKey: [MenuItemQueryKey.Items] });
    },
    onError: showApiError,
  });
}

export function useUpdateMenuItemPrice(): UseMutationResult<MenuItem, Error, PriceVariables> {
  const queryClient = useQueryClient();
  const showApiError = useShowApiError('Unable to update the item price.');
  return useMutation<MenuItem, Error, PriceVariables>({
    mutationFn: async ({ id, input }): Promise<MenuItem> => {
      const response = await api.patch(
        `/menu-items/${id}/price`,
        updateMenuItemPriceRequestSchema.parse(input),
      );
      return menuItemSchema.parse(response.data);
    },
    onSuccess: async (updated): Promise<void> => {
      // Keep all category variants current and prevent older list responses from replacing the price.
      await queryClient.cancelQueries({ queryKey: [MenuItemQueryKey.Items] });
      queryClient.setQueriesData<MenuItem[]>({ queryKey: [MenuItemQueryKey.Items] }, (items) =>
        Array.isArray(items)
          ? items.map((item) => (item.id === updated.id ? updated : item))
          : items,
      );
      await queryClient.invalidateQueries({ queryKey: [MenuItemQueryKey.Items] });
    },
    onError: showApiError,
  });
}

export function useUpdateMenuItemClassification(): UseMutationResult<
  MenuItem,
  Error,
  ClassificationVariables
> {
  const queryClient = useQueryClient();
  const showApiError = useShowApiError('Unable to update item classification.');
  return useMutation<MenuItem, Error, ClassificationVariables>({
    mutationFn: async ({ id, input }): Promise<MenuItem> => {
      const response = await api.patch(
        `/menu-items/${id}/classification`,
        updateMenuItemClassificationRequestSchema.parse(input),
      );
      return menuItemSchema.parse(response.data);
    },
    onSuccess: async (updated): Promise<void> => {
      await queryClient.cancelQueries({ queryKey: [MenuItemQueryKey.Items] });
      for (const [queryKey, items] of queryClient.getQueriesData<MenuItem[]>({
        queryKey: [MenuItemQueryKey.Items],
      })) {
        if (!Array.isArray(items)) continue;
        const matchesCategory = queryKey[1] === 'all' || queryKey[1] === updated.categoryId;
        // Two-part keys from an existing session represent the unfiltered type list.
        const matchesType =
          queryKey[2] === undefined || queryKey[2] === 'all' || queryKey[2] === updated.itemType;
        const next =
          matchesCategory && matchesType
            ? items.map((item) => (item.id === updated.id ? updated : item))
            : items.filter((item) => item.id !== updated.id);
        queryClient.setQueryData(queryKey, next);
      }
      // Fetch newly matching rows in database order, including cached inactive filter variants.
      await queryClient.invalidateQueries({
        queryKey: [MenuItemQueryKey.Items],
        refetchType: 'all',
      });
    },
    onError: showApiError,
  });
}
