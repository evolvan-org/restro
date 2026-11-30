'use client';

import { Permission } from '@rms/permissions';
import { cn } from 'cn';
import { LayoutGrid, QrCode, ReceiptText, TriangleAlert, Utensils } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { type ReactElement, useEffect, useState } from 'react';

import { buildCaptainEvents } from '@/containers/CaptainDashboard/mappers';
import usePermissions from '@/hooks/auth/usePermissions';
import {
  CAPTAIN_TABS,
  type CaptainTab,
  getCaptainDashboardHref,
  getCaptainDashboardTab,
} from '@/lib/captain-navigation';
import { useTableBoard } from '@/services/api/requests/tables';

import styles from './navigation.module.css';

const DASHBOARD_ICONS = {
  floor: LayoutGrid,
  orders: ReceiptText,
  attention: TriangleAlert,
};

const DASHBOARD_LINKS = CAPTAIN_TABS.map((tab) => ({
  ...tab,
  href: getCaptainDashboardHref(tab.value),
  icon: DASHBOARD_ICONS[tab.value],
}));

const SERVICE_LINKS = [
  {
    value: 'qr-orders',
    label: 'QR Orders',
    href: '/qr-orders',
    icon: QrCode,
    permission: Permission.QR_ORDER_READ,
  },
  {
    value: 'menu-items',
    label: 'Menu Items',
    href: '/menu/items',
    icon: Utensils,
    permission: Permission.MENU_READ,
  },
] as const;

type NavigationTab = CaptainTab | (typeof SERVICE_LINKS)[number]['value'];

function AttentionBadge(): ReactElement {
  const { can } = usePermissions();
  const { data, isFetching } = useTableBoard(can(Permission.FLOOR_READ));
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!isFetching) setNowMs(Date.now());
  }, [isFetching]);

  return (
    <span className="absolute top-0.5 left-[calc(50%+10px)] grid h-[18px] min-w-[18px] place-items-center rounded-full border-2 border-background bg-red-600 px-1 text-[11px] font-bold text-white">
      {buildCaptainEvents(data?.data ?? [], nowMs).length}
      <span className="sr-only"> events</span>
    </span>
  );
}

function CaptainNavigationLinks({
  activeTab,
  showBadge = false,
}: {
  activeTab?: NavigationTab;
  showBadge?: boolean;
}): ReactElement {
  const { can } = usePermissions();
  const links = [...DASHBOARD_LINKS, ...SERVICE_LINKS.filter(({ permission }) => can(permission))];

  return (
    <nav
      aria-label="Captain navigation"
      className={cn(styles.bottomBar, 'z-30 border-t bg-background')}
    >
      {links.map(({ value, label, href, icon: Icon }) => {
        const active = activeTab === value;
        return (
          <Link
            key={value}
            href={href}
            aria-current={active ? 'page' : undefined}
            className={cn(
              'relative flex min-w-0 flex-1 items-center justify-center rounded-[10px]',
              active ? 'text-foreground' : 'text-muted-foreground',
            )}
          >
            <span
              className={cn(
                'grid h-7 w-12 place-items-center rounded-full',
                active && 'bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900',
              )}
            >
              <Icon className="size-5" aria-hidden />
            </span>
            <span className="sr-only">{label}</span>
            {showBadge && value === 'attention' && <AttentionBadge />}
          </Link>
        );
      })}
    </nav>
  );
}

function DashboardNavigation(): ReactElement {
  const searchParams = useSearchParams();

  return (
    <CaptainNavigationLinks activeTab={getCaptainDashboardTab(searchParams.get('tab'))} showBadge />
  );
}

export default function CaptainBottomNavigation({ pathname }: { pathname: string }): ReactElement {
  if (pathname === '/dashboard') return <DashboardNavigation />;
  const activeTab =
    pathname === '/orders' ? 'orders' : SERVICE_LINKS.find(({ href }) => href === pathname)?.value;
  return <CaptainNavigationLinks activeTab={activeTab} />;
}
