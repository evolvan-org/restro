'use client';

import { CircleHelp, CirclePlay, LifeBuoy, Lightbulb, Map, RotateCcw } from 'lucide-react';
import { useRouter } from 'next/navigation';
import type { ReactElement } from 'react';

import { useProductTour } from '@/components/ProductTour';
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

/** Asks the feature hints to show every tip again (see FeatureHints). */
export const FEATURE_HINTS_RESET_EVENT = 'rms:feature-hints-reset';

/**
 * The "?" menu in the app header: continue or replay the product tour (whole or one section),
 * bring back the feature tips, or contact support.
 */
export default function HelpMenu(): ReactElement {
  const t = useStaffLanguage();
  const router = useRouter();
  const { startTour, hasTour, sections, progress } = useProductTour();

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t('Help and product tour')}
            data-tour="help-menu"
          />
        }
      >
        <CircleHelp aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        {hasTour && (
          <>
            <DropdownMenuGroup>
              <DropdownMenuLabel>{t('Product tour')}</DropdownMenuLabel>
              {progress && (
                <DropdownMenuItem onClick={() => startTour({ resume: true })}>
                  <CirclePlay aria-hidden />
                  <span className="flex-1">{t('Continue the tour')}</span>
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {progress.step}/{progress.total}
                  </span>
                </DropdownMenuItem>
              )}
              <DropdownMenuItem onClick={() => startTour()}>
                <Map aria-hidden />
                {t('Take the full tour')}
              </DropdownMenuItem>
              {sections.map((section) => (
                <DropdownMenuItem
                  key={section.id}
                  onClick={() => startTour({ sections: [section.id] })}
                >
                  <RotateCcw aria-hidden />
                  <span className="flex-1">{t(section.label)}</span>
                  <span className="text-xs text-muted-foreground tabular-nums">
                    ~{section.minutes} {t('min')}
                  </span>
                </DropdownMenuItem>
              ))}
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
          </>
        )}
        <DropdownMenuItem
          onClick={() => window.dispatchEvent(new Event(FEATURE_HINTS_RESET_EVENT))}
        >
          <Lightbulb aria-hidden />
          {t('Show feature tips again')}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => router.push('/support')}>
          <LifeBuoy aria-hidden />
          {t('Contact support')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
