'use client';

import 'driver.js/dist/hints.css';

import { type DriverHint, type Hints, hints } from 'driver.js/hints';
import { usePathname } from 'next/navigation';
import { useEffect, useRef } from 'react';

import { FEATURE_HINTS_RESET_EVENT } from '@/components/HelpMenu';
import { useStaffLanguage } from '@/components/StaffPreferences';
import useFeatures from '@/hooks/auth/useFeatures';
import usePermissions from '@/hooks/auth/usePermissions';
import { useProfile } from '@/services/api/requests/profile';

import {
  type FeatureHint,
  readDismissedHints,
  visibleFeatureHints,
  writeDismissedHints,
} from './feature-hints';

/** Pages render after navigation; place the dots once they have (and again for slow pages). */
const PLACE_AFTER_MS = [400, 1800];

/**
 * Pulsing tips on features the user hasn't tried yet, after they've seen the product tour. A tip
 * goes away for good once it's read ("Got it") or its feature is clicked, and comes back from the
 * Help menu. driver.js hides the dots while a tour runs.
 */
export default function FeatureHints(): null {
  const pathname = usePathname();
  const { can } = usePermissions();
  const { has } = useFeatures();
  const t = useStaffLanguage();
  const profile = useProfile();
  const userId = profile.data?.id;
  const active = Boolean(userId) && profile.data?.tourCompletedAt != null;

  const latest = useRef({ can, has, t });
  useEffect(() => {
    latest.current = { can, has, t };
  });
  const apiRef = useRef<Hints | null>(null);
  const dismissedRef = useRef<Set<string>>(new Set());
  const visibleRef = useRef<FeatureHint[]>([]);

  /** Rebuilds the dots for the tips that still apply and whose control is on this page. */
  const place = useRef((): void => undefined);
  place.current = (): void => {
    const api = apiRef.current;
    if (!api) return;
    const { can: canNow, has: hasNow, t: translate } = latest.current;
    const visible = visibleFeatureHints(canNow, hasNow, dismissedRef.current).filter((hint) =>
      document.querySelector(`[data-tour="${hint.anchor}"]`),
    );
    visibleRef.current = visible;
    api.setHints(
      visible.map((hint): DriverHint => ({
        id: hint.id,
        element: `[data-tour="${hint.anchor}"]`,
        beacon: { side: 'right', align: 'start' },
        popover: { title: translate(hint.title), description: translate(hint.description) },
      })),
    );
  };

  useEffect(() => {
    if (!active || !userId) return undefined;
    dismissedRef.current = readDismissedHints(userId);
    const dismiss = (id: string): void => {
      dismissedRef.current.add(id);
      writeDismissedHints(userId, dismissedRef.current);
    };
    const api = hints({
      popoverClass: 'rms-tour',
      buttonText: latest.current.t('Got it'),
      beacon: { className: 'rms-hint' },
      onDismiss: (_element, hint) => {
        if (hint.id) dismiss(String(hint.id));
      },
    });
    apiRef.current = api;
    api.show();
    place.current();

    // Using the feature counts as having seen its tip.
    const onClick = (event: MouseEvent): void => {
      const target = event.target as Element | null;
      for (const hint of visibleRef.current) {
        if (target?.closest(`[data-tour="${hint.anchor}"]`)) api.dismiss(hint.id);
      }
    };
    const onReset = (): void => {
      dismissedRef.current = new Set();
      writeDismissedHints(userId, dismissedRef.current);
      api.restoreAll();
      place.current();
    };
    document.addEventListener('click', onClick, true);
    window.addEventListener(FEATURE_HINTS_RESET_EVENT, onReset);
    return () => {
      document.removeEventListener('click', onClick, true);
      window.removeEventListener(FEATURE_HINTS_RESET_EVENT, onReset);
      api.hide();
      apiRef.current = null;
    };
  }, [active, userId]);

  useEffect(() => {
    if (!active) return undefined;
    const timers = PLACE_AFTER_MS.map((ms) => window.setTimeout(() => place.current(), ms));
    return () => timers.forEach((timer) => window.clearTimeout(timer));
  }, [pathname, active]);

  return null;
}
