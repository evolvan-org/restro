'use client';

import 'driver.js/dist/driver.css';

import { type Driver, driver } from 'driver.js';
import { usePathname, useRouter } from 'next/navigation';
import {
  createContext,
  type ReactElement,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import { useStaffLanguage } from '@/components/StaffPreferences';
import useFeatures from '@/hooks/auth/useFeatures';
import usePermissions from '@/hooks/auth/usePermissions';
import { useCompleteTour, useProfile } from '@/services/api/requests/profile';

import {
  clearTourProgress,
  isTourPostponed,
  postponeTour,
  readTourProgress,
  saveTourProgress,
  type TourProgress,
} from './tour-progress';
import {
  buildTourSteps,
  type TourSection,
  tourSections,
  type TourSectionSummary,
  type TourStepData,
} from './tour-stops';
import WelcomeScreen from './WelcomeScreen';

/** How long a step waits for its page to render the control it highlights. */
const WAIT_FOR_PAGE_MS = 6000;

export type StartTourOptions = {
  /** Tour only these sections; the full tour when omitted. */
  sections?: TourSection[];
  /** Pick up where the user last left the tour. */
  resume?: boolean;
};

type ProductTourContextValue = {
  startTour: (options?: StartTourOptions) => void;
  /** Whether the role has any tour to take. */
  hasTour: boolean;
  /** The role's tour sections, for the Help menu. */
  sections: readonly TourSectionSummary[];
  /** Where the user left the tour last time, if they didn't finish it. */
  progress: TourProgress | null;
  /** The welcome screen is showing (floating widgets step aside). */
  welcomeOpen: boolean;
};

const ProductTourContext = createContext<ProductTourContextValue>({
  startTour: () => undefined,
  hasTour: false,
  sections: [],
  progress: null,
  welcomeOpen: false,
});

export function useProductTour(): ProductTourContextValue {
  return useContext(ProductTourContext);
}

/** Closes the panel an interactive step opened: Escape for sheets and dialogs, or its button. */
function closePanel(data: TourStepData): void {
  if (!data.panel) return;
  const panel = document.querySelector(data.panel);
  if (!panel) return;
  if (data.close === 'escape' || !data.close) {
    // Key-down only: driver.js closes the tour on Escape key-up.
    panel.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  } else {
    panel.querySelector<HTMLElement>(data.close.button)?.click();
  }
}

const stepData = (step: { data?: unknown } | undefined): TourStepData =>
  (step?.data ?? {}) as TourStepData;

/**
 * The product tour, provided to the app shell. A new user (no `tourCompletedAt`) first sees the
 * welcome screen, which offers the full tour, one section of it, later, or skipping it. The tour
 * then moves page by page; interactive stops let the user click the real control and explain the
 * panel it opens before closing it. Finishing or closing the tour marks it done for the user on
 * every device; where they stopped is kept on this device so they can continue from the Help menu.
 */
export default function ProductTourProvider({ children }: { children: ReactNode }): ReactElement {
  const router = useRouter();
  const pathname = usePathname();
  const profile = useProfile();
  const { can } = usePermissions();
  const { has } = useFeatures();
  const t = useStaffLanguage();
  const completeTour = useCompleteTour();
  const tourRef = useRef<Driver | null>(null);
  const userId = profile.data?.id;

  const [running, setRunning] = useState(false);
  const [postponed, setPostponed] = useState(true);
  const [progress, setProgress] = useState<TourProgress | null>(null);
  const [viewportWidth, setViewportWidth] = useState<number | undefined>(undefined);

  // Read through a ref so re-renders (new function identities) never tear down a running tour.
  const latest = useRef({ can, has, t, pathname, router, userId, complete: completeTour.mutate });
  useEffect(() => {
    latest.current = { can, has, t, pathname, router, userId, complete: completeTour.mutate };
  });

  useEffect(() => {
    setViewportWidth(window.innerWidth);
    if (!userId) return;
    setPostponed(isTourPostponed(userId));
    setProgress(readTourProgress(userId));
  }, [userId]);

  const sections = useMemo(() => tourSections(can, has, viewportWidth), [can, has, viewportWidth]);
  const hasTour = sections.length > 0;

  const startTour = useCallback((options: StartTourOptions = {}): void => {
    const { can: canNow, has: hasNow, t: translate, userId: user } = latest.current;
    const saved = options.resume && user ? readTourProgress(user) : null;
    const chosen = saved ? (saved.sections ?? undefined) : options.sections;
    const steps = buildTourSteps(canNow, hasNow, translate, {
      sections: chosen,
      viewportWidth: window.innerWidth,
    });
    if (steps.length === 0) return;
    tourRef.current?.destroy();

    const startIndex = saved
      ? Math.max(
          0,
          steps.findIndex(
            (step) => stepData(step).stopId === saved.stopId && stepData(step).kind !== 'panel',
          ),
        )
      : 0;

    // Only the user's own Done / Close / Esc counts as ending the tour.
    let endedBy: 'done' | 'closed' | null = null;
    const finish = (tour: Driver, reason: 'done' | 'closed'): void => {
      endedBy = reason;
      const current = stepData(steps[tour.getActiveIndex() ?? -1]);
      if (current.kind === 'panel') closePanel(current);
      tour.destroy();
    };
    // While a step waits for its page, more Next/Back clicks are ignored: queued clicks would
    // otherwise all land once the page renders and skip stops.
    let moving = false;
    const open = (href: string | undefined): void => {
      if (href && href !== latest.current.pathname) latest.current.router.push(href);
    };
    /** Moves one stop, opening its page first; interactive stops skip or close their panel. */
    const move = (tour: Driver, direction: 1 | -1): void => {
      if (moving) return;
      const index = tour.getActiveIndex() ?? 0;
      const current = stepData(steps[index]);
      let target = index + direction;
      if (current.kind === 'panel') closePanel(current);
      // "Skip" on a click-it step jumps over the panel it would have opened.
      if (current.kind === 'action' && direction === 1) target = index + 2;
      // Going back onto a closed panel lands on its click-it step instead.
      if (direction === -1 && stepData(steps[target]).kind === 'panel') target -= 1;
      if (target >= steps.length) {
        finish(tour, 'done');
        return;
      }
      if (target < 0) return;
      open(stepData(steps[target]).href);
      moving = true;
      tour.moveTo(target);
    };

    // On a click-it step, clicking the real control opens its panel and moves to the step that
    // explains it. (driver.js's own advanceOn goes through the Next handler, which means Skip here.)
    let stopListening: (() => void) | null = null;
    const listenForAction = (tour: Driver, element: Element | undefined): void => {
      stopListening?.();
      stopListening = null;
      const index = tour.getActiveIndex() ?? -1;
      if (!element || stepData(steps[index]).kind !== 'action') return;
      const onClick = (): void => {
        stopListening?.();
        stopListening = null;
        moving = true;
        tour.moveTo(index + 1);
      };
      element.addEventListener('click', onClick);
      stopListening = () => element.removeEventListener('click', onClick);
    };

    const chosenSections = chosen ? [...chosen] : null;
    const tour = driver({
      steps,
      showProgress: true,
      progressText: translate('{{current}} of {{total}}'),
      nextBtnText: translate('Next'),
      prevBtnText: translate('Back'),
      doneBtnText: translate('Done'),
      closeBtnLabel: translate('Skip tour'),
      allowClose: true,
      // A stray click on the page shouldn't end the tour.
      overlayClickBehavior: 'none',
      popoverClass: 'rms-tour',
      waitForElement: WAIT_FOR_PAGE_MS,
      skipMissingElement: true,
      onNextClick: (_element, _step, { driver: active }) => move(active, 1),
      onPrevClick: (_element, _step, { driver: active }) => move(active, -1),
      onHighlighted: (element, step, { driver: active }) => {
        moving = false;
        listenForAction(active, element);
        const data = stepData(step);
        const user = latest.current.userId;
        if (!user || data.kind === 'panel') return;
        const saved: TourProgress = {
          sections: chosenSections,
          stopId: data.stopId,
          step: (active.getActiveIndex() ?? 0) + 1,
          total: steps.length,
        };
        saveTourProgress(user, saved);
      },
      onDestroyStarted: (_element, _step, { driver: active }) => finish(active, 'closed'),
      onDestroyed: () => {
        stopListening?.();
        if (tourRef.current === tour) tourRef.current = null;
        setRunning(false);
        const user = latest.current.userId;
        if (!endedBy || !user) return;
        if (endedBy === 'done') clearTourProgress(user);
        setProgress(readTourProgress(user));
        latest.current.complete();
      },
    });
    tourRef.current = tour;
    setRunning(true);
    open(stepData(steps[startIndex]).href);
    tour.drive(startIndex);
  }, []);

  // Leaving the shell (logout, a bare route) ends the tour without marking it done.
  useEffect(
    () => () => {
      if (tourRef.current?.isActive()) tourRef.current.destroy();
    },
    [],
  );

  const offerWelcome = profile.data?.tourCompletedAt === null && hasTour && !postponed && !running;

  const later = (): void => {
    if (userId) postponeTour(userId);
    setPostponed(true);
  };
  const skip = (): void => {
    setPostponed(true);
    completeTour.mutate();
  };

  const value = useMemo(
    () => ({ startTour, hasTour, sections, progress, welcomeOpen: offerWelcome }),
    [startTour, hasTour, sections, progress, offerWelcome],
  );
  return (
    <ProductTourContext.Provider value={value}>
      {children}
      {profile.data && (
        <WelcomeScreen
          open={offerWelcome}
          name={profile.data.name}
          role={profile.data.role}
          sections={sections}
          progress={progress}
          onStart={(only) => startTour({ sections: only })}
          onResume={() => startTour({ resume: true })}
          onLater={later}
          onSkip={skip}
        />
      )}
    </ProductTourContext.Provider>
  );
}
