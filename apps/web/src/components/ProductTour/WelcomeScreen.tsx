'use client';

import { ArrowRight, ChefHat, ClipboardList, Settings } from 'lucide-react';
import type { ReactElement } from 'react';

import RestaurantLogo from '@/components/RestaurantLogo';
import { useStaffLanguage } from '@/components/StaffPreferences';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { formatRoleLabel } from '@/lib/utils';

import { tourPreviewMarkup } from './previews';
import type { TourProgress } from './tour-progress';
import type { TourSection, TourSectionSummary } from './tour-stops';

const SECTION_ICONS: Record<TourSection, ReactElement> = {
  service: <ClipboardList aria-hidden />,
  manage: <ChefHat aria-hidden />,
  settings: <Settings aria-hidden />,
};

/** Static scene markup from previews.ts (no user data). */
const HERO = tourPreviewMarkup('orders');

type WelcomeScreenProps = {
  open: boolean;
  name: string;
  role: string;
  sections: readonly TourSectionSummary[];
  progress: TourProgress | null;
  onStart: (sections?: TourSection[]) => void;
  onResume: () => void;
  onLater: () => void;
  onSkip: () => void;
};

/**
 * The first thing a new user sees: a personal welcome, the parts of the app their role uses (each
 * can be toured on its own, with a time estimate), and a choice to take the full tour, come back
 * later, or skip it for good. A tour left halfway is offered to continue instead.
 */
export default function WelcomeScreen({
  open,
  name,
  role,
  sections,
  progress,
  onStart,
  onResume,
  onLater,
  onSkip,
}: WelcomeScreenProps): ReactElement {
  const t = useStaffLanguage();
  const firstName = name.trim().split(/\s+/)[0] ?? name;
  const minutes = sections.reduce((total, section) => total + section.minutes, 0);

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onLater()}>
      <DialogContent
        showCloseButton={false}
        className="gap-5 overflow-hidden p-0 sm:max-w-lg [&>*]:min-w-0"
      >
        <div className="rms-tour-preview relative m-0 rounded-none" aria-hidden>
          <div dangerouslySetInnerHTML={{ __html: HERO }} />
          <RestaurantLogo className="absolute top-3 left-3 size-10 rounded-lg bg-background object-contain p-1 shadow-sm" />
        </div>

        <div className="flex flex-col gap-5 px-6 pb-6">
          <DialogHeader className="gap-1.5 text-left">
            <DialogTitle className="text-xl font-semibold tracking-tight">
              {t('Welcome to Restro')}, {firstName}
            </DialogTitle>
            <DialogDescription>
              {t(
                'Your floor, kitchen and books in one place. Here’s a short tour made for your role',
              )}
              {' · '}
              <span className="font-medium text-foreground">{formatRoleLabel(role)}</span>
            </DialogDescription>
          </DialogHeader>

          <div className="flex flex-col gap-2">
            {progress ? (
              <Button className="w-full" onClick={onResume}>
                {t('Continue where you left off')} · {progress.step}/{progress.total}
              </Button>
            ) : null}
            <Button
              className="w-full"
              variant={progress ? 'outline' : 'default'}
              onClick={() => onStart()}
            >
              {progress ? t('Start the tour again') : t('Take the full tour')} · ~{minutes}{' '}
              {t('min')}
            </Button>
          </div>

          <div className="flex flex-col gap-2">
            <p className="text-xs font-semibold tracking-wider text-muted-foreground uppercase">
              {t('Or tour just one part')}
            </p>
            {sections.map((section) => (
              <button
                key={section.id}
                type="button"
                onClick={() => onStart([section.id])}
                className="group flex items-center gap-3 rounded-lg border bg-card p-3 text-left transition-colors outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-muted text-foreground [&_svg]:size-4.5">
                  {SECTION_ICONS[section.id]}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold">{t(section.label)}</span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {t(section.description)}
                  </span>
                </span>
                <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                  <span className="max-sm:hidden">
                    {section.stops} {t('stops')} ·{' '}
                  </span>
                  ~{section.minutes} {t('min')}
                </span>
                <ArrowRight
                  className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5"
                  aria-hidden
                />
              </button>
            ))}
          </div>

          <DialogFooter className="flex-row items-center justify-between gap-2 sm:justify-between">
            <Button variant="ghost" size="sm" onClick={onLater}>
              {t('Later')}
            </Button>
            <Button variant="link" size="sm" className="text-muted-foreground" onClick={onSkip}>
              {t('I know my way around')}
            </Button>
          </DialogFooter>
        </div>
      </DialogContent>
    </Dialog>
  );
}
