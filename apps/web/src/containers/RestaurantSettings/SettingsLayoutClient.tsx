'use client';

import { cn } from 'cn';
import { ArrowLeft, ChevronRight, UserRound } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { type ReactElement, type ReactNode, useState } from 'react';

import {
  SETTINGS_NAV_GROUPS,
  SETTINGS_PATH,
  type SettingsNavItem,
} from '@/app/(protected)/restaurant/settings/settings-nav';
import { PageHeader } from '@/components/PageHeader';
import { STICKY_RAIL_MD } from '@/components/PageHeader/classes';
import useFeatures from '@/hooks/auth/useFeatures';
import usePermissions from '@/hooks/auth/usePermissions';
import { formatRoleLabel } from '@/lib/utils';
import { useProfile } from '@/services/api/requests/profile';

import { SettingsHeaderActionsContext } from './SettingsHeader';

export default function SettingsLayoutClient({ children }: { children: ReactNode }): ReactElement {
  const pathname = usePathname();
  const { can } = usePermissions();
  const { has } = useFeatures();
  const { data: profile } = useProfile();
  const [actionsEl, setActionsEl] = useState<HTMLElement | null>(null);
  const isIndex = pathname === SETTINGS_PATH;
  const segment = pathname.slice(SETTINGS_PATH.length + 1).split('/')[0] || 'profile';
  const isVisible = (item: SettingsNavItem): boolean =>
    (!item.permission || can(item.permission)) && (!item.feature || has(item.feature));
  const groups = SETTINGS_NAV_GROUPS.map((group) => ({
    ...group,
    items: group.items.flatMap((item) => {
      const tabs = item.tabs?.filter(isVisible);
      const destination = tabs ? tabs[0] : item;
      if (!destination || !isVisible(destination)) return [];
      return [{ ...item, tabs, destination: destination.segment }];
    }),
  })).filter((group) => group.items.length > 0);
  const activeItem = groups
    .flatMap((group) => group.items)
    .find((item) =>
      item.tabs ? item.tabs.some((tab) => tab.segment === segment) : item.segment === segment,
    );
  const activeLabel = isIndex
    ? undefined
    : (activeItem?.tabs?.find((tab) => tab.segment === segment)?.label ?? activeItem?.label);

  return (
    <SettingsHeaderActionsContext.Provider value={actionsEl}>
      <div className="flex w-full flex-col md:min-h-[calc(100svh-3.5rem)] md:flex-row">
        {/* The one header for every settings page; pages add actions through SettingsHeaderActions. */}
        <PageHeader
          title="Settings"
          meta={activeLabel}
          actions={<div ref={setActionsEl} className="flex items-center gap-2" />}
        />
        <aside
          className={cn(
            'w-full shrink-0 px-4 py-6 md:block md:w-48 md:border-r lg:w-56 lg:px-5',
            STICKY_RAIL_MD,
            !isIndex && 'hidden',
          )}
          aria-label="Settings navigation"
        >
          {profile && (
            <div className="mb-5 flex items-center gap-3 rounded-lg border p-3 md:hidden">
              <UserRound className="size-9 rounded-full bg-muted p-2" aria-hidden />
              <div className="min-w-0">
                <p className="truncate text-sm font-medium">{profile.name}</p>
                <p className="truncate text-xs text-muted-foreground">{profile.email}</p>
                <p className="truncate text-xs text-muted-foreground">
                  {formatRoleLabel(profile.role)}
                </p>
              </div>
            </div>
          )}
          <nav className="space-y-5" aria-label="Settings sections" data-tour="settings-nav">
            {groups.map((group) => (
              <div key={group.label}>
                <h2 className="mb-1 px-2 text-xs font-medium text-muted-foreground">
                  {group.label}
                </h2>
                <div className="divide-y overflow-hidden rounded-md border md:divide-y-0 md:border-0">
                  {group.items.map((item) => {
                    const active = item === activeItem;
                    return (
                      <Link
                        key={item.segment}
                        href={`${SETTINGS_PATH}/${item.destination}`}
                        aria-current={active && !isIndex ? 'page' : undefined}
                        className={cn(
                          'flex min-h-11 items-center justify-between px-3 py-2 text-sm font-medium hover:bg-muted md:min-h-0 md:rounded-md md:px-2',
                          active && 'md:bg-primary/10 md:text-primary',
                        )}
                      >
                        {item.label}
                        <ChevronRight
                          className="size-4 text-muted-foreground md:hidden"
                          aria-hidden
                        />
                      </Link>
                    );
                  })}
                </div>
              </div>
            ))}
          </nav>
        </aside>

        <div
          className={cn('min-w-0 flex-1 px-4 py-6 sm:px-6 lg:px-8', isIndex && 'hidden md:block')}
        >
          <Link
            href={SETTINGS_PATH}
            className="mb-5 inline-flex min-h-10 items-center gap-2 text-sm font-medium text-muted-foreground md:hidden"
          >
            <ArrowLeft className="size-4" aria-hidden />
            Settings
          </Link>
          {activeItem?.tabs && (
            <div className="mb-6">
              <nav aria-label={activeItem.label} className="flex flex-wrap gap-x-4 border-b">
                {activeItem.tabs.map((tab) => (
                  <Link
                    key={tab.segment}
                    href={`${SETTINGS_PATH}/${tab.segment}`}
                    aria-current={tab.segment === segment ? 'page' : undefined}
                    className={cn(
                      'border-b-2 px-1 pb-2 text-sm font-medium',
                      tab.segment === segment
                        ? 'border-primary text-foreground'
                        : 'border-transparent text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {tab.label}
                  </Link>
                ))}
              </nav>
            </div>
          )}
          {children}
        </div>
      </div>
    </SettingsHeaderActionsContext.Provider>
  );
}
