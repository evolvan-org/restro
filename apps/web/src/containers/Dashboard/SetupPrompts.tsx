'use client';

import { Permission } from '@rms/permissions';
import { CircleCheck, X } from 'lucide-react';
import Link from 'next/link';
import { type ReactElement, useEffect, useState } from 'react';

import { Button, buttonVariants } from '@/components/ui/button';
import usePermissions from '@/hooks/auth/usePermissions';
import { useSetupChecklist } from '@/services/api/requests/onboarding';
import { useProfile } from '@/services/api/requests/profile';

type StepKey = 'details' | 'floor' | 'menu' | 'inventory' | 'team' | 'recipes';
type Action = { label: string; href: string };

type SetupStep = {
  key: StepKey;
  title: string;
  primary: Action;
};

const STEPS: readonly SetupStep[] = [
  {
    key: 'details',
    title: 'Add your restaurant details',
    primary: { label: 'Add details', href: '/restaurant/settings/general' },
  },
  {
    key: 'floor',
    title: 'Set up your floor',
    primary: { label: 'Add tables', href: '/restaurant/settings/tables' },
  },
  {
    key: 'menu',
    title: 'Add your menu',
    primary: { label: 'Add menu items', href: '/menu/items' },
  },
  {
    key: 'inventory',
    title: 'Add your ingredients',
    primary: { label: 'Import ingredients', href: '/inventory' },
  },
  {
    key: 'team',
    title: 'Add your team',
    primary: { label: 'Invite your team', href: '/restaurant/settings/team' },
  },
  {
    key: 'recipes',
    title: 'Add recipes to your menu items',
    primary: { label: 'Add recipes', href: '/menu/items' },
  },
];

const HIDE_KEY = 'rms-setup-card-hidden-until';
const CARD_SEEN_KEY = 'rms-setup-card-seen';
const COMPLETE_SEEN_KEY = 'rms-setup-complete-seen';

function readStorage(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Not remembered across reloads; the card still hides for this visit.
  }
}

function tomorrowMorning(): number {
  const date = new Date();
  date.setDate(date.getDate() + 1);
  date.setHours(8, 0, 0, 0);
  return date.getTime();
}

function SetupComplete({ onDismiss }: { onDismiss: () => void }): ReactElement {
  return (
    <aside
      role="status"
      className="flex items-center gap-4 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-emerald-950"
    >
      <span className="flex size-10 flex-none items-center justify-center rounded-full bg-emerald-600 text-white">
        <CircleCheck className="size-5" aria-hidden />
      </span>
      <div className="min-w-0 flex-1">
        <p className="font-semibold">Setup complete</p>
        <p className="text-sm">
          Your restaurant is fully set up. This message won&apos;t show again.
        </p>
      </div>
      <Button variant="ghost" className="size-11" aria-label="Dismiss" onClick={onDismiss}>
        <X aria-hidden />
      </Button>
    </aside>
  );
}

/**
 * The dashboard's setup guidance, derived from what exists (not from the saved draft): a
 * "Finish setting up" card with the next step up front, and a one-time "Setup complete" banner once
 * everything is done. Shown to owners and managers.
 */
export default function SetupPrompts(): ReactElement | null {
  const { can } = usePermissions();
  const { data: profile } = useProfile();
  const canWrite = can(Permission.MENU_WRITE);
  const checklist = useSetupChecklist(canWrite);
  const suffix = profile?.email ?? '';
  const hideKey = `${HIDE_KEY}:${suffix}`;
  const cardSeenKey = `${CARD_SEEN_KEY}:${suffix}`;
  const completeSeenKey = `${COMPLETE_SEEN_KEY}:${suffix}`;

  const [hidden, setHidden] = useState(true);
  const [showComplete, setShowComplete] = useState(false);

  const data = checklist.data;
  const done: Record<StepKey, boolean> | null = data
    ? {
        details: data.details,
        floor: data.floor,
        menu: data.menu,
        inventory: data.inventory,
        team: data.team,
        // Recipes only count once there's a menu to give recipes to.
        recipes: data.menu && data.missingRecipeCount === 0,
      }
    : null;
  const allDone = done !== null && STEPS.every((step) => done[step.key]);

  useEffect(() => {
    setHidden(Number(readStorage(hideKey)) > Date.now());
  }, [hideKey]);

  const ready = done !== null;
  useEffect(() => {
    if (!ready) return;
    if (!allDone) {
      writeStorage(cardSeenKey, '1');
      return;
    }
    // The banner replaces the card once, and only for someone who saw the card.
    if (readStorage(cardSeenKey) && !readStorage(completeSeenKey)) {
      writeStorage(completeSeenKey, '1');
      setShowComplete(true);
    }
  }, [ready, allDone, cardSeenKey, completeSeenKey]);

  if (!canWrite || !data || !done) return null;

  if (allDone) {
    return showComplete ? (
      <div className="shrink-0 px-4 py-3 sm:px-6 xl:px-8">
        <SetupComplete onDismiss={() => setShowComplete(false)} />
      </div>
    ) : null;
  }
  if (hidden) return null;

  // Recipes stay locked until there is a menu, so they can't be the next step before it.
  const locked = (step: SetupStep): boolean => step.key === 'recipes' && !data.menu;
  const remaining = STEPS.filter((step) => !done[step.key]);
  const next = remaining.find((step) => !locked(step));
  if (!next) return null;

  const completedCount = STEPS.filter((step) => done[step.key]).length;
  const title =
    next.key === 'recipes'
      ? `Add recipes to ${data.missingRecipeCount} menu ${data.missingRecipeCount === 1 ? 'item' : 'items'}`
      : next.title;

  return (
    <div className="shrink-0 px-4 py-3 sm:px-6 xl:px-8">
      <section
        aria-label="Finish setting up"
        className="flex flex-wrap items-center gap-x-3.5 gap-y-2 rounded-xl border bg-neutral-50 px-3.5 py-2.5 dark:bg-neutral-900/40"
      >
        <div className="min-w-0">
          <h2 className="text-sm font-semibold">Finish setting up</h2>
          <p className="text-[13px] text-muted-foreground">
            {completedCount} of {STEPS.length} done · Next: {title}
          </p>
        </div>
        <div
          className="h-1.5 w-28 flex-none overflow-hidden rounded-full bg-neutral-200 dark:bg-neutral-800"
          role="progressbar"
          aria-label="Setup progress"
          aria-valuenow={completedCount}
          aria-valuemin={0}
          aria-valuemax={STEPS.length}
        >
          <div
            className="h-full rounded-full bg-emerald-600"
            style={{ width: `${(completedCount / STEPS.length) * 100}%` }}
          />
        </div>
        <div className="ml-auto flex items-center gap-2">
          <Link href={next.primary.href} className={buttonVariants({ size: 'sm' })}>
            {next.primary.label}
          </Link>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              writeStorage(hideKey, String(tomorrowMorning()));
              setHidden(true);
            }}
          >
            Hide for now
          </Button>
        </div>
      </section>
    </div>
  );
}
