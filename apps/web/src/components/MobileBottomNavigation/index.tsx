'use client';

import { isRole, Permission, Role } from '@rms/permissions';
import { cn } from 'cn';
import {
  CalendarCheck,
  ChefHat,
  ClipboardList,
  LayoutDashboard,
  LayoutGrid,
  QrCode,
  Receipt,
  TriangleAlert,
  User,
  Wine,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { type ReactElement, useEffect, useState } from 'react';

import { useStaffLanguage } from '@/components/StaffPreferences';
import { buildCaptainEvents } from '@/containers/CaptainDashboard/mappers';
import useFeatures from '@/hooks/auth/useFeatures';
import usePermissions from '@/hooks/auth/usePermissions';
import { getCaptainDashboardHref, getCaptainDashboardTab } from '@/lib/captain-navigation';
import { getRouteFeature, getRoutePermissions } from '@/lib/route-access';
import { useProfile } from '@/services/api/requests/profile';
import { useFloorBoardThresholds } from '@/services/api/requests/restaurant-settings';
import { useTableBoard } from '@/services/api/requests/tables';

import styles from './navigation.module.css';

const HOME = { label: 'Home', href: '/dashboard', icon: LayoutDashboard };
const ORDERS = { label: 'Orders', href: '/orders', icon: ClipboardList };
const PROFILE = { label: 'Profile', href: '/profile', icon: User };
const ROLE_SHORTCUTS = {
  [Role.OWNER]: { label: 'Billing', href: '/billing', icon: Receipt },
  [Role.MANAGER]: { label: 'Billing', href: '/billing', icon: Receipt },
  [Role.CAPTAIN]: { label: 'QR orders', href: '/qr-orders', icon: QrCode },
  [Role.RECEPTION]: { label: 'Reservations', href: '/reservations', icon: CalendarCheck },
  [Role.KITCHEN_STAFF]: { label: 'Kitchen display', href: '/kitchen', icon: ChefHat },
  [Role.BAR_STAFF]: { label: 'Bar display', href: '/bar', icon: Wine },
} satisfies Record<Role, typeof HOME>;

function matchesPath(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(href + '/');
}

function AttentionBadge(): ReactElement {
  const { can } = usePermissions();
  const { data, isFetching } = useTableBoard(can(Permission.FLOOR_READ));
  const thresholds = useFloorBoardThresholds();
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!isFetching) setNowMs(Date.now());
  }, [isFetching]);

  return (
    <span
      id="mobile-attention-count"
      className="absolute top-0.5 left-[calc(50%+10px)] grid h-[18px] min-w-[18px] place-items-center rounded-full border-2 border-background bg-red-600 px-1 text-[11px] font-bold text-white"
    >
      {buildCaptainEvents(data?.data ?? [], nowMs, thresholds).length}
      <span className="sr-only"> events</span>
    </span>
  );
}

export default function MobileBottomNavigation(): ReactElement {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { data: profile } = useProfile();
  const { can, canAny } = usePermissions();
  const { has } = useFeatures();
  const t = useStaffLanguage();
  const captain = can(Permission.TABLE_BE_CAPTAIN);
  const captainDashboard = captain && can(Permission.DASHBOARD_READ);
  const canReadFloor = can(Permission.FLOOR_READ);
  const activeView =
    pathname === '/dashboard' ? getCaptainDashboardTab(searchParams.get('tab')) : null;
  const attentionActive = canReadFloor && activeView === 'attention';

  // Use the system role for shortcut priority and the user's effective grants for access.
  const role = profile?.role;
  const shortcut = captain
    ? ROLE_SHORTCUTS[Role.CAPTAIN]
    : isRole(role)
      ? ROLE_SHORTCUTS[role]
      : undefined;
  const tabs = [
    {
      ...HOME,
      ...(captain && { label: 'Floor', icon: LayoutGrid }),
      active: captain ? activeView === 'floor' : pathname === HOME.href && !attentionActive,
      allowed: !captain || canReadFloor,
    },
    {
      ...ORDERS,
      href: captainDashboard ? getCaptainDashboardHref('orders') : ORDERS.href,
      active: matchesPath(pathname, ORDERS.href) || (captainDashboard && activeView === 'orders'),
      allowed: can(Permission.ORDER_READ),
    },
    ...(shortcut ? [{ ...shortcut, active: matchesPath(pathname, shortcut.href) }] : []),
    ...(canReadFloor
      ? [
          {
            label: 'Needs attention',
            href: getCaptainDashboardHref('attention'),
            icon: TriangleAlert,
            active: attentionActive,
          },
        ]
      : []),
  ].filter((tab) => {
    const path = tab.href.split('?')[0] ?? tab.href;
    const required = getRoutePermissions(path);
    const feature = getRouteFeature(path);
    return (
      (!('allowed' in tab) || tab.allowed) &&
      (!required || canAny(required)) &&
      (!feature || has(feature))
    );
  });

  return (
    <nav aria-label={t('Primary')} className={cn(styles.bottomBar, 'z-30 border-t bg-background')}>
      {(tabs.length ? tabs : [{ ...PROFILE, active: pathname === PROFILE.href }]).map(
        ({ label, href, icon: Icon, active }) => (
          <Link
            key={href}
            href={href}
            aria-label={t(label)}
            aria-current={active ? 'page' : undefined}
            aria-describedby={
              label === 'Needs attention' && pathname === '/dashboard'
                ? 'mobile-attention-count'
                : undefined
            }
            title={t(label)}
            className={cn(
              'relative flex min-w-0 flex-1 items-center justify-center rounded-[10px]',
              active ? 'text-foreground' : 'text-muted-foreground',
            )}
          >
            <span
              className={cn(
                'grid h-7 w-12 place-items-center rounded-full',
                active && 'bg-primary text-primary-foreground',
              )}
            >
              <Icon className="size-5" aria-hidden />
            </span>
            {label === 'Needs attention' && pathname === '/dashboard' && <AttentionBadge />}
          </Link>
        ),
      )}
    </nav>
  );
}
