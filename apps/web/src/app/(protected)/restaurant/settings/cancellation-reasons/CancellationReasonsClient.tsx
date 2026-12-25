'use client';

import { Permission } from '@rms/permissions';
import type { ReactElement } from 'react';

import BillCancellationReasons from '@/containers/RestaurantSettings/BillCancellationReasons';
import usePermissions from '@/hooks/auth/usePermissions';

export default function CancellationReasonsClient(): ReactElement {
  const { can } = usePermissions();
  const canEdit = can(Permission.RESTAURANT_WRITE);

  return (
    <div className="w-full">
      <BillCancellationReasons canEdit={canEdit} />
    </div>
  );
}
