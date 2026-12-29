'use client';

import { ONBOARDING_STEPS, onboardingStepSchema } from '@rms/api-contract';
import { useParams, useRouter } from 'next/navigation';
import { type ReactElement, Suspense, useEffect } from 'react';

import { useSubscription } from '@/services/api/requests/subscription';

import { useOnboarding } from './OnboardingProvider';
import { canOpenStep, furthestStepIndex } from './progress';
import { stepPath } from './steps';
import DetailsStep from './steps/DetailsStep';
import FloorStep from './steps/FloorStep';
import InventoryStep from './steps/InventoryStep';
import MenuStep from './steps/MenuStep';
import PlanStep from './steps/PlanStep';
import RecipesStep from './steps/RecipesStep';
import ReviewStep from './steps/ReviewStep';
import TeamStep from './steps/TeamStep';
import usePlanHasInventory from './usePlanHasInventory';

const STEP_COMPONENTS = {
  plan: PlanStep,
  details: DetailsStep,
  floor: FloorStep,
  menu: MenuStep,
  recipes: RecipesStep,
  inventory: InventoryStep,
  team: TeamStep,
  review: ReviewStep,
} as const;

export default function OnboardingStepPage(): ReactElement | null {
  const router = useRouter();
  const params = useParams<{ step: string }>();
  const { draft } = useOnboarding();
  const hasInventory = usePlanHasInventory();
  const { data: subscription } = useSubscription();
  const planChosen = subscription === null ? false : subscription?.planChosen;
  const step = onboardingStepSchema.safeParse(params.step).data;
  // Steps are taken in order: a URL ahead of the furthest step reached goes back to that step.
  const allowed = step ? canOpenStep(draft, step) : false;
  const furthest = ONBOARDING_STEPS[furthestStepIndex(draft)];
  // The plan comes first, also for a setup that was started before plans were part of it.
  const planFirst = planChosen === false && step !== 'plan';
  const notInPlan = step === 'inventory' && hasInventory === false;

  useEffect(() => {
    if (!step) router.replace('/onboarding');
    else if (planFirst) router.replace(stepPath('plan'));
    else if (!allowed)
      router.replace(draft.currentStep && furthest ? stepPath(furthest) : '/onboarding');
    else if (notInPlan) router.replace(stepPath('team'));
  }, [step, planFirst, allowed, notInPlan, draft.currentStep, furthest, router]);

  if (!step || planChosen === undefined || planFirst || !allowed || notInPlan) return null;
  const Step = STEP_COMPONENTS[step];
  // Steps read `?from=review`, which needs a Suspense boundary.
  return (
    <Suspense fallback={null}>
      <Step />
    </Suspense>
  );
}
