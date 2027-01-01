'use client';

import type { SubscriptionSummary } from '@rms/api-contract';
import { Permission } from '@rms/permissions';
import { cn } from 'cn';
import { Lock } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { type ReactElement, useEffect } from 'react';

import { PLANS_PATH } from '@/app/(protected)/restaurant/settings/settings-nav';
import { Button, buttonVariants } from '@/components/ui/button';
import { CONTACT_EMAIL } from '@/containers/Landing/content';
import Plans from '@/containers/Plans';
import { formatLastDay, hasBoughtPlan, planEndsAt } from '@/containers/Plans/plan-view';
import usePermissions from '@/hooks/auth/usePermissions';
import { useProfile } from '@/services/api/requests/profile';
import { useLogout } from '@/store/hooks/auth';

const RECHECK_MS = 60_000;

/**
 * Replaces the whole app once an ended plan has locked the restaurant: a dialog on every page, and
 * the billing page for whoever may see invoices. The API refuses everything else.
 */
export default function LockScreen({
  subscription,
}: {
  subscription: SubscriptionSummary;
}): ReactElement {
  const pathname = usePathname();
  const router = useRouter();
  const logout = useLogout();
  const { refetch } = useProfile();
  const { can } = usePermissions();
  const canOpenBilling = can(Permission.SUBSCRIPTION_MANAGE) || can(Permission.SUBSCRIPTION_READ);

  // Kitchen displays and staff phones come back by themselves once the owner has paid.
  useEffect(() => {
    const timer = setInterval(() => void refetch(), RECHECK_MS);
    return () => clearInterval(timer);
  }, [refetch]);

  const logOut = (
    <Button
      type="button"
      size="lg"
      variant="outline"
      className="max-sm:h-11"
      onClick={() => {
        logout();
        router.replace('/auth/login');
      }}
    >
      Log out
    </Button>
  );

  if (canOpenBilling && pathname === PLANS_PATH) {
    return (
      <div className="min-h-svh bg-background">
        <header className="flex items-center justify-between gap-3 border-b px-4 py-3 sm:px-6">
          <span className="font-semibold">Restro</span>
          {logOut}
        </header>
        <main className="mx-auto w-full max-w-[1288px] p-4 sm:p-6">
          <Plans />
          <Support />
        </main>
      </div>
    );
  }

  const bought = hasBoughtPlan(subscription);
  const endedAt = planEndsAt(subscription);
  return (
    <main className="grid min-h-svh place-items-center bg-stone-900/70 p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="lock-title"
        aria-describedby="lock-text"
        className="flex w-full max-w-md flex-col gap-5 rounded-xl bg-background p-6 shadow-xl"
      >
        <span className="grid size-12 place-items-center rounded-xl bg-red-100 text-red-800">
          <Lock className="size-6" aria-hidden />
        </span>
        <div className="flex flex-col gap-2">
          <h1 id="lock-title" className="text-xl font-semibold">
            {bought ? 'Your subscription has expired' : 'Your free trial has ended'}
          </h1>
          <p id="lock-text" className="text-muted-foreground">
            {subscription.package.name} ended{endedAt && ` on ${formatLastDay(endedAt)}`}, and its
            invoice wasn&apos;t paid. Your data is safe, and everything comes back as soon as{' '}
            {canOpenBilling ? 'it is paid.' : 'your owner pays it.'}
          </p>
        </div>
        {!canOpenBilling && <p className="font-semibold">Ask your owner to renew.</p>}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          {logOut}
          {canOpenBilling && (
            <Link href={PLANS_PATH} className={cn(buttonVariants({ size: 'lg' }), 'max-sm:h-11')}>
              Go to billing
            </Link>
          )}
        </div>
        {canOpenBilling && <Support />}
      </div>
    </main>
  );
}

function Support(): ReactElement {
  return (
    <p className="text-sm text-muted-foreground">
      Need old bills for GST, or help with a payment? Write to{' '}
      <a href={`mailto:${CONTACT_EMAIL}`} className="font-semibold underline underline-offset-4">
        {CONTACT_EMAIL}
      </a>
      .
    </p>
  );
}
