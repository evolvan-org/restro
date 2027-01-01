'use client';

import { type Feature, FEATURE_META } from '@rms/entitlements';
import { cn } from 'cn';
import { Lock } from 'lucide-react';
import Link from 'next/link';
import type { ReactElement } from 'react';

import { PLANS_PATH } from '@/app/(protected)/restaurant/settings/settings-nav';
import { buttonVariants } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import useFeatures from '@/hooks/auth/useFeatures';
import { usePackages } from '@/services/api/requests/packages';

/**
 * "Not in your plan" (design REST-164 §3.2): shown in place of a page whose module the
 * restaurant's package doesn't include. Only reached by a direct URL or bookmark, since the
 * navigation hides such modules.
 */
export default function UpgradePrompt({ feature }: { feature: Feature }): ReactElement {
  const { subscription } = useFeatures();
  const packages = usePackages().data?.data;
  const meta = FEATURE_META[feature];
  // Packages come cheapest first, so the first match is the lowest plan that unlocks the module.
  const cheapest = packages?.find((pkg) => pkg.features.includes(feature));
  const planName = subscription?.package.name;

  return (
    <div className="flex min-h-[60vh] items-center justify-center p-4 sm:p-6">
      <Card className="w-full max-w-md">
        <CardContent className="flex flex-col items-center gap-4 py-8 text-center">
          <span className="grid size-12 place-items-center rounded-full bg-amber-100 text-amber-700">
            <Lock className="size-5" aria-hidden />
          </span>
          <h1 className="text-lg font-semibold">
            {planName
              ? `${meta.label} isn't in your ${planName} plan`
              : `${meta.label} isn't in your plan`}
          </h1>
          <p className="text-sm text-muted-foreground">{meta.description}</p>
          {cheapest && <p className="text-sm font-medium">Included from {cheapest.name}</p>}
          <div className="flex w-full flex-col gap-2 sm:flex-row sm:justify-center">
            <Link href={PLANS_PATH} className={cn(buttonVariants(), 'h-10')}>
              {cheapest ? `Upgrade to ${cheapest.name}` : 'See plans'}
            </Link>
            <Link href={PLANS_PATH} className={cn(buttonVariants({ variant: 'outline' }), 'h-10')}>
              Compare plans
            </Link>
          </div>
          <p className="text-xs text-muted-foreground">
            Only the account owner can change the plan. If that isn&apos;t you, ask them to upgrade.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
