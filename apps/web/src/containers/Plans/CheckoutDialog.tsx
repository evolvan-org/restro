'use client';

import type { BillingIntervalValue, PackageSummary, SubscriptionResponse } from '@rms/api-contract';
import { AUTO_DEBIT_ENABLED } from '@rms/entitlements';
import type { ReactElement, ReactNode } from 'react';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

import CheckoutPanel from './CheckoutPanel';
import {
  formatPlanDate,
  hasBoughtPlan,
  hiddenModules,
  intervalLabel,
  planEndsAt,
  renewalTarget,
} from './plan-view';

/** Title and explanation for what buying `target` does to the current plan. */
function describePurchase(
  sub: SubscriptionResponse,
  current: PackageSummary | undefined,
  target: PackageSummary,
  interval: BillingIntervalValue,
): { title: string; body: string } {
  const plan = `${target.name} · ${intervalLabel(interval)}`;
  const renews =
    interval !== 'MONTHLY'
      ? ''
      : AUTO_DEBIT_ENABLED
        ? ' It renews every month by auto-debit until you turn it off.'
        : ' After that, an invoice comes every month.';
  if (sub.state === 'TRIAL' && !sub.paymentRetrying) {
    return {
      title: `Start ${plan}`,
      body:
        interval === 'MONTHLY'
          ? `You keep your free days. The first month is charged when they end, on ${formatPlanDate(planEndsAt(sub) ?? '')}.${renews}`
          : `You pay today and keep your free days. Your year starts on ${formatPlanDate(planEndsAt(sub) ?? '')}.`,
    };
  }
  if (sub.paymentDueBy) {
    return {
      title: `Pay for ${plan}`,
      body:
        target.id === renewalTarget(sub).id && interval === (sub.interval ?? 'MONTHLY')
          ? 'This pays your open invoice.'
          : `This replaces your open invoice, and ${target.name} starts straight away.`,
    };
  }
  if (sub.state === 'LAPSED') {
    return {
      title: `${target.id === sub.package.id && hasBoughtPlan(sub) ? 'Renew' : 'Start'} ${plan}`,
      body: `Your restaurant unlocks as soon as the payment goes through.${renews}`,
    };
  }
  if (sub.paymentRetrying) {
    return {
      title: `${target.id === sub.package.id ? 'Pay for' : 'Switch to'} ${plan}`,
      body: `This replaces the ${sub.package.name} payment that hasn't gone through, so you won't be charged for that one.${renews}`,
    };
  }
  const endsAt = planEndsAt(sub);
  if (!endsAt) {
    return {
      title: `Upgrade to ${plan}`,
      body: `This replaces your free ${sub.package.name} plan with a paid term that starts today.${renews}`,
    };
  }
  if (target.sortOrder > (current?.sortOrder ?? 0)) {
    const added = current ? hiddenModules(target, current) : [];
    return {
      title: `Upgrade to ${target.name}`,
      body: `${added.length ? `You get ${added.join(', ')} straight away. ` : ''}You pay only the difference for the days left in this term, and stay on ${intervalLabel(sub.interval ?? interval)} billing.`,
    };
  }
  if (interval === 'MONTHLY') {
    const date = formatPlanDate(endsAt);
    const same = target.id === sub.package.id;
    return {
      title: same ? `Turn on auto-debit for ${target.name}` : `Move to ${target.name}`,
      body: same
        ? `Nothing is charged until ${date}, when this term ends. Then ${target.name} renews every month until you turn auto-debit off.${
            sub.pendingPackage ? ` This cancels your move to ${sub.pendingPackage.name}.` : ''
          }`
        : `You keep ${sub.package.name} until ${date}. ${target.name} starts with its first charge on that day, then renews every month.`,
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
  onPaid = onClose,
  secondary,
}: {
  subscription: SubscriptionResponse;
  current: PackageSummary | undefined;
  target: PackageSummary;
  interval: BillingIntervalValue;
  onClose: () => void;
  onPaid?: () => void;
  /** Replaces "Not now". */
  secondary?: ReactNode;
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
          onPaid={onPaid}
          secondary={
            secondary ?? (
              <Button
                type="button"
                size="lg"
                variant="outline"
                className="max-sm:h-11"
                onClick={onClose}
              >
                Not now
              </Button>
            )
          }
        />
      </DialogContent>
    </Dialog>
  );
}
