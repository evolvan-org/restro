'use client';

import 'driver.js/dist/driver.css';
import 'driver.js/dist/checklist.css';

import { driver } from 'driver.js';
import { type Checklist, checklist } from 'driver.js/checklist';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef } from 'react';

import { useProductTour } from '@/components/ProductTour';
import { useStaffLanguage } from '@/components/StaffPreferences';
import usePermissions from '@/hooks/auth/usePermissions';
import { useSetupChecklist } from '@/services/api/requests/onboarding';
import { useProfile } from '@/services/api/requests/profile';

import { buildChecklistItems, type ChecklistEntry, type ChecklistGuide } from './checklist-items';

/** How long a guide waits for its page to render the control it points at. */
const WAIT_FOR_PAGE_MS = 6000;
/** Progress older than this is refetched when the user moves to another page. */
const REFRESH_AFTER_MS = 30_000;

/** Resolves with the element once it renders, or null after `timeoutMs`. */
function waitForElement(selector: string, timeoutMs: number): Promise<Element | null> {
  return new Promise((resolve) => {
    const started = Date.now();
    const check = (): void => {
      const element = document.querySelector(selector);
      if (element || Date.now() - started >= timeoutMs) resolve(element);
      else window.setTimeout(check, 100);
    };
    check();
  });
}

/**
 * The floating "Getting started" checklist (driver.js), mounted in the app shell. Its items come
 * from the role's permissions and are ticked off from what exists in the restaurant (refetched as
 * the user returns to the tab), so progress is the same on every device. Each item's "Show me"
 * opens the page and points at the control to use; the last item continues an unfinished product
 * tour or replays it. It
 * disappears once every item is done.
 */
export default function OnboardingChecklist(): null {
  const router = useRouter();
  const pathname = usePathname();
  const { can } = usePermissions();
  const t = useStaffLanguage();
  const profile = useProfile();
  const { startTour, hasTour, welcomeOpen, progress } = useProductTour();
  const query = useSetupChecklist(Boolean(profile.data));

  const tourDone = profile.data ? profile.data.tourCompletedAt !== null : false;
  const entries = useMemo<ChecklistEntry[]>(
    () =>
      query.data
        ? buildChecklistItems(can, query.data, { available: hasTour, done: tourDone, progress })
        : [],
    [can, query.data, hasTour, tourDone, progress],
  );
  const doneIds = useMemo(
    () => new Set(entries.filter((entry) => entry.done).map((entry) => entry.id)),
    [entries],
  );
  const allDone = entries.length > 0 && doneIds.size === entries.length;
  // Rebuild the widget only when the items (or the tour item's resume point) change; progress
  // updates go through refresh().
  const resumeKey = progress ? `@${progress.step}/${progress.total}` : '';
  const itemKey = allDone ? '' : entries.map((entry) => entry.id).join(',') + resumeKey;

  const latest = useRef({ entries, doneIds, pathname, router, t, startTour });
  useEffect(() => {
    latest.current = { entries, doneIds, pathname, router, t, startTour };
  });
  const widgetRef = useRef<Checklist | null>(null);

  useEffect(() => {
    if (!itemKey) return undefined;
    const { entries: items, t: translate } = latest.current;

    const showGuide = async (guide: ChecklistGuide): Promise<void> => {
      widgetRef.current?.close();
      if (guide.href !== latest.current.pathname) latest.current.router.push(guide.href);
      const element = guide.anchor
        ? await waitForElement(`[data-tour="${guide.anchor}"]`, WAIT_FOR_PAGE_MS)
        : null;
      driver({
        popoverClass: 'rms-tour',
        showButtons: ['next', 'close'],
        doneBtnText: translate('Got it'),
        closeBtnLabel: translate('Close'),
        allowClose: true,
        steps: [
          {
            ...(element && { element }),
            popover: { title: translate(guide.title), description: translate(guide.description) },
          },
        ],
      }).drive();
    };

    const widget = checklist({
      id: 'rms-getting-started',
      title: translate('Getting started'),
      description: translate('Each step ticks itself off once you’ve done it.'),
      launcherText: translate('Getting started'),
      progressText: translate('{{done}} of {{total}} done'),
      position: 'bottom-right',
      className: 'rms-checklist',
      allowManualComplete: false,
      completed: items.filter((item) => item.done).map((item) => item.id),
      // Item text is static app copy: the widget renders it as HTML.
      items: items.map((item) => ({
        id: item.id,
        title: translate(item.title),
        description: item.resumeAt
          ? `${translate(item.description)} ${translate('Step')} ${item.resumeAt.step} ${translate('of')} ${item.resumeAt.total}.`
          : translate(item.description),
        completeWhen: () => latest.current.doneIds.has(item.id),
        action: () => {
          if (item.replaysTour) {
            widgetRef.current?.close();
            latest.current.startTour(item.resumeAt ? { resume: true } : undefined);
          } else if (item.guide) {
            void showGuide(item.guide);
          }
        },
      })),
    });
    widget.show();
    widgetRef.current = widget;

    return () => {
      widget.hide();
      if (widgetRef.current === widget) widgetRef.current = null;
    };
  }, [itemKey]);

  // The welcome screen is a modal: the launcher would sit on top of it.
  useEffect(() => {
    const widget = widgetRef.current;
    if (!widget) return;
    if (welcomeOpen) widget.hide();
    else if (!widget.isVisible()) widget.show();
  }, [welcomeOpen, itemKey]);

  // The shell never remounts, so re-check progress as the user moves around (at most every 30 s).
  const { dataUpdatedAt, refetch } = query;
  useEffect(() => {
    if (itemKey && dataUpdatedAt && Date.now() - dataUpdatedAt > REFRESH_AFTER_MS) void refetch();
  }, [pathname, itemKey, dataUpdatedAt, refetch]);

  // New progress (a reservation taken, a bill paid, the tour finished) ticks items off in place.
  useEffect(() => {
    widgetRef.current?.refresh();
  }, [doneIds]);

  return null;
}
