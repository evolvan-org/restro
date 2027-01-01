import { type PublicPackagesResponse, publicPackagesResponseSchema } from '@rms/api-contract';
import { useQuery, type UseQueryResult } from '@tanstack/react-query';

import { api } from '@/lib/api';
import { useAccessToken } from '@/store/hooks/auth';

import { PackagesQueryKey } from '../types/PackagesQueryKey';

/** Active packages, cheapest first. The catalog changes rarely, so it stays fresh for an hour. */
export function usePackages(enabled = true): UseQueryResult<PublicPackagesResponse> {
  const accessToken = useAccessToken();

  return useQuery({
    queryKey: [PackagesQueryKey.Packages],
    queryFn: async (): Promise<PublicPackagesResponse> => {
      const response = await api.get('/packages');
      return publicPackagesResponseSchema.parse(response.data);
    },
    enabled: enabled && Boolean(accessToken),
    staleTime: 60 * 60 * 1000,
  });
}
