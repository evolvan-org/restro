'use client';

import type { BillingIntervalValue, PackageSummary, SubscriptionResponse } from '@rms/api-contract';
import { Permission } from '@rms/permissions';
import { cn } from 'cn';
import { CalendarClock, Check } from 'lucide-react';
import { type ReactElement, useState } from 'react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { SegmentedControl } from '@/components/ui/segmented-control';
import usePermissions from '@/hooks/auth/usePermissions';
import { trialDaysLeft } from '@/lib/trial';
import { usePackages } from '@/services/api/requests/packages';
import {
  useCancelDowngrade,
  useCancelMandate,
  useChooseTrialPlan,
  useSubscription,
} from '@/services/api/requests/subscription';

import CheckoutDialog from './CheckoutDialog';
import DowngradeDialog from './DowngradeDialog';
import Invoices from './Invoices';
import {
  formatLastDay,
  formatPaise,
  formatPlanDate,
  hasBoughtPlan,
  intervalLabel,
  packagePrice,
  perInterval,
  planCardView,
  planEndsAt,
  planIncludes,
  withEndedState,
} from './plan-view';
import Refunds from './Refunds';

type OpenDialog = { kind: 'checkout' | 'schedule'; target: PackageSummary };

/** Plans and billing (design REST-164 §3.3): the current plan, all plans and invoices. */
export default function Plans(): ReactElement {
  const packages = usePackages();
  const subscription = useSubscription();
  const { can } = usePermissions();
  const canManage = can(Permission.SUBSCRIPTION_MANAGE);
  const [chosenInterval, setInterval] = useState<BillingIntervalValue | null>(null);
  const [dialog, setDialog] = useState<OpenDialog | null>(null);

  const sub = subscription.data && withEndedState(subscription.data);
  const plans = packages.data?.data;
  const interval = chosenInterval ?? sub?.interval ?? 'MONTHLY';
  const current = plans?.find((pkg) => pkg.id === sub?.package.id);
  const tryPlan = useChooseTrialPlan();
  const switchTrial = (target: PackageSummary): void =>
    tryPlan.mutate(
      { packageId: target.id },
      {
        onSuccess: (updated) => {
          toast.success(`You're trying ${updated.package.name} now.`);
          setDialog(null);
        },
      },
    );
  const failed = packages.isError || subscription.isError;

  const invoices = can(Permission.SUBSCRIPTION_READ) && <Invoices />;
  // An unpaid invoice comes before the plans.
  const invoicesFirst = sub?.state === 'LAPSED';

  return (
    <div className="@container flex w-full max-w-[1240px] flex-col gap-6 pb-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          Prices are per restaurant, plus 18% GST. Paid securely with Razorpay.
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <SegmentedControl
            idBase="plans-interval"
            aria-label="Billing cycle"
            value={interval}
            onChange={setInterval}
            options={[
              { value: 'MONTHLY', label: 'Monthly' },
              { value: 'ANNUAL', label: 'Annual' },
            ]}
          />
          <span className="text-xs font-semibold text-primary">Annual: 2 months free</span>
        </div>
      </div>

      {sub && <CurrentPlan subscription={sub} canManage={canManage} />}
      {sub?.pendingPackage && sub.state === 'ACTIVE' && (
        <ScheduledChange subscription={sub} canManage={canManage} />
      )}
      {invoicesFirst && invoices}

      {plans && sub ? (
        <div className="grid grid-cols-1 gap-4 @lg:grid-cols-2 @5xl:grid-cols-4">
          {plans.map((pkg) => (
            <PlanCard
              key={pkg.id}
              pkg={pkg}
              plans={plans}
              subscription={sub}
              // A withdrawn package isn't listed; every listed plan then counts as a larger one.
              current={current ?? { sortOrder: 0 }}
              interval={interval}
              canManage={canManage}
              busy={tryPlan.isPending}
              onAct={(kind) =>
                kind === 'try' ? switchTrial(pkg) : setDialog({ kind, target: pkg })
              }
            />
          ))}
        </div>
      ) : failed ? (
        <div role="alert" className="flex flex-col items-center gap-3 rounded-xl border p-10">
          <p className="font-semibold">Plans didn&apos;t load</p>
          <p className="text-sm text-muted-foreground">Your current plan isn&apos;t affected.</p>
          <Button
            variant="outline"
            onClick={() => {
              void packages.refetch();
              void subscription.refetch();
            }}
          >
            Try again
          </Button>
        </div>
      ) : (
        <div
          className="grid grid-cols-1 gap-4 @lg:grid-cols-2 @5xl:grid-cols-4"
          aria-label="Loading plans"
        >
          {Array.from({ length: 4 }, (_, index) => (
            <div key={index} className="h-[420px] animate-pulse rounded-xl bg-muted" />
          ))}
        </div>
      )}

      <p className="text-sm text-muted-foreground">
        {canManage || !sub ? '' : 'Only the account owner can change the plan. '}A free trial can
        switch plans at any time; its end date stays the same. The first invoice comes the day after
        it, then every month (or year) on that day, with 7 days to pay. Upgrades start straight
        away; you pay only the difference for the days left in this term. Downgrades start with the
        next invoice. Moving to a smaller plan hides modules but never deletes their data.
      </p>

      {!invoicesFirst && invoices}
      {canManage && <Refunds />}

      {dialog && sub && dialog.kind === 'checkout' && (
        <CheckoutDialog
          subscription={sub}
          current={current}
          target={dialog.target}
          interval={interval}
          onClose={() => setDialog(null)}
          // During the trial another plan can also be tried without paying for it yet.
          secondary={
            sub.state === 'TRIAL' && !sub.autoRenew && dialog.target.id !== sub.package.id ? (
              <Button
                type="button"
                size="lg"
                variant="outline"
                className="max-sm:h-11"
                disabled={tryPlan.isPending}
                onClick={() => switchTrial(dialog.target)}
              >
                Switch now, pay later
              </Button>
            ) : undefined
          }
        />
      )}
      {dialog && sub && dialog.kind === 'schedule' && (
        <DowngradeDialog
          subscription={sub}
          current={current}
          target={dialog.target}
          onClose={() => setDialog(null)}
        />
      )}
    </div>
  );
}

const LOCK_NOTES = {
  NONE: '',
  READ_ONLY: ' · read-only',
  FULL: ' · locked',
} as const;

function CurrentPlan({
  subscription: sub,
  canManage,
}: {
  subscription: SubscriptionResponse;
  canManage: boolean;
}): ReactElement {
  const turnOff = useCancelMandate();
  const due = sub.paymentDueBy;
  const lapsed = sub.state === 'LAPSED' && !due;
  const bought = hasBoughtPlan(sub);
  const endsAt = planEndsAt(sub);
  const daysLeft = endsAt ? trialDaysLeft(endsAt) : 0;
  const name = sub.complimentary
    ? `${sub.package.name} · complimentary`
    : bought && sub.interval
      ? `${sub.package.name} · ${intervalLabel(sub.interval)}`
      : `${sub.package.name} trial`;
  const price =
    bought && sub.interval && sub.pricePaise !== null
      ? `${formatPaise(sub.pricePaise)} ${perInterval(sub.interval)}`
      : sub.complimentary
        ? 'No charge'
        : 'Free trial';
  const renews = sub.autoRenew && !sub.pendingPackage;
  const paidLabel = sub.paymentRetrying ? 'Renewal due' : renews ? 'Renews on' : 'Paid until';
  const trialLabel = sub.paymentRetrying
    ? 'Payment due'
    : sub.autoRenew
      ? 'First payment on'
      : 'Trial ends';
  const dateLabel = due ? 'Pay by' : lapsed ? 'Ended' : bought ? paidLabel : trialLabel;
  const date = due
    ? formatLastDay(due)
    : endsAt
      ? `${sub.autoRenew ? formatPlanDate(endsAt) : formatLastDay(endsAt)}${
          lapsed
            ? LOCK_NOTES[sub.lock]
            : bought || sub.autoRenew
              ? ''
              : ` · ${daysLeft} ${daysLeft === 1 ? 'day' : 'days'} left`
        }`
      : 'No expiry';
  const facts = [
    { label: 'Current plan', value: lapsed ? `${name} (expired)` : name, large: true },
    { label: bought ? 'Price (locked)' : 'Price', value: price },
    { label: endsAt ? dateLabel : 'Ends', value: date, alert: lapsed || due !== null },
  ];

  return (
    <div className="flex flex-wrap items-center gap-x-8 gap-y-4 rounded-xl border bg-card px-5 py-4">
      <dl className="flex flex-[1_1_320px] flex-wrap items-center gap-x-8 gap-y-4">
        {facts.map(({ label, value, large, alert }) => (
          <div key={label} className={cn('flex flex-col gap-0.5', large && 'flex-[1_1_200px]')}>
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd
              className={cn(
                large ? 'text-lg font-bold' : 'text-sm font-semibold',
                alert && 'text-red-800',
              )}
            >
              {value}
            </dd>
          </div>
        ))}
      </dl>
      {canManage && sub.autoRenew && (
        <Button
          size="sm"
          variant="outline"
          className="max-md:h-11"
          disabled={turnOff.isPending}
          onClick={() =>
            turnOff.mutate(undefined, {
              onSuccess: (updated) =>
                toast.success(
                  updated.state !== 'LAPSED' && planEndsAt(updated)
                    ? `Auto-debit is off. ${updated.package.name} runs until ${formatPlanDate(planEndsAt(updated) ?? '')}.`
                    : 'Auto-debit is off.',
                ),
            })
          }
        >
          {turnOff.isPending ? 'Turning off…' : 'Turn off auto-debit'}
        </Button>
      )}
    </div>
  );
}

function ScheduledChange({
  subscription: sub,
  canManage,
}: {
  subscription: SubscriptionResponse;
  canManage: boolean;
}): ReactElement | null {
  const cancel = useCancelDowngrade();
  if (!sub.pendingPackage || !sub.pendingChangeAt) return null;

  return (
    <div
      role="status"
      className="flex flex-wrap items-center gap-3 rounded-xl border bg-secondary px-5 py-3 text-sm text-secondary-foreground"
    >
      <CalendarClock className="size-4" aria-hidden />
      <p className="flex-[1_1_240px]">
        You move to <b>{sub.pendingPackage.name}</b> on {formatPlanDate(sub.pendingChangeAt)}.{' '}
        {sub.package.name} stays on until then.
        {sub.pendingChangePaid && ' This is already paid for.'}
      </p>
      {canManage && !sub.pendingChangePaid && (
        <Button
          size="sm"
          variant="outline"
          className="max-md:h-11"
          disabled={cancel.isPending}
          onClick={() =>
            cancel.mutate(undefined, {
              onSuccess: () => toast.success(`Change cancelled. You stay on ${sub.package.name}.`),
            })
          }
        >
          {cancel.isPending ? 'Cancelling…' : 'Cancel change'}
        </Button>
      )}
    </div>
  );
}

function PlanCard({
  pkg,
  plans,
  subscription,
  current,
  interval,
  canManage,
  busy,
  onAct,
}: {
  pkg: PackageSummary;
  plans: readonly PackageSummary[];
  subscription: SubscriptionResponse;
  current: { sortOrder: number };
  interval: BillingIntervalValue;
  canManage: boolean;
  busy: boolean;
  onAct: (kind: OpenDialog['kind'] | 'try') => void;
}): ReactElement {
  const view = planCardView(subscription, current, pkg, interval);
  const { lead, items } = planIncludes(plans, pkg);
  const dark = pkg.isAllAccess;
  const muted = dark ? 'text-[#d9ccbe]' : 'text-muted-foreground';
  const { kind } = view;

  return (
    <section
      aria-label={pkg.name}
      className={cn(
        'flex flex-col gap-3.5 rounded-xl border p-5',
        dark ? 'bg-[#1c1410] text-[#fffbf5]' : 'bg-card',
        view.isCurrent && 'border-primary ring-1 ring-primary',
      )}
    >
      <div className="flex min-h-6 items-center justify-between gap-2">
        <h3 className="text-lg font-semibold">{pkg.name}</h3>
        {view.badge && (
          <span
            className={cn(
              'rounded-full px-2.5 py-0.5 text-xs font-semibold',
              dark ? 'bg-amber-500 text-[#1c1410]' : 'bg-[#1c1410] text-[#fffbf5]',
              subscription.state === 'LAPSED' &&
                view.badge !== 'Scheduled' &&
                'bg-red-100 text-red-800',
            )}
          >
            {view.badge}
          </span>
        )}
      </div>
      <p className={cn('min-h-10 text-sm', muted)}>{pkg.description}</p>
      <div>
        <p className="flex items-baseline gap-1">
          <span className="text-3xl font-bold tracking-tight tabular-nums">
            {formatPaise(packagePrice(pkg, interval))}
          </span>
          <span className={cn('text-sm', muted)}>{perInterval(interval)}</span>
        </p>
        <p className={cn('text-xs', muted)}>
          {interval === 'ANNUAL'
            ? `${formatPaise(Math.round(pkg.annualPricePaise / 12))} a month, billed yearly`
            : 'Billed monthly'}
        </p>
      </div>
      {canManage && (
        <Button
          size="lg"
          variant={view.primary ? 'default' : 'outline'}
          className={cn('w-full max-xl:h-11', !view.primary && dark && 'text-[#1c1410]')}
          disabled={kind === 'none' || (kind === 'try' && busy)}
          onClick={() => kind !== 'none' && onAct(kind)}
        >
          {view.label}
        </Button>
      )}
      <div className={cn('flex flex-col gap-2 border-t pt-3.5 text-sm', dark && 'border-white/15')}>
        <p className={cn('text-xs font-semibold', muted)}>{lead}</p>
        <ul className="flex flex-col gap-2">
          {items.map((item) => (
            <li key={item} className="flex items-start gap-2">
              <Check
                className={cn('mt-0.5 size-4 shrink-0', dark ? 'text-amber-500' : 'text-primary')}
                aria-hidden
              />
              {item}
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
