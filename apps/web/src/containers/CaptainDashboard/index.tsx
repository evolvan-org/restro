'use client';

import type { CaptainOrderView } from '@rms/api-contract';
import { Permission } from '@rms/permissions';
import { cn } from 'cn';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { type ReactElement, useEffect, useState } from 'react';

import { AppHeaderSlot } from '@/components/AppHeader';
import { buildStatusColorMap } from '@/components/FloorTile';
import navigationStyles from '@/components/MobileBottomNavigation/navigation.module.css';
import usePermissions from '@/hooks/auth/usePermissions';
import {
  CAPTAIN_TABS,
  type CaptainTab,
  getCaptainDashboardHref,
  getCaptainDashboardTab,
} from '@/lib/captain-navigation';
import { useCaptainOrders } from '@/services/api/requests/orders';
import { useFloorBoardThresholds } from '@/services/api/requests/restaurant-settings';
import { useTableBoard, useTableOptions } from '@/services/api/requests/tables';

import type { TilePermissions } from '../FloorBoard/FloorSection';
import CaptainAttention from './CaptainAttention';
import CaptainFloor from './CaptainFloor';
import CaptainOrders from './CaptainOrders';
import { buildCaptainEvents } from './mappers';

const TIMER_TICK_MS = 60_000;

function Badge({ value, tone }: { value: number; tone: 'alert' | 'count' }): ReactElement {
  return (
    <span
      className={cn(
        'grid h-5 min-w-5 place-items-center rounded-full px-1.5 text-xs font-bold tabular-nums',
        tone === 'alert' ? 'bg-red-600 text-white' : 'bg-muted text-foreground',
      )}
    >
      {value}
    </span>
  );
}

/**
 * Captain-only dashboard (shown to roles holding the `table:be-captain` eligibility marker): the
 * captain's tables, orders and attention events. The Floor tab also shows unassigned tables that
 * are actively merged with an assigned table.
 */
export default function CaptainDashboard(): ReactElement {
  const { can } = usePermissions();
  const canReadFloor = can(Permission.FLOOR_READ);
  const canViewOrder = can(Permission.ORDER_READ);
  const permissions: TilePermissions = {
    canReserve: can(Permission.RESERVATION_WRITE),
    canEditReservation: can(Permission.RESERVATION_WRITE),
    canViewOrder,
    canStartOrder: can(Permission.ORDER_WRITE),
    canReadBill: can(Permission.BILL_READ),
    canAssignCaptain: can(Permission.TABLE_ASSIGN_CAPTAIN),
    canTransitionStatus: can(Permission.TABLE_UPDATE_STATUS),
    canVoidOrder: can(Permission.ORDER_VOID),
  };

  const searchParams = useSearchParams();
  const tab = getCaptainDashboardTab(searchParams.get('tab'));
  const activeTab = CAPTAIN_TABS.find(({ value }) => value === tab);
  const activeLabel = activeTab?.label;
  const activeTitle = activeTab?.title;
  const [orderView, setOrderView] = useState<CaptainOrderView>('open');
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), TIMER_TICK_MS);
    return () => clearInterval(timer);
  }, []);

  const options = useTableOptions(canReadFloor);
  const tables = useTableBoard(canReadFloor);
  const floorTables = useTableBoard(canReadFloor && tab === 'floor', true);
  // Open orders always load: they feed the Orders count even while another tab is showing.
  const openOrders = useCaptainOrders('open', canViewOrder);
  const closedOrders = useCaptainOrders('closed', canViewOrder && orderView === 'closed');

  useEffect(() => {
    if (!tables.isFetching && !floorTables.isFetching) setNowMs(Date.now());
  }, [tables.isFetching, floorTables.isFetching]);

  const rows = tables.data?.data ?? [];
  const statuses = options.data?.statuses ?? [];
  const thresholds = useFloorBoardThresholds();
  const events = buildCaptainEvents(rows, nowMs, thresholds);
  const latestCounts =
    orderView === 'closed' && closedOrders.data ? closedOrders.data : openOrders.data;
  const openCount = latestCounts?.openCount;
  const closedCount = latestCounts?.closedCount;

  const badgeFor = (value: CaptainTab): ReactElement | null => {
    if (value === 'attention') return <Badge value={events.length} tone="alert" />;
    if (value === 'orders' && openCount !== undefined) {
      return <Badge value={openCount} tone="count" />;
    }
    return null;
  };

  const renderPanel = (): ReactElement => {
    if (tab === 'orders') {
      if (!canViewOrder) return <NoAccess what="orders" />;
      return (
        <CaptainOrders
          view={orderView}
          onViewChange={setOrderView}
          orders={orderView === 'open' ? openOrders : closedOrders}
          openCount={openCount}
          closedCount={closedCount}
          nowMs={nowMs}
          canViewOrder={canViewOrder}
        />
      );
    }
    if (!canReadFloor) return <NoAccess what="your tables" />;
    if (tab === 'attention') {
      return (
        <CaptainAttention
          events={events}
          permissions={{
            canViewOrder,
            canStartOrder: permissions.canStartOrder,
            canTransitionStatus: permissions.canTransitionStatus,
            canReadReservations: can(Permission.RESERVATION_READ),
          }}
        />
      );
    }
    return (
      <CaptainFloor
        tables={floorTables.data?.data ?? []}
        sections={options.data?.sections ?? []}
        statuses={statuses}
        colorMap={buildStatusColorMap(statuses)}
        nowMs={nowMs}
        permissions={permissions}
        isPending={floorTables.isPending || options.isPending}
        error={floorTables.error}
        onRetry={() => void floorTables.refetch()}
      />
    );
  };

  return (
    <div className="flex min-h-[calc(100svh-3.5rem)] flex-col bg-background">
      <AppHeaderSlot>
        {/* Desktop: tabs in the app header (links, so each tab has its own URL). */}
        <nav
          aria-label="Captain dashboard"
          className={cn(navigationStyles.dashboardTabs, 'h-full gap-1')}
        >
          {CAPTAIN_TABS.map(({ value, label }) => {
            if (value === 'attention' && !canReadFloor) return null;
            const active = tab === value;
            return (
              <Link
                key={value}
                href={getCaptainDashboardHref(value)}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  // Shifted 1px down so the active underline sits on the header's bottom border.
                  'relative top-px flex h-full items-center gap-2 border-b-2 px-3.5 text-sm font-semibold transition-colors',
                  active
                    ? 'border-primary text-foreground'
                    : 'border-transparent text-muted-foreground hover:text-foreground',
                )}
              >
                {label}
                {badgeFor(value)}
              </Link>
            );
          })}
        </nav>
        {/* Elsewhere the tabs live in the bottom nav, so the header names the current page. */}
        <h1 className={cn(navigationStyles.dashboardTitle, 'truncate text-[15px] font-semibold')}>
          {activeTitle}
        </h1>
      </AppHeaderSlot>

      <section aria-label={activeLabel} className="flex-1 px-4 pt-3 pb-4 md:px-8 md:pt-5 md:pb-8">
        {renderPanel()}
      </section>
    </div>
  );
}

function NoAccess({ what }: { what: string }): ReactElement {
  return (
    <p className="py-10 text-center text-sm text-muted-foreground">
      You don&apos;t have access to {what}.
    </p>
  );
}
