import {
  type DayClosingSettingsResponse,
  dayClosingSettingsResponseSchema,
  type DispatchSettings,
  dispatchSettingsSchema,
  type FloorBoardSettingsResponse,
  floorBoardSettingsResponseSchema,
  type PegPresetsResponse,
  pegPresetsResponseSchema,
  type RestaurantLogoResponse,
  restaurantLogoResponseSchema,
  type RestaurantSettingsResponse,
  restaurantSettingsResponseSchema,
  type UpdateDayClosingSettingsRequest,
  type UpdateFloorBoardSettingsRequest,
  type UpdatePegPresetsRequest,
  type UpdateRestaurantSettingsRequest,
} from '@rms/api-contract';
import { Permission } from '@rms/permissions';
import { DEFAULT_FLOOR_BOARD_THRESHOLDS, type FloorBoardThresholds } from '@rms/shared';
import {
  useMutation,
  type UseMutationResult,
  useQuery,
  useQueryClient,
  type UseQueryResult,
} from '@tanstack/react-query';
import { useMemo } from 'react';
import { toast } from 'sonner';

import useShowApiError from '@/hooks/api/useShowApiError';
import usePermissions from '@/hooks/auth/usePermissions';
import { api } from '@/lib/api';
import { useAccessToken } from '@/store/hooks/auth';

import { KotQueryKey } from '../types/KotQueryKey';
import { RestaurantQueryKey } from '../types/RestaurantQueryKey';
import { BILL_QUERY_KEY } from './bills';

export function useRestaurantSettings(): UseQueryResult<RestaurantSettingsResponse> {
  const accessToken = useAccessToken();

  return useQuery({
    queryKey: [RestaurantQueryKey.Settings],
    queryFn: async (): Promise<RestaurantSettingsResponse> => {
      const response = await api.get('/restaurant/settings');
      return restaurantSettingsResponseSchema.parse(response.data);
    },
    enabled: Boolean(accessToken),
  });
}

export function useUpdateRestaurantSettings(): UseMutationResult<
  RestaurantSettingsResponse,
  Error,
  UpdateRestaurantSettingsRequest
> {
  const queryClient = useQueryClient();
  const showApiError = useShowApiError('Unable to save restaurant settings.');

  return useMutation<RestaurantSettingsResponse, Error, UpdateRestaurantSettingsRequest>({
    mutationFn: async (
      input: UpdateRestaurantSettingsRequest,
    ): Promise<RestaurantSettingsResponse> => {
      const response = await api.patch('/restaurant/settings', input);
      return restaurantSettingsResponseSchema.parse(response.data);
    },
    onError: showApiError,
    onSuccess: async (settings) => {
      queryClient.setQueryData([RestaurantQueryKey.Settings], settings);
      await queryClient.invalidateQueries({ queryKey: [BILL_QUERY_KEY] });
      toast.success('Restaurant settings saved.');
    },
  });
}

/** How often the floor board picks up threshold changes saved elsewhere, without a reload. */
const FLOOR_BOARD_SETTINGS_REFRESH_MS = 60_000;

/** REST-150: the floor board's table-status timings, readable by everyone with `floor:read`. */
export function useFloorBoardSettings(enabled = true): UseQueryResult<FloorBoardSettingsResponse> {
  const accessToken = useAccessToken();

  return useQuery({
    queryKey: [RestaurantQueryKey.FloorBoardSettings],
    queryFn: async ({ signal }): Promise<FloorBoardSettingsResponse> => {
      const response = await api.get('/restaurant/settings/floor-board', { signal });
      return floorBoardSettingsResponseSchema.parse(response.data);
    },
    enabled: enabled && Boolean(accessToken),
    refetchInterval: FLOOR_BOARD_SETTINGS_REFRESH_MS,
  });
}

/**
 * The attention thresholds for `getTableAttention`: the saved values, or the defaults until they
 * load (or if they can't), so the floor board always flags tables.
 */
export function useFloorBoardThresholds(): FloorBoardThresholds {
  const { can } = usePermissions();
  const { data } = useFloorBoardSettings(can(Permission.FLOOR_READ));
  const turnTargetMinutes = data?.turnTargetMinutes;
  const cleaningTargetMinutes = data?.cleaningTargetMinutes;
  const arrivingSoonMinutes = data?.arrivingSoonMinutes;
  return useMemo(
    () => ({
      turnTargetMinutes: turnTargetMinutes ?? DEFAULT_FLOOR_BOARD_THRESHOLDS.turnTargetMinutes,
      cleaningTargetMinutes:
        cleaningTargetMinutes ?? DEFAULT_FLOOR_BOARD_THRESHOLDS.cleaningTargetMinutes,
      arrivingSoonMinutes:
        arrivingSoonMinutes ?? DEFAULT_FLOOR_BOARD_THRESHOLDS.arrivingSoonMinutes,
    }),
    [turnTargetMinutes, cleaningTargetMinutes, arrivingSoonMinutes],
  );
}

export function useUpdateFloorBoardSettings(): UseMutationResult<
  FloorBoardSettingsResponse,
  Error,
  UpdateFloorBoardSettingsRequest
> {
  const queryClient = useQueryClient();
  const showApiError = useShowApiError('Unable to save floor board settings.');

  return useMutation<FloorBoardSettingsResponse, Error, UpdateFloorBoardSettingsRequest>({
    mutationFn: async (input): Promise<FloorBoardSettingsResponse> => {
      const response = await api.put('/restaurant/settings/floor-board', input);
      return floorBoardSettingsResponseSchema.parse(response.data);
    },
    onError: showApiError,
    onSuccess: (saved) => {
      queryClient.setQueryData([RestaurantQueryKey.FloorBoardSettings], saved);
      queryClient.setQueryData<RestaurantSettingsResponse>(
        [RestaurantQueryKey.Settings],
        (current) => (current ? { ...current, ...saved } : current),
      );
      toast.success('Floor board settings saved.');
    },
  });
}

/** REST-158: the liquor peg sizes the bottle-to-peg wizard offers (`settings:read`). */
export function usePegPresets(enabled = true): UseQueryResult<PegPresetsResponse> {
  const accessToken = useAccessToken();

  return useQuery({
    queryKey: [RestaurantQueryKey.PegPresets],
    queryFn: async ({ signal }): Promise<PegPresetsResponse> => {
      const response = await api.get('/restaurant/settings/peg-presets', { signal });
      return pegPresetsResponseSchema.parse(response.data);
    },
    enabled: enabled && Boolean(accessToken),
  });
}

export function useUpdatePegPresets(): UseMutationResult<
  PegPresetsResponse,
  Error,
  UpdatePegPresetsRequest
> {
  const queryClient = useQueryClient();
  const showApiError = useShowApiError('Unable to save peg sizes.');

  return useMutation<PegPresetsResponse, Error, UpdatePegPresetsRequest>({
    mutationFn: async (input): Promise<PegPresetsResponse> => {
      const response = await api.put('/restaurant/settings/peg-presets', input);
      return pegPresetsResponseSchema.parse(response.data);
    },
    onError: showApiError,
    onSuccess: (saved) => {
      queryClient.setQueryData([RestaurantQueryKey.PegPresets], saved);
      queryClient.setQueryData<RestaurantSettingsResponse>(
        [RestaurantQueryKey.Settings],
        (current) => (current ? { ...current, ...saved } : current),
      );
      toast.success('Peg sizes saved.');
    },
  });
}

/** REST-131: the business-day cutoff and cash-variance alert level. */
export function useDayClosingSettings(): UseQueryResult<DayClosingSettingsResponse> {
  const accessToken = useAccessToken();

  return useQuery({
    queryKey: [RestaurantQueryKey.DayClosingSettings],
    queryFn: async ({ signal }): Promise<DayClosingSettingsResponse> => {
      const response = await api.get('/restaurant/settings/day-closing', { signal });
      return dayClosingSettingsResponseSchema.parse(response.data);
    },
    enabled: Boolean(accessToken),
  });
}

export function useUpdateDayClosingSettings(): UseMutationResult<
  DayClosingSettingsResponse,
  Error,
  UpdateDayClosingSettingsRequest
> {
  const queryClient = useQueryClient();
  const showApiError = useShowApiError('Unable to save day closing settings.');

  return useMutation<DayClosingSettingsResponse, Error, UpdateDayClosingSettingsRequest>({
    mutationFn: async (input): Promise<DayClosingSettingsResponse> => {
      const response = await api.put('/restaurant/settings/day-closing', input);
      return dayClosingSettingsResponseSchema.parse(response.data);
    },
    onError: showApiError,
    onSuccess: (saved) => {
      queryClient.setQueryData([RestaurantQueryKey.DayClosingSettings], saved);
      toast.success('Day closing settings saved.');
    },
  });
}

/** How often open screens notice that dispatch was turned on or off elsewhere. */
const DISPATCH_SETTINGS_REFRESH_MS = 60_000;

/**
 * REST-180: which stations' ready tickets go through the Dispatch screen. The station displays pass
 * their board's refresh time, so the Complete button never lags behind the tickets.
 */
export function useDispatchSettings(
  enabled = true,
  refreshMs = DISPATCH_SETTINGS_REFRESH_MS,
): UseQueryResult<DispatchSettings> {
  const accessToken = useAccessToken();

  return useQuery({
    queryKey: [RestaurantQueryKey.DispatchSettings],
    queryFn: async ({ signal }): Promise<DispatchSettings> => {
      const response = await api.get('/restaurant/settings/dispatch', { signal });
      return dispatchSettingsSchema.parse(response.data);
    },
    enabled: enabled && Boolean(accessToken),
    refetchInterval: refreshMs,
    // Background tabs don't poll: check at once on return, e.g. after changing it in another tab.
    refetchOnWindowFocus: 'always',
  });
}

export function useUpdateDispatchSettings(): UseMutationResult<
  DispatchSettings,
  Error,
  DispatchSettings
> {
  const queryClient = useQueryClient();
  const showApiError = useShowApiError('Unable to save order dispatch settings.');

  return useMutation<DispatchSettings, Error, DispatchSettings>({
    mutationFn: async (input): Promise<DispatchSettings> => {
      const response = await api.put('/restaurant/settings/dispatch', input);
      return dispatchSettingsSchema.parse(response.data);
    },
    onError: showApiError,
    onSuccess: (saved) => {
      queryClient.setQueryData([RestaurantQueryKey.DispatchSettings], saved);
      void queryClient.invalidateQueries({ queryKey: [KotQueryKey.Queue] });
      toast.success('Order dispatch settings saved.');
    },
  });
}

const logoKey = ['restaurant-logo'];

export function useRestaurantLogo(): UseQueryResult<RestaurantLogoResponse> {
  const accessToken = useAccessToken();
  return useQuery({
    queryKey: logoKey,
    enabled: Boolean(accessToken),
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    queryFn: async () =>
      restaurantLogoResponseSchema.parse((await api.get('/restaurant/settings/logo')).data),
  });
}

export function useUpdateRestaurantLogo(): UseMutationResult<
  RestaurantLogoResponse,
  Error,
  RestaurantLogoResponse
> {
  const client = useQueryClient();
  const showApiError = useShowApiError('Unable to update restaurant logo.');
  return useMutation<RestaurantLogoResponse, Error, RestaurantLogoResponse>({
    mutationFn: async (input) =>
      restaurantLogoResponseSchema.parse((await api.put('/restaurant/settings/logo', input)).data),
    onError: showApiError,
    onSuccess: (data) => {
      client.setQueryData(logoKey, data);
    },
  });
}
