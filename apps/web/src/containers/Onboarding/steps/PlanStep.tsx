'use client';

import type { BillingIntervalValue, PackageSummary } from '@rms/api-contract';
import { TRIAL_DAYS } from '@rms/entitlements';
import { cn } from 'cn';
import { ArrowRight, Check, CircleCheck } from 'lucide-react';
import { type ReactElement, useState } from 'react';

import { SegmentedControl } from '@/components/ui/segmented-control';
import CheckoutDialog from '@/containers/Plans/CheckoutDialog';
import {
  formatLastDay,
  formatPaise,
  formatPlanDate,
  hasBoughtPlan,
  packagePrice,
  perInterval,
  planIncludes,
} from '@/containers/Plans/plan-view';
import { usePackages } from '@/services/api/requests/packages';
import { useChooseTrialPlan, useSubscription } from '@/services/api/requests/subscription';

import Shell from '../Shell';
import { Alert, btn } from '../ui/kit';
import { useStepNavigation } from '../useStepNavigation';

/** First step of setup: a plan to try for free, or a year paid in advance. */
export default function PlanStep(): ReactElement {
  const nav = useStepNavigation('plan');
  const packages = usePackages();
  const { data: sub } = useSubscription();
  const choose = useChooseTrialPlan();
  const [picked, setPicked] = useState<string | null>(null);
  const [interval, setInterval] = useState<BillingIntervalValue>('MONTHLY');
  const [paying, setPaying] = useState(false);

  const plans = packages.data?.data ?? [];
  const selectedId = picked ?? (sub?.planChosen ? sub.package.id : null);
  const selected = plans.find((pkg) => pkg.id === selectedId);
  // Auto-debit approved, a year paid or a plan given by Restro: there is nothing left to choose here.
  const settled = sub && (sub.autoRenew || sub.complimentary || hasBoughtPlan(sub));
  const busy = choose.isPending || nav.busy;

  /** The first choice starts the trial; picking the same plan again changes nothing. */
  const start = async (then: () => void | Promise<void>): Promise<void> => {
    if (!selected || sub === undefined) return;
    if (!sub?.planChosen || sub.package.id !== selected.id) {
      try {
        await choose.mutateAsync({ packageId: selected.id });
      } catch {
        return; // The error is already on screen.
      }
    }
    await then();
  };

  if (sub && settled) {
    const firstCharge = sub.trialEndsAt ?? sub.currentPeriodStart;
    return (
      <Shell
        step="plan"
        title="Your plan"
        footer={{
          onBack: nav.back,
          primary: (
            <button
              type="button"
              className={btn('primary')}
              disabled={busy}
              onClick={() => void nav.next()}
            >
              Continue
              <ArrowRight aria-hidden />
            </button>
          ),
        }}
      >
        <Alert tone="ok" icon={<CircleCheck aria-hidden />}>
          <b>You&apos;re on {sub.package.name}.</b>{' '}
          {sub.autoRenew
            ? `Your first payment is on ${formatPlanDate(firstCharge ?? '')}.`
            : sub.currentPeriodEnd
              ? `It is paid until ${formatLastDay(sub.currentPeriodEnd)}.`
              : 'There is nothing to pay.'}{' '}
          You can change it any time in Settings → Plans and billing.
        </Alert>
      </Shell>
    );
  }

  return (
    <Shell
      step="plan"
      title="Choose your plan"
      description={`Every plan is free for ${TRIAL_DAYS} days. You can switch at any time.`}
      headerRight={
        <SegmentedControl
          idBase="setup-plan-interval"
          aria-label="Billing cycle"
          value={interval}
          onChange={setInterval}
          options={[
            { value: 'MONTHLY', label: 'Monthly' },
            { value: 'ANNUAL', label: 'Annual' },
          ]}
        />
      }
      width="wide"
      footer={{
        onBack: nav.back,
        ...(interval === 'ANNUAL' && {
          secondary: (
            <button
              type="button"
              className={btn()}
              disabled={!selected || busy}
              onClick={() => void start(() => setPaying(true))}
            >
              Pay for a year now
            </button>
          ),
        }),
        primary: (
          <button
            type="button"
            className={cn(btn('primary'), 'max-sm:grow')}
            disabled={!selected || busy}
            onClick={() => void start(nav.next)}
          >
            Start free trial
            <ArrowRight aria-hidden />
          </button>
        ),
      }}
    >
      {packages.isError ? (
        <Alert tone="bad" role="alert">
          <p>Plans didn&apos;t load.</p>
          <button
            type="button"
            className={btn('default', 'sm')}
            onClick={() => void packages.refetch()}
          >
            Try again
          </button>
        </Alert>
      ) : (
        <div
          role="radiogroup"
          aria-label="Plan"
          className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4"
        >
          {plans.map((pkg) => (
            <PlanOption
              key={pkg.id}
              pkg={pkg}
              plans={plans}
              interval={interval}
              checked={pkg.id === selectedId}
              onSelect={() => setPicked(pkg.id)}
            />
          ))}
        </div>
      )}
      <Alert>
        <p>
          <b>Nothing to pay today.</b> Your first invoice comes the day after your {TRIAL_DAYS} free
          days, then every month on that day. You have 7 days to pay each one.
        </p>
        <p>
          If an invoice isn&apos;t paid in time, Restro locks for your whole team until it is. Your
          data is kept. You can also pay for a year in advance; it starts after the free days.
        </p>
      </Alert>
      {paying && sub && selected && (
        <CheckoutDialog
          subscription={sub}
          current={plans.find((pkg) => pkg.id === sub.package.id)}
          target={selected}
          interval={interval}
          onClose={() => setPaying(false)}
          onPaid={() => {
            setPaying(false);
            void nav.next();
          }}
        />
      )}
    </Shell>
  );
}

function PlanOption({
  pkg,
  plans,
  interval,
  checked,
  onSelect,
}: {
  pkg: PackageSummary;
  plans: readonly PackageSummary[];
  interval: BillingIntervalValue;
  checked: boolean;
  onSelect: () => void;
}): ReactElement {
  const { lead, items } = planIncludes(plans, pkg);
  return (
    <label
      className={cn(
        'flex cursor-pointer flex-col gap-3 rounded-[10px] border bg-card p-5 has-focus-visible:outline-3 has-focus-visible:outline-offset-2 has-focus-visible:outline-indigo-600',
        checked ? 'border-primary ring-1 ring-primary' : 'border-border hover:border-input',
      )}
    >
      <span className="flex items-center justify-between gap-2">
        <span className="text-base font-semibold">{pkg.name}</span>
        <input
          type="radio"
          name="setup-plan"
          className="size-4 accent-primary"
          checked={checked}
          onChange={onSelect}
        />
      </span>
      <span>
        <span className="flex items-baseline gap-1">
          <span className="text-2xl font-bold tabular-nums">
            {formatPaise(packagePrice(pkg, interval))}
          </span>
          <span className="text-[13px] text-muted-foreground">{perInterval(interval)} + GST</span>
        </span>
        <span className="text-[13px] text-muted-foreground">after {TRIAL_DAYS} free days</span>
      </span>
      <span className="flex flex-col gap-1.5 border-t border-border pt-3 text-[13px]">
        <span className="font-semibold text-muted-foreground">{lead}</span>
        {items.map((item) => (
          <span key={item} className="flex items-start gap-2">
            <Check className="mt-0.5 size-3.5 flex-none text-primary" aria-hidden />
            {item}
          </span>
        ))}
      </span>
    </label>
  );
}
