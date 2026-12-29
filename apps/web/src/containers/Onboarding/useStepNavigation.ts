'use client';

import type { OnboardingStep } from '@rms/api-contract';
import { useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useState } from 'react';

import { useOnboarding } from './OnboardingProvider';
import { nextStep, previousStep, stepPath } from './steps';
import usePlanHasInventory from './usePlanHasInventory';

/**
 * Back / Skip / Continue for one step. Continue and Skip save before moving on; an "Edit" link from
 * Review (`?from=review`) returns there instead of to the next step.
 */
export function useStepNavigation(step: OnboardingStep): {
  back: () => void;
  skip: () => Promise<void>;
  next: () => Promise<void>;
  busy: boolean;
} {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { advance, draft } = useOnboarding();
  const noInventory = usePlanHasInventory() === false;
  const [busy, setBusy] = useState(false);
  const returnToReview = searchParams.get('from') === 'review' && step !== 'review';
  // The photo shortcut on Welcome leaves Details and Floor for later.
  const toMenu = step === 'plan' && draft.data.deferred?.includes('details');
  const following = toMenu ? 'menu' : nextStep(step);
  const passInventory = following === 'inventory' && noInventory;
  const target = returnToReview ? 'review' : passInventory ? 'team' : following;

  const go = useCallback(
    async (skip: boolean) => {
      setBusy(true);
      try {
        // A failed save is kept locally and retried; it never traps the owner on this step.
        await advance(step, target, skip);
        if (passInventory) await advance('inventory', target, true);
        router.push(stepPath(target));
      } finally {
        setBusy(false);
      }
    },
    [advance, passInventory, router, step, target],
  );

  return {
    back: () => {
      const before = previousStep(step);
      const previous = before === 'inventory' && noInventory ? 'recipes' : before;
      router.push(previous ? stepPath(previous) : '/onboarding');
    },
    skip: () => go(true),
    next: () => go(false),
    busy,
  };
}
