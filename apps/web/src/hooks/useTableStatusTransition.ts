'use client';

import { getTableStatusTransition, type RestaurantTable } from '@rms/api-contract';

import type { StatusChange } from '@/components/TableStatusDialog';
import { useTransitionTableStatus } from '@/services/api/requests/tables';
import { useShowSidePane } from '@/store/hooks/sidepane';
import { SidePaneType } from '@/store/types/sidepane';

export default function useTableStatusTransition() {
  const showSidePane = useShowSidePane();
  const { mutateAsync, isPending } = useTransitionTableStatus();

  return {
    isPending,
    async request(
      table: RestaurantTable,
      change: StatusChange,
      askReason: (change: StatusChange) => void,
    ) {
      const transition = getTableStatusTransition(table.currentStatus.code, change.toCode);
      if (transition === 'RESERVATION' || transition === 'WALK_IN') {
        showSidePane(
          transition === 'RESERVATION' ? SidePaneType.ReservationForm : SidePaneType.WalkInForm,
          { table },
        );
      } else if (transition === 'DIRECT') {
        await mutateAsync({ id: table.id, input: { statusCode: change.toCode } });
      } else {
        askReason(change);
      }
    },
  };
}
