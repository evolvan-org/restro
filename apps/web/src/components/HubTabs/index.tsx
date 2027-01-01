'use client';

import { cn } from 'cn';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { type ReactElement } from 'react';

import {
  activeHubPage,
  NAV_HUBS,
  type NavHubKey,
  visibleHubPages,
} from '@/components/AppSidebar/navigation';
import useNavCounts, {
  ALERT_BADGE_COLOR,
  REVIEW_BADGE_COLOR,
} from '@/components/AppSidebar/useNavCounts';
import { useStaffLanguage } from '@/components/StaffPreferences';
import useFeatures from '@/hooks/auth/useFeatures';
import usePermissions from '@/hooks/auth/usePermissions';

/**
 * The tab bar of a sidebar hub: plain links between the hub's pages (their routes are unchanged).
 * It lists only the pages the role and package allow and renders nothing when fewer than two remain.
 * The page that owns the current route (longest match) is the active tab.
 */
export default function HubTabs({
  hub,
  className,
}: {
  hub: NavHubKey;
  className?: string;
}): ReactElement | null {
  const pathname = usePathname();
  const { can } = usePermissions();
  const { has } = useFeatures();
  const t = useStaffLanguage();
  const countOf = useNavCounts();
  const definition = NAV_HUBS.find(({ key }) => key === hub);
  if (!definition) return null;
  const pages = visibleHubPages(definition, can, has);
  if (pages.length < 2) return null;
  const active = activeHubPage(pathname, pages);

  return (
    <nav
      aria-label={`${t(definition.label)} ${t('sections')}`}
      className={cn(
        'flex gap-6 overflow-x-auto border-b text-sm [scrollbar-width:none]',
        className,
      )}
    >
      {pages.map((page) => {
        const current = page === active;
        const count = countOf(page);
        return (
          <Link
            key={page.href}
            href={page.href}
            aria-current={current ? 'page' : undefined}
            className={cn(
              '-mb-px flex shrink-0 items-center gap-1.5 border-b-2 pt-3 pb-2.5 font-medium whitespace-nowrap outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/50',
              current
                ? 'border-primary font-semibold text-foreground'
                : 'border-transparent text-muted-foreground hover:text-foreground',
            )}
          >
            {t(page.tabLabel ?? page.label)}
            {count > 0 && (
              <span
                className="flex h-[18px] min-w-[18px] items-center justify-center rounded-full px-1.5 text-[10px] font-semibold text-white"
                style={{
                  background:
                    page.badge === 'waste-review' ? REVIEW_BADGE_COLOR : ALERT_BADGE_COLOR,
                }}
              >
                {count}
                <span className="sr-only">
                  {page.badge === 'waste-review' ? ' to review' : ` ${t('Needs attention')}`}
                </span>
              </span>
            )}
          </Link>
        );
      })}
    </nav>
  );
}
