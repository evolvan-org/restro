'use client';

import 'driver.js/dist/driver.css';

import { driver } from 'driver.js';
import { useEffect, useRef } from 'react';

import { useStaffLanguage } from '@/components/StaffPreferences';
import usePermissions from '@/hooks/auth/usePermissions';
import { useCompleteTour, useProfile } from '@/services/api/requests/profile';

import { buildTourSteps } from './tour-steps';

/** Matches the sidebar's `md:flex`: below it the sidebar is a drawer with nothing to highlight. */
const WIDE_LAYOUT_QUERY = '(min-width: 768px)';

/**
 * The one-time welcome tour, mounted in the app shell. It starts on the user's first visit (their
 * profile has no `tourCompletedAt`) and is marked done when they finish or close it, so it never
 * shows again on any device. Its stops follow what the role sees in the sidebar.
 */
export default function WelcomeTour(): null {
  const profile = useProfile();
  const { can } = usePermissions();
  const t = useStaffLanguage();
  const completeTour = useCompleteTour();
  const shouldStart = profile.data?.tourCompletedAt === null;

  // Read through a ref so a re-render (new function identities) never tears down a running tour.
  const latest = useRef({ can, t, complete: completeTour.mutate });
  useEffect(() => {
    latest.current = { can, t, complete: completeTour.mutate };
  });

  useEffect(() => {
    if (!shouldStart) return undefined;
    const { can: canNow, t: translate } = latest.current;
    const steps = buildTourSteps(canNow, window.matchMedia(WIDE_LAYOUT_QUERY).matches, translate);
    if (steps.length === 0) return undefined;

    // Only a user's own Done / Close / Esc counts; unmounting the shell must not mark it done.
    let closedByUser = false;
    const tour = driver({
      steps,
      showProgress: true,
      progressText: translate('{{current}} of {{total}}'),
      nextBtnText: translate('Next'),
      prevBtnText: translate('Back'),
      doneBtnText: translate('Done'),
      closeBtnLabel: translate('Skip tour'),
      allowClose: true,
      // A stray click on the page shouldn't dismiss the tour for good.
      overlayClickBehavior: 'none',
      popoverClass: 'rms-tour',
      onDestroyStarted: () => {
        closedByUser = true;
        tour.destroy();
      },
      onDestroyed: () => {
        if (closedByUser) latest.current.complete();
      },
    });
    // Start after paint so the sidebar items it highlights are laid out.
    const frame = window.requestAnimationFrame(() => tour.drive());

    return () => {
      window.cancelAnimationFrame(frame);
      if (tour.isActive()) tour.destroy();
    };
  }, [shouldStart]);

  return null;
}
