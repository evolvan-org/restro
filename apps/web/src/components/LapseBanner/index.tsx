'use client';

import { Permission } from '@rms/permissions';
import { Lock, TriangleAlert } from 'lucide-react';
import Link from 'next/link';
import type { ReactElement } from 'react';

import { PLANS_PATH } from '@/app/(protected)/restaurant/settings/settings-nav';
import { Button } from '@/components/ui/button';
import { formatPlanDate, hasBoughtPlan, planEndsAt } from '@/containers/Plans/plan-view';
import useFeatures from '@/hooks/auth/useFeatures';
import usePermissions from '@/hooks/auth/usePermissions';
import { emitPaywall } from '@/lib/paywall-events';

/**
 * Shown to everyone on every page while the plan has lapsed (design REST-164 §3.6), and to whoever
 * manages the plan while a renewal charge is late.
 */
export default function LapseBanner(): ReactElement | null {
  const { subscription } = useFeatures();
  const { can } = usePermissions();
  if (subscription?.paymentRetrying && can(Permission.SUBSCRIPTION_MANAGE)) {
    return (
      <aside
        role="status"
        className="flex flex-wrap items-center gap-3 bg-amber-100 px-4 py-3 text-sm text-amber-950 sm:px-6"
      >
        <TriangleAlert className="size-4 shrink-0" aria-hidden />
        <p className="flex-[1_1_240px]">
          <span className="font-semibold">
            Your {subscription.package.name} renewal hasn&apos;t gone through yet.
          </span>{' '}
          Razorpay keeps trying for a few days. Everything still works until then.
        </p>
        <Link href={PLANS_PATH} className="font-semibold underline underline-offset-4">
          Review payment
        </Link>
      </aside>
    );
  }
  if (subscription?.state !== 'LAPSED') return null;

  const endedAt = planEndsAt(subscription);
  const reason = hasBoughtPlan(subscription)
    ? `Your ${subscription.package.name} plan wasn't renewed.`
    : `Your ${subscription.package.name} trial has ended.`;

  return (
    <aside
      role="alert"
      className="flex flex-wrap items-center gap-3 bg-red-900 px-4 py-3 text-sm text-red-50 sm:px-6"
    >
      <Lock className="size-4 shrink-0" aria-hidden />
      <p className="flex-[1_1_240px]">
        <span className="font-semibold">
          Read-only{endedAt && ` since ${formatPlanDate(endedAt)}`}.
        </span>{' '}
        <span className="max-sm:hidden">{reason} You can look at everything, but </span>
        <span className="max-sm:hidden">new orders, bills and edits are paused.</span>
        <span className="sm:hidden">New orders, bills and edits are paused.</span> No data has been
        deleted.
      </p>
      {can(Permission.SUBSCRIPTION_MANAGE) ? (
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="border-transparent bg-white text-red-900 hover:bg-red-50 hover:text-red-900 max-md:h-11"
          onClick={emitPaywall}
        >
          Renew now
        </Button>
      ) : (
        <p className="font-semibold">Ask your owner to renew.</p>
      )}
    </aside>
  );
}
