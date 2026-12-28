'use client';

import { Permission } from '@rms/permissions';
import { Lock, TriangleAlert } from 'lucide-react';
import Link from 'next/link';
import type { ReactElement } from 'react';

import { PLANS_PATH } from '@/app/(protected)/restaurant/settings/settings-nav';
import { Button } from '@/components/ui/button';
import {
  formatLastDay,
  formatPlanDate,
  hasBoughtPlan,
  planEndsAt,
} from '@/containers/Plans/plan-view';
import useFeatures from '@/hooks/auth/useFeatures';
import usePermissions from '@/hooks/auth/usePermissions';
import { emitPaywall } from '@/lib/paywall-events';
import { formatLockTime } from '@/lib/trial';

/**
 * The states between a working plan and the lock screen: an unpaid invoice (for whoever can pay it,
 * and for everyone once its last day is over), a late charge, and read-only in the notice period.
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
            Your {subscription.package.name} payment hasn&apos;t gone through yet.
          </span>{' '}
          Razorpay keeps trying for a few days. Everything still works until then.
        </p>
        <Link href={PLANS_PATH} className="font-semibold underline underline-offset-4">
          Review payment
        </Link>
      </aside>
    );
  }
  if (!subscription) return null;
  const endedAt = planEndsAt(subscription);
  const { state, locksAt, fullLockAt, paymentDueBy } = subscription;
  const canPay = can(Permission.SUBSCRIPTION_PAY);
  if (paymentDueBy) {
    if (!canPay && new Date(paymentDueBy) > new Date()) return null;
    return (
      <aside
        role="status"
        className="flex flex-wrap items-center gap-3 bg-amber-100 px-4 py-3 text-sm text-amber-950 sm:px-6"
      >
        <TriangleAlert className="size-4 shrink-0" aria-hidden />
        <p className="flex-[1_1_240px]">
          <span className="font-semibold">
            Your Restro invoice is due by {formatLastDay(paymentDueBy)}.
          </span>{' '}
          {locksAt && `Unless it is paid, Restro locks for everyone on ${formatLockTime(locksAt)}.`}
        </p>
        {canPay && (
          <Link href={PLANS_PATH} className="font-semibold underline underline-offset-4">
            Pay invoice
          </Link>
        )}
      </aside>
    );
  }
  if (state !== 'LAPSED') return null;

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
        deleted.{fullLockAt && ` On ${formatPlanDate(fullLockAt)} Restro locks completely.`}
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
