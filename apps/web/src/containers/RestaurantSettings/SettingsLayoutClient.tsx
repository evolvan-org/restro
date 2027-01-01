'use client';

import { cn } from 'cn';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { type ReactElement, type ReactNode, useState } from 'react';

import {
  findSettingsItem,
  SETTINGS_PATH,
  visibleSettingsGroups,
} from '@/app/(protected)/restaurant/settings/settings-nav';
import { PageHeader } from '@/components/PageHeader';
import useFeatures from '@/hooks/auth/useFeatures';
import usePermissions from '@/hooks/auth/usePermissions';

import { SettingsHeaderActionsContext } from './SettingsHeader';

export default function SettingsLayoutClient({ children }: { children: ReactNode }): ReactElement {
  const pathname = usePathname();
  const { can } = usePermissions();
  const { has } = useFeatures();
  const [actionsEl, setActionsEl] = useState<HTMLElement | null>(null);
  const isIndex = pathname === SETTINGS_PATH;
  const segment = pathname.slice(SETTINGS_PATH.length + 1).split('/')[0] ?? '';
  const group = visibleSettingsGroups(can, has).find(({ items }) =>
    items.some((item) => item.segment === segment),
  );

  return (
    <SettingsHeaderActionsContext.Provider value={actionsEl}>
      {/* The one header for every settings page; pages add actions through SettingsHeaderActions. */}
      <PageHeader
        title={isIndex ? 'Settings' : (findSettingsItem(segment)?.label ?? 'Settings')}
        meta={isIndex ? undefined : 'Settings'}
        back={isIndex ? undefined : { href: SETTINGS_PATH, label: 'Back to Settings' }}
        actions={<div ref={setActionsEl} className="flex items-center gap-2" />}
      />
      <div className="min-w-0 px-4 py-6 sm:px-6">
        {group && group.items.length > 1 && (
          <nav
            aria-label={group.label}
            className="mb-6 flex gap-6 overflow-x-auto border-b text-sm [scrollbar-width:none]"
          >
            {group.items.map((item) => {
              const current = item.segment === segment;
              return (
                <Link
                  key={item.segment}
                  href={`${SETTINGS_PATH}/${item.segment}`}
                  aria-current={current ? 'page' : undefined}
                  className={cn(
                    '-mb-px flex shrink-0 items-center gap-1.5 border-b-2 pt-3 pb-2.5 font-medium whitespace-nowrap outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/50',
                    current
                      ? 'border-primary font-semibold text-foreground'
                      : 'border-transparent text-muted-foreground hover:text-foreground',
                  )}
                >
                  {item.label}
                </Link>
              );
            })}
          </nav>
        )}
        {children}
      </div>
    </SettingsHeaderActionsContext.Provider>
  );
}
