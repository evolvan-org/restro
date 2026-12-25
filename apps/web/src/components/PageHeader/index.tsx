'use client';

import { cn } from 'cn';
import { ChevronLeft } from 'lucide-react';
import Link from 'next/link';
import type { ReactElement, ReactNode } from 'react';

import { AppHeaderSlot } from '@/components/AppHeader';
import { Button, buttonVariants } from '@/components/ui/button';

export type PageHeaderBack = { label: string } & ({ href: string } | { onClick: () => void });

export interface PageHeaderProps {
  title: ReactNode;
  /** Short muted text beside the title (counts, status), hidden on phones. */
  meta?: ReactNode;
  /** Buttons at `size="sm"`; secondary ones `variant="outline"`, labels in `max-lg:sr-only`. */
  actions?: ReactNode;
  /** A back button before the title, for detail pages and step flows. */
  back?: PageHeaderBack;
  /** Sets `data-tour` on the `<h1>`, for product tour anchors. */
  titleTourId?: string;
}

/**
 * The page's title, meta and actions, rendered into the sticky app header (as on Menu items), so
 * they stay on screen while the page scrolls. Mount exactly one per page.
 */
export function PageHeader({
  title,
  meta,
  actions,
  back,
  titleTourId,
}: PageHeaderProps): ReactElement {
  return (
    <AppHeaderSlot>
      {back &&
        ('href' in back ? (
          <Link
            href={back.href}
            aria-label={back.label}
            className={cn(buttonVariants({ variant: 'ghost', size: 'icon-sm' }), 'shrink-0')}
          >
            <ChevronLeft aria-hidden />
          </Link>
        ) : (
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="shrink-0"
            aria-label={back.label}
            onClick={back.onClick}
          >
            <ChevronLeft aria-hidden />
          </Button>
        ))}
      <h1 className="shrink-0 text-[15px] font-semibold" data-tour={titleTourId}>
        {title}
      </h1>
      {meta !== undefined && meta !== null && meta !== false && (
        <span className="hidden truncate text-sm text-muted-foreground sm:inline">{meta}</span>
      )}
      {actions && <div className="ml-auto flex shrink-0 items-center gap-2">{actions}</div>}
    </AppHeaderSlot>
  );
}

/**
 * Search, filters and tabs, pinned directly under the app header and bleeding to the page edges.
 * Sit it inside a container with `px-4 sm:px-6`. With `tabs` (a hub's `HubTabs`) the tabs sit as
 * their own full-width row above the controls, and `controlsClassName` lays out the controls row.
 */
export function PageToolbar({
  tabs,
  children,
  className,
  controlsClassName,
}: {
  tabs?: ReactNode;
  children?: ReactNode;
  className?: string;
  controlsClassName?: string;
}): ReactElement {
  if (!tabs) {
    return (
      <div
        className={cn(
          'sticky top-14 z-10 -mx-4 flex flex-wrap items-center gap-2.5 border-b bg-background px-4 py-3 sm:-mx-6 sm:px-6',
          className,
        )}
      >
        {children}
      </div>
    );
  }
  // The tabs draw their own bottom rule, so the toolbar adds one only under a controls row.
  return (
    <div
      className={cn(
        'sticky top-14 z-10 -mx-4 bg-background px-4 sm:-mx-6 sm:px-6',
        children && 'border-b',
        className,
      )}
    >
      {tabs}
      {children && (
        <div className={cn('flex flex-wrap items-center gap-2.5 py-3', controlsClassName)}>
          {children}
        </div>
      )}
    </div>
  );
}
