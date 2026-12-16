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
} from 'react';

import { useStaffLanguage } from '@/components/StaffPreferences';
import usePermissions from '@/hooks/auth/usePermissions';
import { useCompleteTour, useProfile } from '@/services/api/requests/profile';

import { buildTourSteps, type TourStepData } from './tour-stops';

/** How long a step waits for its page to render the control it highlights. */
const WAIT_FOR_PAGE_MS = 6000;

type ProductTourContextValue = {
  /** Starts the tour from the first stop (a replay never changes the saved completion). */
  startTour: () => void;
  /** Whether the role has any tour to take. */
  hasTour: boolean;
};

const ProductTourContext = createContext<ProductTourContextValue>({
  startTour: () => undefined,
  hasTour: false,
});

export function useProductTour(): ProductTourContextValue {
  return useContext(ProductTourContext);
}

/**
 * The page-by-page product tour, provided to the app shell. It starts by itself on the user's
 * first visit (their profile has no `tourCompletedAt`) and can be replayed through
 * `useProductTour().startTour`. Moving to a stop on another page opens that page first; each step
 * waits for its control to render and is skipped if it never does. Finishing or closing the tour
 * marks it done for the user on every device; leaving the shell does not.
 */
export default function ProductTourProvider({ children }: { children: ReactNode }): ReactElement {
  const router = useRouter();
  const pathname = usePathname();
  const profile = useProfile();
  const { can } = usePermissions();
  const t = useStaffLanguage();
  const completeTour = useCompleteTour();
  const tourRef = useRef<Driver | null>(null);

  // Read through a ref so re-renders (new function identities) never tear down a running tour.
  const latest = useRef({ can, t, pathname, router, complete: completeTour.mutate });
  useEffect(() => {
    latest.current = { can, t, pathname, router, complete: completeTour.mutate };
  });

  const hasTour = useMemo(() => buildTourSteps(can).length > 0, [can]);

  const startTour = useCallback((): void => {
    const { can: canNow, t: translate } = latest.current;
    const steps = buildTourSteps(canNow, translate, window.innerWidth);
    if (steps.length === 0) return;
    tourRef.current?.destroy();

    // Only the user's own Done / Close / Esc counts as finishing the tour.
    let closedByUser = false;
    const finish = (tour: Driver): void => {
      closedByUser = true;
      tour.destroy();
    };
    // While a step waits for its page, further Next/Back clicks are ignored: queued clicks would
    // otherwise all land once the page renders and skip stops.
    let moving = false;
    /** Opens the target step's page when it differs from the current one, then moves. */
    const move = (tour: Driver, direction: 1 | -1): void => {
      if (moving) return;
      const index = tour.getActiveIndex() ?? 0;
      const target = steps[index + direction];
      if (!target) {
        if (direction === 1) finish(tour);
        return;
      }
      const { href } = (target.data ?? {}) as TourStepData;
      if (href && href !== latest.current.pathname) latest.current.router.push(href);
      moving = true;
      if (direction === 1) tour.moveNext();
      else tour.movePrevious();
    };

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
      onHighlighted: () => {
        moving = false;
      },
      onDestroyStarted: (_element, _step, { driver: active }) => finish(active),
      onDestroyed: () => {
        if (tourRef.current === tour) tourRef.current = null;
        if (closedByUser) latest.current.complete();
      },
    });
    tourRef.current = tour;

    const { href } = (steps[0]?.data ?? {}) as TourStepData;
    if (href && href !== latest.current.pathname) latest.current.router.push(href);
    tour.drive();
  }, []);

  // First visit: start once the shell has painted the controls the first stops highlight.
  const shouldAutoStart = profile.data?.tourCompletedAt === null;
  useEffect(() => {
    if (!shouldAutoStart) return undefined;
    const frame = window.requestAnimationFrame(startTour);
    return () => window.cancelAnimationFrame(frame);
  }, [shouldAutoStart, startTour]);

  // Leaving the shell (logout, a bare route) ends the tour without marking it done.
  useEffect(
    () => () => {
      if (tourRef.current?.isActive()) tourRef.current.destroy();
    },
    [],
  );

  const value = useMemo(() => ({ startTour, hasTour }), [startTour, hasTour]);
  return <ProductTourContext.Provider value={value}>{children}</ProductTourContext.Provider>;
}
