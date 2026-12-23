'use client';

import type { BillingIntervalValue, PackageSummary, SubscriptionResponse } from '@rms/api-contract';
import type { ReactElement } from 'react';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

import CheckoutPanel from './CheckoutPanel';
import { formatPlanDate, hiddenModules, intervalLabel, planEndsAt } from './plan-view';

/** Title and explanation for what buying `target` does to the current plan. */
function describePurchase(
  sub: SubscriptionResponse,
  current: PackageSummary | undefined,
  target: PackageSummary,
  interval: BillingIntervalValue,
): { title: string; body: string } {
  const plan = `${target.name} · ${intervalLabel(interval)}`;
  if (sub.state === 'TRIAL') {
    return {
      title: `Start ${plan}`,
      body: `Your trial ends as soon as you pay, and your ${intervalLabel(interval)} term starts today.`,
    };
  }
  if (sub.state === 'LAPSED') {
    return {
      title: `${target.id === sub.package.id ? 'Renew' : 'Start'} ${plan}`,
      body: 'Your restaurant unlocks as soon as the payment goes through.',
    };
  }
  const endsAt = planEndsAt(sub);
  if (!endsAt) {
    return {
      title: `Upgrade to ${plan}`,
      body: `This replaces your free ${sub.package.name} plan with a paid term that starts today.`,
    };
  }
  if (target.sortOrder > (current?.sortOrder ?? 0)) {
    const added = current ? hiddenModules(target, current) : [];
    return {
      title: `Upgrade to ${target.name}`,
      body: `${added.length ? `You get ${added.join(', ')} straight away. ` : ''}You pay only the difference for the days left in this term, and stay on ${intervalLabel(sub.interval ?? interval)} billing.`,
    };
  }
  if (target.id === sub.package.id) {
    return {
      title: `Renew ${plan}`,
      body: `Your next term starts on ${formatPlanDate(endsAt)}, when this one ends.${
        sub.pendingPackage ? ` This cancels your move to ${sub.pendingPackage.name}.` : ''
      }`,
    };
  }
  return {
    title: `Pay for ${plan}`,
    body: `You keep ${sub.package.name} until ${formatPlanDate(endsAt)}, then move to ${target.name}. Once paid, this change can't be cancelled.`,
  };
}

export default function CheckoutDialog({
  subscription,
  current,
  target,
  interval,
  onClose,
}: {
  subscription: SubscriptionResponse;
  current: PackageSummary | undefined;
  target: PackageSummary;
  interval: BillingIntervalValue;
  onClose: () => void;
}): ReactElement {
  const { title, body } = describePurchase(subscription, current, target, interval);
  const lost = current ? hiddenModules(current, target) : [];

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="pr-8 text-lg">{title}</DialogTitle>
          <DialogDescription>{body}</DialogDescription>
        </DialogHeader>
        {lost.length > 0 && (
          <p className="rounded-lg bg-amber-50 p-3 text-amber-950">
            These will be hidden: {lost.join(', ')}. Their data is kept, and comes back if you
            upgrade.
          </p>
        )}
        <CheckoutPanel
          target={{ id: target.id, key: target.key, name: target.name }}
          interval={interval}
          payLabel="Pay with Razorpay"
          onPaid={onClose}
          secondary={
            <Button
              type="button"
              size="lg"
              variant="outline"
              className="max-sm:h-11"
              onClick={onClose}
            >
              Not now
            </Button>
          }
        />
      </DialogContent>
    </Dialog>
  );
}
