import {
  type AdminPackage,
  type AdminPackageCreate,
  type AdminPackageListResponse,
  adminPackageListResponseSchema,
  adminPackageSchema,
  type AdminPackageWrite,
} from '@rms/api-contract';
import {
  useMutation,
  type UseMutationResult,
  useQuery,
  useQueryClient,
  type UseQueryResult,
} from '@tanstack/react-query';

import { api } from '@/lib/api';

import { AdminQueryKey } from './query-keys';

/** Every package, including inactive ones. `refetchOnMount` ignores how recent the cached list is. */
export function useAdminPackages(
  options: { refetchOnMount?: 'always' } = {},
): UseQueryResult<AdminPackageListResponse> {
  return useQuery({
    ...options,
    queryKey: [AdminQueryKey.Packages],
    queryFn: async (): Promise<AdminPackageListResponse> => {
      const { data } = await api.get<unknown>('/admin/packages');
      return adminPackageListResponseSchema.parse(data);
    },
  });
}

export function useCreatePackage(): UseMutationResult<AdminPackage, Error, AdminPackageCreate> {
  return usePackageSave(async (body) => {
    const { data } = await api.post<unknown>('/admin/packages', body);
    return adminPackageSchema.parse(data);
  });
}

export function useUpdatePackage(
  id: string,
): UseMutationResult<AdminPackage, Error, AdminPackageWrite> {
  return usePackageSave(async (body) => {
    const { data } = await api.patch<unknown>(`/admin/packages/${id}`, body);
    return adminPackageSchema.parse(data);
  });
}

function usePackageSave<Body>(
  mutationFn: (body: Body) => Promise<AdminPackage>,
): UseMutationResult<AdminPackage, Error, Body> {
  const queryClient = useQueryClient();

  return useMutation<AdminPackage, Error, Body>({
    mutationFn,
    // Restaurant rows and details carry the package's name.
    onSuccess: () =>
      Promise.all(
        Object.values(AdminQueryKey).map((key) =>
          queryClient.invalidateQueries({ queryKey: [key] }),
        ),
      ),
  });
}
