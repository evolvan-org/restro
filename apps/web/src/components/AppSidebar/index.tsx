'use client';

import { Permission } from '@rms/permissions';
import { cn } from 'cn';
import {
  ChefHat,
  ChevronsUpDown,
  ExternalLink,
  GlassWater,
  HandPlatter,
  LifeBuoy,
  LogOut,
  PanelLeft,
  Settings,
  UserRound,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { Fragment, type ReactElement, useEffect, useState } from 'react';

import RestaurantLogo from '@/components/RestaurantLogo';
import { useStaffLanguage } from '@/components/StaffPreferences';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import useFeatures from '@/hooks/auth/useFeatures';
import usePermissions from '@/hooks/auth/usePermissions';
import { formatRoleLabel } from '@/lib/utils';
import { useProfile } from '@/services/api/requests/profile';
import {
  useDispatchSettings,
  useRestaurantLogo,
} from '@/services/api/requests/restaurant-settings';
import { useLogout } from '@/store/hooks/auth';

import { hubForPath, NAV_HUBS, visibleHubPages } from './navigation';
import useNavCounts, { ALERT_BADGE_COLOR, REVIEW_BADGE_COLOR } from './useNavCounts';

const COLLAPSED_STORAGE_KEY = 'rms-sidebar-collapsed';
/** Phones and tablets (below the `xl` desktop breakpoint) start with the sidebar collapsed. */
const COMPACT_SIDEBAR_QUERY = '(max-width: 1279px)';

function readStoredCollapsed(): boolean | null {
  try {
    const stored = window.localStorage.getItem(COLLAPSED_STORAGE_KEY);
    return stored === null ? null : stored === 'true';
  } catch {
    return null;
  }
}

function writeStoredCollapsed(value: boolean): void {
  try {
    window.localStorage.setItem(COLLAPSED_STORAGE_KEY, String(value));
  } catch {
    // Storage can be unavailable (private mode); the toggle still works for this session.
  }
}

/** A nav item is active on its own route and any nested route beneath it. */
function isActiveRoute(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`);
}

/** The Restro logo mark, themed through the sidebar colour tokens so it works in light and dark. */
function BrandMark({ className }: { className?: string }): ReactElement {
  return (
    <svg
      viewBox="0 0 512 512"
      className={cn('size-8 shrink-0', className)}
      role="img"
      aria-label="Restro logo"
    >
      <rect width="512" height="512" rx="112" className="fill-sidebar-primary" />
      <circle cx="256" cy="150" r="22" className="fill-sidebar-primary-foreground" />
      <path d="M108 340a148 148 0 0 1 296 0Z" className="fill-sidebar-primary-foreground" />
      <path
        d="M158 300a100 100 0 0 1 56-80"
        fill="none"
        className="stroke-sidebar-primary"
        strokeWidth="14"
        strokeLinecap="round"
        opacity=".55"
      />
      <rect
        x="84"
        y="360"
        width="344"
        height="30"
        rx="15"
        className="fill-sidebar-primary-foreground"
      />
    </svg>
  );
}

/** The brand lockup, shared by the desktop rail and the mobile drawer. */
function SidebarBrand({
  collapsed,
  onNavigate,
}: {
  collapsed?: boolean;
  onNavigate?: () => void;
}): ReactElement {
  const hasLogo = Boolean(useRestaurantLogo().data?.logo);
  return (
    <Link
      href="/dashboard"
      onClick={onNavigate}
      title="Restaurant Management System"
      className="flex items-center gap-2.5 font-semibold tracking-tight outline-none focus-visible:ring-3 focus-visible:ring-sidebar-ring/50"
    >
      {hasLogo ? (
        <RestaurantLogo className="size-8 shrink-0 rounded object-contain" />
      ) : (
        <BrandMark />
      )}
      {!collapsed && <span className="truncate text-sm font-semibold">Restaurant MS</span>}
    </Link>
  );
}

/**
 * One row per hub, gated by permission and package, with thin dividers between sections. A row links
 * to the first page of its hub the user can open and is active on any of its pages.
 * Shared by the desktop rail and the mobile drawer.
 */
function SidebarNav({
  collapsed,
  onNavigate,
}: {
  collapsed?: boolean;
  onNavigate?: () => void;
}): ReactElement {
  const pathname = usePathname();
  const { can } = usePermissions();
  const { has } = useFeatures();
  const t = useStaffLanguage();
  const countOf = useNavCounts();
  const activeHub = hubForPath(pathname)?.key;

  const rows = NAV_HUBS.map((hub) => ({ hub, pages: visibleHubPages(hub, can, has) })).filter(
    ({ pages }) => pages.length > 0,
  );

  return (
    <nav
      aria-label={t('Primary')}
      className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto px-3 py-2 [scrollbar-width:thin]"
    >
      {rows.map(({ hub, pages }, index) => {
        const { key, label, icon: Icon, dividerAfter } = hub;
        const href = pages[0]!.href;
        const counted = pages.filter((page) => countOf(page) > 0);
        const count = counted.reduce((sum, page) => sum + countOf(page), 0);
        const reviewOnly = counted.length > 0 && counted.every((p) => p.badge === 'waste-review');
        const badgeColor = reviewOnly ? REVIEW_BADGE_COLOR : ALERT_BADGE_COLOR;
        const active = activeHub === key;
        return (
          <Fragment key={key}>
            <Link
              href={href}
              onClick={onNavigate}
              aria-current={active ? 'page' : undefined}
              title={collapsed ? t(label) : undefined}
              className={cn(
                'flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium outline-none transition-colors focus-visible:ring-3 focus-visible:ring-sidebar-ring/50',
                collapsed && 'justify-center px-0',
                active
                  ? 'bg-sidebar-accent font-semibold text-sidebar-accent-foreground'
                  : 'text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground',
              )}
            >
              <span className="relative shrink-0">
                <Icon className="size-5" aria-hidden />
                {count > 0 && collapsed && (
                  <span
                    className="absolute -top-1.5 -right-1.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full px-1 text-[11px] font-bold text-white"
                    style={{ background: badgeColor }}
                    aria-hidden
                  >
                    {count}
                  </span>
                )}
              </span>
              <span className={cn('truncate', collapsed && 'sr-only')}>
                {t(label)}
                {count > 0 && (
                  <span className="sr-only">
                    , {reviewOnly ? `${count} to review` : `${t('Needs attention')}: ${count}`}
                  </span>
                )}
              </span>
              {count > 0 && !collapsed && (
                <span
                  className="ml-auto flex h-[22px] min-w-[22px] items-center justify-center rounded-full px-2 text-[11px] font-semibold text-white"
                  style={{ background: badgeColor }}
                  aria-hidden
                >
                  {count}
                </span>
              )}
            </Link>
            {dividerAfter && index < rows.length - 1 && (
              <div className="mx-1 my-1.5 border-t border-sidebar-border/60" aria-hidden />
            )}
          </Fragment>
        );
      })}
    </nav>
  );
}

const STATION_LINKS = [
  { label: 'Kitchen display', href: '/kitchen', icon: ChefHat },
  { label: 'Bar display', href: '/bar', icon: GlassWater },
] as const;
const DISPATCH_LINK = { label: 'Dispatch', href: '/dispatch', icon: HandPlatter } as const;

/** Up to two initials from a person's name, for the avatar. */
function initialsOf(name: string | undefined): string {
  const words = (name ?? '').trim().split(/\s+/).filter(Boolean);
  const letters = words.length > 1 ? [words[0]![0], words.at(-1)![0]] : [words[0]?.[0]];
  return letters.join('').toUpperCase() || '?';
}

/**
 * The account row: avatar, name and role. It opens a menu (upwards) with the station displays,
 * Profile, Settings, Contact support and Log out. In the collapsed rail only the avatar shows.
 */
function SidebarFooter({
  collapsed,
  onNavigate,
}: {
  collapsed?: boolean;
  onNavigate?: () => void;
}): ReactElement {
  const pathname = usePathname();
  const router = useRouter();
  const logout = useLogout();
  const { can } = usePermissions();
  const profile = useProfile().data;
  const canDispatch = can(Permission.KOT_DISPATCH);
  const dispatch = useDispatchSettings(canDispatch).data;
  const stationLinks = [
    ...(can(Permission.KOT_READ) ? STATION_LINKS : []),
    // Only useful once a station sends its orders there (REST-180).
    ...(canDispatch && (dispatch?.kitchenEnabled || dispatch?.barEnabled) ? [DISPATCH_LINK] : []),
  ];
  const active = isActiveRoute(pathname, '/restaurant/settings');
  const t = useStaffLanguage();
  const support = process.env.NEXT_PUBLIC_SUPPORT_URL?.trim();
  const supportHref = support && /^(https:\/\/|mailto:)/i.test(support) ? support : undefined;
  const name = profile?.name ?? '';
  const accountLabel = name ? `${t('Account')}: ${name}` : t('Account');

  return (
    <div className={cn('shrink-0 border-t border-sidebar-border', collapsed ? 'p-2' : 'px-3 py-2')}>
      <DropdownMenu>
        <DropdownMenuTrigger
          data-tour="nav-stations"
          aria-label={collapsed ? accountLabel : undefined}
          title={collapsed ? name || undefined : undefined}
          className={cn(
            'flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left outline-none transition-colors hover:bg-sidebar-accent focus-visible:ring-3 focus-visible:ring-sidebar-ring/50 data-popup-open:bg-sidebar-accent',
            collapsed && 'justify-center px-0',
            active && 'bg-sidebar-accent',
          )}
        >
          <span
            className="flex size-8 shrink-0 items-center justify-center rounded-full bg-sidebar-primary text-xs font-bold text-sidebar-primary-foreground"
            aria-hidden
          >
            {initialsOf(name)}
          </span>
          {!collapsed && (
            <>
              <span className="min-w-0 flex-1 leading-tight">
                <span className="block truncate text-[13px] font-semibold">{name}</span>
                <span className="block truncate text-xs text-sidebar-foreground/60">
                  {profile?.role ? formatRoleLabel(profile.role) : null}
                </span>
              </span>
              <ChevronsUpDown className="size-4 shrink-0 text-sidebar-foreground/60" aria-hidden />
            </>
          )}
        </DropdownMenuTrigger>
        <DropdownMenuContent side="top" align="start" sideOffset={8} className="w-60 p-1.5">
          {stationLinks.length > 0 && (
            <>
              <DropdownMenuGroup>
                <DropdownMenuLabel className="pt-2 text-[11px] font-semibold uppercase tracking-wider">
                  {t('Station displays')}
                </DropdownMenuLabel>
                {stationLinks.map(({ label, href, icon: Icon }) => (
                  <DropdownMenuItem
                    key={href}
                    onClick={onNavigate}
                    render={
                      // eslint-disable-next-line jsx-a11y/anchor-has-content -- the item's children fill it
                      <a
                        href={href}
                        target="_blank"
                        rel="noopener"
                        aria-label={`${t(label)}, ${t('opens in a new tab')}`}
                      />
                    }
                  >
                    <Icon className="size-[18px] text-muted-foreground" aria-hidden />
                    <span className="flex-1">{t(label)}</span>
                    <ExternalLink className="size-3.5 text-muted-foreground" aria-hidden />
                  </DropdownMenuItem>
                ))}
              </DropdownMenuGroup>
              <DropdownMenuSeparator />
            </>
          )}
          <DropdownMenuItem
            onClick={onNavigate}
            render={<Link href="/restaurant/settings/profile" />}
          >
            <UserRound className="size-[18px] text-muted-foreground" aria-hidden />
            {t('Profile')}
          </DropdownMenuItem>
          <DropdownMenuItem onClick={onNavigate} render={<Link href="/restaurant/settings" />}>
            <Settings className="size-[18px] text-muted-foreground" aria-hidden />
            {t('Settings')}
          </DropdownMenuItem>
          <DropdownMenuItem
            onClick={onNavigate}
            render={
              // eslint-disable-next-line jsx-a11y/anchor-has-content -- the item's children fill it
              <a
                href={supportHref ?? '/support'}
                target={supportHref ? '_blank' : undefined}
                rel={supportHref ? 'noopener noreferrer' : undefined}
              />
            }
          >
            <LifeBuoy className="size-[18px] text-muted-foreground" aria-hidden />
            {t('Contact support')}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            variant="destructive"
            onClick={() => {
              onNavigate?.();
              logout();
              router.replace('/auth/login');
            }}
          >
            <LogOut className="size-[18px]" aria-hidden />
            {t('Log out')}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

/**
 * Persistent left navigation for the app shell. A collapsible icon rail from tablet up (collapsed by
 * default below `xl`; the desktop choice is remembered), and a drawer opened from the header
 * on phones and tablets.
 */
export default function AppSidebar({
  mobileOpen,
  onMobileOpenChange,
}: {
  mobileOpen: boolean;
  onMobileOpenChange: (open: boolean) => void;
}): ReactElement {
  // Start expanded so the server and first client render agree; settle the real state after mount to
  // avoid a hydration mismatch.
  const [collapsed, setCollapsed] = useState(false);

  useEffect(() => {
    const compact = window.matchMedia(COMPACT_SIDEBAR_QUERY);
    const apply = (): void => {
      // Phones and tablets always open with the rail collapsed (the user can still expand it);
      // desktop restores the remembered preference.
      if (compact.matches) {
        setCollapsed(true);
        return;
      }
      setCollapsed(readStoredCollapsed() ?? false);
    };
    apply();
    compact.addEventListener('change', apply);
    return () => compact.removeEventListener('change', apply);
  }, []);

  const toggleCollapsed = (): void => {
    setCollapsed((prev) => {
      const next = !prev;
      // Only a desktop choice is remembered, so a tablet expand never leaks into the default.
      if (!window.matchMedia(COMPACT_SIDEBAR_QUERY).matches) writeStoredCollapsed(next);
      return next;
    });
  };

  return (
    <>
      <aside
        data-collapsed={collapsed}
        className={cn(
          'sticky top-0 hidden h-dvh shrink-0 flex-col self-start border-r border-sidebar-border bg-sidebar text-sidebar-foreground transition-[width] duration-200 md:flex',
          collapsed ? 'md:w-16' : 'md:w-64',
        )}
      >
        <div
          className={cn(
            'flex h-14 shrink-0 items-center px-4',
            collapsed ? 'justify-center px-0' : 'justify-between',
          )}
        >
          {collapsed ? (
            <Button
              variant="ghost"
              size="icon"
              onClick={toggleCollapsed}
              aria-label="Expand sidebar"
              title="Expand sidebar"
              className="group relative size-8 rounded-md p-0 hover:bg-sidebar-accent"
            >
              <BrandMark className="group-hover:hidden" />
              <PanelLeft
                className="hidden size-5 text-sidebar-foreground group-hover:block"
                aria-hidden
              />
            </Button>
          ) : (
            <>
              <SidebarBrand />
              <Button
                variant="ghost"
                size="icon"
                onClick={toggleCollapsed}
                aria-label="Collapse sidebar"
                title="Collapse sidebar"
                className="size-8 text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
              >
                <PanelLeft className="size-5" aria-hidden />
              </Button>
            </>
          )}
        </div>

        <SidebarNav collapsed={collapsed} />

        <SidebarFooter collapsed={collapsed} />
      </aside>

      <Sheet open={mobileOpen} onOpenChange={onMobileOpenChange}>
        <SheetContent
          side="left"
          className="flex w-72 flex-col gap-0 border-sidebar-border bg-sidebar p-0 text-sidebar-foreground"
        >
          <SheetHeader className="h-14 shrink-0 justify-center px-4 pr-12">
            <SheetTitle>
              <SidebarBrand onNavigate={() => onMobileOpenChange(false)} />
            </SheetTitle>
          </SheetHeader>
          <SidebarNav onNavigate={() => onMobileOpenChange(false)} />
          <SidebarFooter onNavigate={() => onMobileOpenChange(false)} />
        </SheetContent>
      </Sheet>
    </>
  );
}
