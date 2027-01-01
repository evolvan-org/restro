'use client';

import type { SubscriptionSummary } from '@rms/api-contract';
import { Permission } from '@rms/permissions';
import { useQueryClient } from '@tanstack/react-query';
import { cn } from 'cn';
import { Lock } from 'lucide-react';
import Link from 'next/link';
import { type ReactElement, useCallback, useState } from 'react';

import { PLANS_PATH } from '@/app/(protected)/restaurant/settings/settings-nav';
import { Button, buttonVariants } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import CheckoutPanel from '@/containers/Plans/CheckoutPanel';
import {
  formatLastDay,
  hasBoughtPlan,
  planEndsAt,
  renewalTarget,
} from '@/containers/Plans/plan-view';
import useFeatures from '@/hooks/auth/useFeatures';
import usePermissions from '@/hooks/auth/usePermissions';
import { usePaywallEvents } from '@/lib/paywall-events';
import { ProfileQueryKey } from '@/services/api/types/ProfileQueryKey';

/**
 * Opens when the API refuses a change because the plan has lapsed. Refreshing the profile then
 * brings up the lock screen, or the read-only banner during the notice period.
 */
export default function PaywallDialog(): ReactElement {
  const [open, setOpen] = useState(false);
  const queryClient = useQueryClient();
  const { subscription } = useFeatures();
  const { can } = usePermissions();

  const show = useCallback(() => {
    setOpen(true);
    // The plan may have lapsed while this tab was open; refresh so the banner appears too.
    void queryClient.invalidateQueries({ queryKey: [ProfileQueryKey.Profile] });
  }, [queryClient]);
  usePaywallEvents(show);
  const close = (): void => setOpen(false);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto max-sm:top-auto max-sm:bottom-0 max-sm:max-w-full max-sm:translate-y-0 max-sm:rounded-b-none">
        <span className="grid size-12 place-items-center rounded-xl bg-red-100 text-red-800">
          <Lock className="size-6" aria-hidden />
        </span>
        <DialogHeader>
          <DialogTitle className="text-xl">Your plan has ended</DialogTitle>
          <DialogDescription>{endedMessage(subscription)}</DialogDescription>
        </DialogHeader>
        {can(Permission.SUBSCRIPTION_MANAGE) ? (
          <OwnerActions subscription={subscription} onClose={close} />
        ) : can(Permission.SUBSCRIPTION_READ) ? (
          <Link
            href={PLANS_PATH}
            onClick={close}
            className={cn(buttonVariants({ size: 'lg' }), 'max-sm:h-11')}
          >
            See invoices
          </Link>
        ) : (
          <div className="flex flex-col gap-4">
            <p className="font-semibold">Ask your owner to renew.</p>
            <Button size="lg" variant="outline" className="max-sm:h-11" onClick={close}>
              Close
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function OwnerActions({
  subscription,
  onClose,
}: {
  subscription: SubscriptionSummary | undefined;
  onClose: () => void;
}): ReactElement {
  const link = (label: string, primary: boolean): ReactElement => (
    <Link
      href={PLANS_PATH}
      onClick={onClose}
      className={cn(
        buttonVariants({ size: 'lg', variant: primary ? 'default' : 'outline' }),
        'max-sm:h-11',
      )}
    >
      {label}
    </Link>
  );
  // After a trial there is no plan to renew yet, so the owner picks one first.
  if (!subscription?.interval || !hasBoughtPlan(subscription)) return link('Choose a plan', true);

  const target = renewalTarget(subscription);
  return (
    <CheckoutPanel
      target={target}
      interval={subscription.interval}
      payLabel={`Renew ${target.name} with Razorpay`}
      onPaid={onClose}
      secondary={link('Compare plans', false)}
    />
  );
}

function endedMessage(subscription: SubscriptionSummary | undefined): string {
  const saved = 'Everything you saved is still here.';
  if (!subscription) return `Your plan has ended. ${saved}`;
  const bought = hasBoughtPlan(subscription);
  const endedAt = planEndsAt(subscription);
  return [
    `Your ${subscription.package.name} ${bought ? 'plan' : 'trial'} ended${endedAt ? ` on ${formatLastDay(endedAt)}` : ''}.`,
    `${bought ? 'Renew' : 'Pick a plan'} to start taking orders and printing bills again.`,
    saved,
  ].join(' ');
}
