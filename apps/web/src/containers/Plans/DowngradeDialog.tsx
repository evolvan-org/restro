'use client';

import type { PackageSummary, SubscriptionResponse } from '@rms/api-contract';
import type { ReactElement } from 'react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useScheduleDowngrade } from '@/services/api/requests/subscription';

import { PriceLines } from './CheckoutPanel';
import {
  formatPaise,
  formatPlanDate,
  hiddenModules,
  packagePrice,
  perInterval,
  planEndsAt,
} from './plan-view';

export default function DowngradeDialog({
  subscription,
  current,
  target,
  onClose,
}: {
  subscription: SubscriptionResponse;
  current: PackageSummary | undefined;
  target: PackageSummary;
  onClose: () => void;
}): ReactElement {
  const schedule = useScheduleDowngrade();
  const date = formatPlanDate(planEndsAt(subscription) ?? '');
  const interval = subscription.interval ?? 'MONTHLY';
  const lost = current ? hiddenModules(current, target) : [];

  const submit = (): void =>
    schedule.mutate(
      { packageId: target.id },
      {
        onSuccess: () => {
          toast.success(`Scheduled. You move to ${target.name} on ${date}.`);
          onClose();
        },
      },
    );

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="pr-8 text-lg">Downgrade to {target.name}</DialogTitle>
          <DialogDescription>
            Nothing changes until {date}. You keep {subscription.package.name} until then, and you
            can cancel the change any time before you pay for it. Pay for {target.name} by {date} so
            service isn&apos;t interrupted.
          </DialogDescription>
        </DialogHeader>
        <PriceLines
          lines={[
            {
              label: `From ${date}`,
              value: `${formatPaise(packagePrice(target, interval))} ${perInterval(interval)}`,
              strong: true,
            },
            { label: 'Due today', value: formatPaise(0) },
          ]}
        />
        {lost.length > 0 && (
          <p className="rounded-lg bg-amber-50 p-3 text-amber-950">
            From {date} these will be hidden: {lost.join(', ')}. Your data in them is kept, and
            comes back if you upgrade.
          </p>
        )}
        <DialogFooter>
          <Button size="lg" variant="outline" className="max-sm:h-11" onClick={onClose}>
            Keep {subscription.package.name}
          </Button>
          <Button size="lg" className="max-sm:h-11" disabled={schedule.isPending} onClick={submit}>
            {schedule.isPending ? 'Scheduling…' : 'Schedule downgrade'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
