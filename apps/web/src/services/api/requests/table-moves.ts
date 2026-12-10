import {
  type MoveTableRequest,
  type MoveTableResponse,
  moveTableResponseSchema,
  type TableMoveOptionsQuery,
  type TableMoveOptionsResponse,
  tableMoveOptionsResponseSchema,
} from '@rms/api-contract';
import {
  useMutation,
  type UseMutationResult,
  useQuery,
  useQueryClient,
  type UseQueryResult,
} from '@tanstack/react-query';

import { api } from '@/lib/api';

import { KotQueryKey } from '../types/KotQueryKey';
import { OrderQueryKey } from '../types/OrderQueryKey';
import { QrQueryKey } from '../types/QrQueryKey';
import { ReservationQueryKey } from '../types/ReservationQueryKey';
import { TableQueryKey } from '../types/TableQueryKey';
import { refreshTableStatusQueries } from './dashboard';

/** Who is being moved: the party seated at a table, or one reservation (booked or seated). */
export type TableMoveSource = { fromTableId: string } | { reservationId: string };

export type MoveTableVariables = { source: TableMoveSource; input: MoveTableRequest };

function toQuery(source: TableMoveSource): TableMoveOptionsQuery {
  return 'fromTableId' in source
    ? { fromTableId: source.fromTableId }
    : { reservationId: source.reservationId };
}

/** Every other table, with whether it can take the party and why not (REST-118). */
export function useTableMoveOptions(
  source: TableMoveSource,
  enabled = true,
): UseQueryResult<TableMoveOptionsResponse> {
  const query = toQuery(source);
  return useQuery({
    queryKey: [TableQueryKey.MoveOptions, query],
    queryFn: async ({ signal }) => {
      const response = await api.get('/tables/move-options', { params: query, signal });
      return tableMoveOptionsResponseSchema.parse(response.data);
    },
    enabled,
    staleTime: 0,
    refetchInterval: 15_000,
  });
}

/**
 * Moves the party. Errors are left to the caller: a 409 (table just taken) sends the dialog back
 * to the picker with a banner instead of a toast.
 */
export function useMoveTable(): UseMutationResult<MoveTableResponse, Error, MoveTableVariables> {
  const queryClient = useQueryClient();
  return useMutation<MoveTableResponse, Error, MoveTableVariables>({
    mutationFn: async ({ source, input }) => {
      const url =
        'fromTableId' in source
          ? `/tables/${source.fromTableId}/move`
          : `/reservations/${source.reservationId}/move`;
      const response = await api.post(url, input);
      return moveTableResponseSchema.parse(response.data);
    },
    onSettled: async () => {
      await Promise.all([
        refreshTableStatusQueries(queryClient),
        ...[
          [TableQueryKey.Options],
          [TableQueryKey.MoveOptions],
          [ReservationQueryKey.Reservations],
          [OrderQueryKey.Current],
          [OrderQueryKey.Captain],
          [OrderQueryKey.Reservations],
          [KotQueryKey.Queue],
          [QrQueryKey.Floor],
          [QrQueryKey.Queue],
        ].map((queryKey) => queryClient.invalidateQueries({ queryKey })),
      ]);
    },
  });
}
