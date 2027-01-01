'use client';

import 'driver.js/dist/driver.css';

import { cn } from 'cn';
import { driver } from 'driver.js';
import { ArrowRight, Check, ChevronDown, CirclePlay, ListChecks, RotateCcw, X } from 'lucide-react';
import { usePathname, useRouter } from 'next/navigation';
import { type ReactElement, useEffect, useId, useMemo, useRef, useState } from 'react';

import { useProductTour } from '@/components/ProductTour';
import { useStaffLanguage } from '@/components/StaffPreferences';
import { Button } from '@/components/ui/button';
import useFeatures from '@/hooks/auth/useFeatures';
import usePermissions from '@/hooks/auth/usePermissions';
import { useSetupChecklist } from '@/services/api/requests/onboarding';
import { useProfile } from '@/services/api/requests/profile';

import { buildChecklistItems, type ChecklistEntry, type ChecklistGuide } from './checklist-items';

/** How long a guide waits for its page to render the control it points at. */
const WAIT_FOR_PAGE_MS = 6000;
/** Progress older than this is refetched when the user moves to another page. */
const REFRESH_AFTER_MS = 30_000;

const GROUPS: readonly { id: ChecklistEntry['group']; label: string }[] = [
  { id: 'setup', label: 'Set up your restaurant' },
  { id: 'service', label: 'Run your first service' },
];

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

/** A small ring showing how much of the checklist is done. */
function ProgressRing({ done, total }: { done: number; total: number }): ReactElement {
  const radius = 8;
  const circumference = 2 * Math.PI * radius;
  const filled = total ? (done / total) * circumference : 0;
  return (
    <svg viewBox="0 0 20 20" className="size-5 -rotate-90" aria-hidden>
      <circle
        cx="10"
        cy="10"
        r={radius}
        fill="none"
        strokeWidth="2.5"
        className="stroke-current opacity-30"
      />
      <circle
        cx="10"
        cy="10"
        r={radius}
        fill="none"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeDasharray={`${filled} ${circumference}`}
        className="stroke-current transition-[stroke-dasharray] duration-500"
      />
    </svg>
  );
}

type ItemRowProps = {
  item: ChecklistEntry;
  next: boolean;
  onShowMe: (guide: ChecklistGuide) => void;
  t: (message: string) => string;
};

/** One checklist step: the next step to do is highlighted with its description. */
function ItemRow({ item, next, onShowMe, t }: ItemRowProps): ReactElement {
  return (
    <li
      className={cn(
        'flex items-start gap-3 rounded-lg px-2.5 py-2',
        next && 'bg-primary/8 ring-1 ring-primary/25',
      )}
    >
      <span
        className={cn(
          'mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border',
          item.done ? 'border-primary bg-primary text-primary-foreground' : 'border-border',
          next && 'border-primary',
        )}
        aria-hidden
      >
        {item.done && <Check className="size-3" strokeWidth={3} />}
      </span>
      <div className="min-w-0 flex-1">
        <p
          className={cn(
            'text-sm leading-5 font-medium',
            item.done && 'text-muted-foreground line-through',
          )}
        >
          {t(item.title)}
          {item.done && <span className="sr-only">, {t('done')}</span>}
        </p>
        {next && <p className="mt-0.5 text-xs text-muted-foreground">{t(item.description)}</p>}
      </div>
      {!item.done && item.guide && (
        <Button
          size="xs"
          variant={next ? 'default' : 'ghost'}
          className="shrink-0"
          onClick={() => item.guide && onShowMe(item.guide)}
          aria-label={`${t('Show me')}: ${t(item.title)}`}
        >
          {t('Show me')}
        </Button>
      )}
    </li>
  );
}

/**
 * The floating "Getting started" checklist, mounted in the app shell. Its steps come from the
 * role's permissions and are ticked off from what exists in the restaurant (re-checked as the user
 * moves around), so progress is the same on every device. The product tour is pinned on top,
 * offering to continue a tour left halfway; the next step is highlighted, done steps fold away, and
 * each step's "Show me" opens its page and points at the control to use. It disappears once every
 * step is done, and steps aside during tours and behind the welcome screen.
 */
export default function OnboardingChecklist(): ReactElement | null {
  const router = useRouter();
  const pathname = usePathname();
  const { can } = usePermissions();
  const { has } = useFeatures();
  const t = useStaffLanguage();
  const profile = useProfile();
  const { startTour, hasTour, welcomeOpen, progress, sections } = useProductTour();
  const query = useSetupChecklist(Boolean(profile.data));
  const [open, setOpen] = useState(false);
  const [showDone, setShowDone] = useState<Partial<Record<ChecklistEntry['group'], boolean>>>({});
  const panelId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const launcherRef = useRef<HTMLButtonElement>(null);

  const tourDone = profile.data ? profile.data.tourCompletedAt !== null : false;
  const entries = useMemo<ChecklistEntry[]>(
    () =>
      query.data
        ? buildChecklistItems(can, has, query.data, {
            available: hasTour,
            done: tourDone,
            progress,
          })
        : [],
    [can, has, query.data, hasTour, tourDone, progress],
  );
  const doneCount = entries.filter((entry) => entry.done).length;
  const allDone = entries.length > 0 && doneCount === entries.length;
  const tourItem = entries.find((entry) => entry.replaysTour);
  const steps = entries.filter((entry) => !entry.replaysTour);
  const nextStep = steps.find((entry) => !entry.done);
  const tourMinutes = sections.reduce((total, section) => total + section.minutes, 0);

  // The shell never remounts, so re-check progress as the user moves around (at most every 30 s).
  const { dataUpdatedAt, refetch } = query;
  const visible = entries.length > 0 && !allDone;
  useEffect(() => {
    if (visible && dataUpdatedAt && Date.now() - dataUpdatedAt > REFRESH_AFTER_MS) void refetch();
  }, [pathname, visible, dataUpdatedAt, refetch]);

  // Escape or a click outside closes the panel.
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      setOpen(false);
      launcherRef.current?.focus();
    };
    const onPointer = (event: PointerEvent): void => {
      const target = event.target as Node;
      if (!panelRef.current?.contains(target) && !launcherRef.current?.contains(target)) {
        setOpen(false);
      }
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPointer);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onPointer);
    };
  }, [open]);

  const showGuide = async (guide: ChecklistGuide): Promise<void> => {
    setOpen(false);
    if (guide.href !== pathname) router.push(guide.href);
    const element = guide.anchor
      ? await waitForElement(`[data-tour="${guide.anchor}"]`, WAIT_FOR_PAGE_MS)
      : null;
    driver({
      popoverClass: 'rms-tour',
      showButtons: ['next', 'close'],
      doneBtnText: t('Got it'),
      closeBtnLabel: t('Close'),
      allowClose: true,
      steps: [
        {
          ...(element && { element }),
          popover: { title: t(guide.title), description: t(guide.description) },
        },
      ],
    }).drive();
  };

  const runTour = (): void => {
    setOpen(false);
    startTour(tourItem?.resumeAt ? { resume: true } : undefined);
  };

  if (!visible || welcomeOpen) return null;

  return (
    // Sits above the phone bottom bar; steps aside while a driver.js tour or guide is running.
    <div
      id="getting-started"
      className="fixed right-4 bottom-[calc(var(--mobile-bottom-bar-height,0px)+1rem)] z-40 flex flex-col items-end gap-2 max-sm:left-4 [body.driver-active_&]:hidden"
    >
      {open && (
        <div
          ref={panelRef}
          id={panelId}
          role="dialog"
          aria-label={t('Getting started')}
          className="flex max-h-[min(560px,calc(100dvh-var(--mobile-bottom-bar-height,0px)-6rem))] w-full flex-col overflow-hidden rounded-xl border bg-popover text-popover-foreground shadow-xl sm:w-[360px] motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-bottom-2"
        >
          <div className="shrink-0 border-b px-4 pt-4 pb-3">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold">{t('Getting started')}</h2>
                <p className="text-xs text-muted-foreground">
                  {t('Each step ticks itself off once you’ve done it.')}
                </p>
              </div>
              <Button
                variant="ghost"
                size="icon-xs"
                onClick={() => setOpen(false)}
                aria-label={t('Close')}
              >
                <X aria-hidden />
              </Button>
            </div>
            <div className="mt-3 flex items-center gap-3">
              <div
                className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted"
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={entries.length}
                aria-valuenow={doneCount}
                aria-label={t('Steps done')}
              >
                <div
                  className="h-full rounded-full bg-primary transition-[width] duration-500"
                  style={{ width: `${(doneCount / entries.length) * 100}%` }}
                />
              </div>
              <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                {doneCount} {t('of')} {entries.length} {t('done')}
              </span>
            </div>
          </div>

          {tourItem && !tourItem.done && (
            <button
              type="button"
              onClick={runTour}
              className="group mx-3 mt-3 flex shrink-0 items-center gap-3 rounded-lg bg-primary px-3 py-2.5 text-left text-primary-foreground outline-none transition-colors hover:bg-primary/90 focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              <CirclePlay className="size-6 shrink-0" aria-hidden />
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold">{t(tourItem.title)}</span>
                <span className="block text-xs opacity-85">
                  {tourItem.resumeAt
                    ? `${t('Step')} ${tourItem.resumeAt.step} ${t('of')} ${tourItem.resumeAt.total} · ${t('pick up where you stopped')}`
                    : `~${tourMinutes} ${t('min')} · ${t('a walk through every page you use')}`}
                </span>
              </span>
              <ArrowRight
                className="size-4 shrink-0 transition-transform group-hover:translate-x-0.5"
                aria-hidden
              />
            </button>
          )}

          <div className="min-h-0 flex-1 overflow-y-auto px-1.5 py-2">
            {GROUPS.map((group) => {
              const items = steps.filter((entry) => entry.group === group.id);
              if (!items.length) return null;
              const done = items.filter((entry) => entry.done);
              const todo = items.filter((entry) => !entry.done);
              const expanded = showDone[group.id] ?? false;
              return (
                <section key={group.id} className="px-1.5 py-1.5" aria-label={t(group.label)}>
                  <div className="flex items-center justify-between px-2.5 pb-1">
                    <h3 className="text-xs font-semibold tracking-wider text-muted-foreground uppercase">
                      {t(group.label)}
                    </h3>
                    <span className="text-xs text-muted-foreground tabular-nums">
                      {done.length}/{items.length}
                    </span>
                  </div>
                  <ul className="flex flex-col gap-0.5">
                    {todo.map((item) => (
                      <ItemRow
                        key={item.id}
                        item={item}
                        next={item.id === nextStep?.id}
                        onShowMe={(guide) => void showGuide(guide)}
                        t={t}
                      />
                    ))}
                    {expanded &&
                      done.map((item) => (
                        <ItemRow
                          key={item.id}
                          item={item}
                          next={false}
                          onShowMe={() => undefined}
                          t={t}
                        />
                      ))}
                  </ul>
                  {done.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setShowDone((state) => ({ ...state, [group.id]: !expanded }))}
                      aria-expanded={expanded}
                      className="mt-0.5 flex items-center gap-1 rounded-md px-2.5 py-1 text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
                    >
                      <ChevronDown
                        className={cn('size-3.5 transition-transform', expanded && 'rotate-180')}
                        aria-hidden
                      />
                      {expanded
                        ? t('Hide completed')
                        : `${t('Show')} ${done.length} ${t('completed')}`}
                    </button>
                  )}
                </section>
              );
            })}
          </div>

          {tourItem?.done && (
            <div className="shrink-0 border-t px-4 py-2.5">
              <Button variant="link" size="sm" className="h-auto p-0" onClick={runTour}>
                <RotateCcw aria-hidden />
                {t('Replay the product tour')}
              </Button>
            </div>
          )}
        </div>
      )}

      <button
        ref={launcherRef}
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        className="flex items-center gap-2 rounded-full bg-primary py-2 pr-4 pl-3 text-sm font-medium text-primary-foreground shadow-lg outline-none transition-colors hover:bg-primary/90 focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        {open ? (
          <ListChecks className="size-5" aria-hidden />
        ) : (
          <ProgressRing done={doneCount} total={entries.length} />
        )}
        {t('Getting started')}
        <span className="text-xs tabular-nums opacity-80">
          {doneCount}/{entries.length}
        </span>
      </button>
    </div>
  );
}
