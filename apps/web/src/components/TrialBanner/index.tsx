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
  // An unpaid first invoice or a late first charge has its own banner.
  if (subscription.paymentRetrying || subscription.paymentDueBy) return null;
  const { autoRenew } = subscription;

  return (
    <aside className="flex flex-wrap items-center gap-3 border-b border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950 sm:px-6">
      <Sparkles className="size-4" aria-hidden />
      <p className="flex-1">
        <span className="font-semibold">
          {days > 0
            ? `${plan} trial: ${days} ${days === 1 ? 'day' : 'days'} left.`
            : `Your ${plan} trial has ended.`}
        </span>{' '}
        {autoRenew
          ? `Your first payment is on ${formatTrialEnd(subscription.trialEndsAt)}.`
          : `Your first invoice comes on ${formatTrialEnd(subscription.trialEndsAt)}, with 7 days to pay it.`}
      </p>
      <Link href={PLANS_PATH} className={buttonVariants({ size: 'sm', variant: 'outline' })}>
        See plan
      </Link>
    </aside>
  );
}
