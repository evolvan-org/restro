'use client';

import { Sparkles } from 'lucide-react';
import Link from 'next/link';
import type { ReactElement } from 'react';

import { PLANS_PATH } from '@/app/(protected)/restaurant/settings/settings-nav';
import { buttonVariants } from '@/components/ui/button';
import useFeatures from '@/hooks/auth/useFeatures';
import { formatTrialEnd, trialDaysLeft } from '@/lib/trial';

/** Shown on every page while the restaurant is on its free trial (design REST-164 §3.5). */
export default function TrialBanner(): ReactElement | null {
  const { subscription } = useFeatures();
  if (subscription?.state !== 'TRIAL' || !subscription.trialEndsAt) return null;

  const days = trialDaysLeft(subscription.trialEndsAt);
  const plan = subscription.package.name;

  return (
    <aside className="flex flex-wrap items-center gap-3 border-b border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950 sm:px-6">
      <Sparkles className="size-4" aria-hidden />
      <p className="flex-1">
        <span className="font-semibold">
          {plan} trial: {days} {days === 1 ? 'day' : 'days'} left.
        </span>{' '}
        Everything is unlocked until {formatTrialEnd(subscription.trialEndsAt)}. Pick a plan before
        then so service isn&apos;t interrupted.
      </p>
      <Link href={PLANS_PATH} className={buttonVariants({ size: 'sm', variant: 'outline' })}>
        See plans
      </Link>
    </aside>
  );
}
