'use client';

import { Permission } from '@rms/permissions';
import { type ReactElement, useEffect, useState } from 'react';

import { useStaffLanguage } from '@/components/StaffPreferences';
import usePermissions from '@/hooks/auth/usePermissions';
import { getApiErrorMessage } from '@/lib/api-error';
import { useFloorBoardThresholds } from '@/services/api/requests/restaurant-settings';
import { useTableBoard } from '@/services/api/requests/tables';

import CaptainAttention from '../CaptainDashboard/CaptainAttention';
import { buildCaptainEvents } from '../CaptainDashboard/mappers';
import { FloorError } from '../FloorBoard/FloorBoardStates';

export default function DashboardAttention(): ReactElement {
  const { can } = usePermissions();
  const t = useStaffLanguage();
  const tables = useTableBoard(can(Permission.FLOOR_READ));
  const thresholds = useFloorBoardThresholds();
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);

  return (
    <section className="px-4 pt-5 pb-4 sm:px-6 xl:px-8">
      <h1 className="mb-4 text-2xl font-semibold tracking-tight">{t('Needs attention')}</h1>
      {tables.isPending ? (
        <p role="status" className="text-sm text-muted-foreground">
          Loading floor activity…
        </p>
      ) : tables.isError && !tables.data ? (
        <FloorError
          message={getApiErrorMessage(tables.error, 'Unable to load floor activity.')}
          onRetry={() => void tables.refetch()}
        />
      ) : (
        <CaptainAttention
          events={buildCaptainEvents(
            tables.data?.data ?? [],
            Math.max(now, tables.dataUpdatedAt),
            thresholds,
          )}
          permissions={{
            canViewOrder: can(Permission.ORDER_READ),
            canStartOrder: can(Permission.ORDER_WRITE),
            canTransitionStatus: can(Permission.TABLE_UPDATE_STATUS),
            canReadReservations: can(Permission.RESERVATION_READ),
          }}
        />
      )}
    </section>
  );
}
