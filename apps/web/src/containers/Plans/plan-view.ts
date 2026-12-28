import type {
  BillingIntervalValue,
  PackageSummary,
  SubscriptionResponse,
  SubscriptionSummary,
} from '@rms/api-contract';
import { FEATURE_META } from '@rms/entitlements';

const CORE_MODULES = [
  'Floor board and tables',
  'Reservations',
  'Orders and KOT',
  'Billing',
  'Menu and guests',
  'Roles and staff',
];

/** "₹1,499" or "₹709.68". */
export function formatPaise(paise: number): string {
  const digits = paise % 100 === 0 ? 0 : 2;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(paise / 100);
}

/** "8 Jan 2027". */
export function formatPlanDate(iso: string): string {
  return new Date(iso).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

/** The last day of something that ends at `iso`, which is often midnight: "24 Dec 2026". */
export function formatLastDay(iso: string): string {
  return formatPlanDate(new Date(new Date(iso).getTime() - 1).toISOString());
}

export function intervalLabel(interval: BillingIntervalValue): string {
  return interval === 'ANNUAL' ? 'annual' : 'monthly';
}

export function perInterval(interval: BillingIntervalValue): string {
  return interval === 'ANNUAL' ? '/ year' : '/ month';
}

export function packagePrice(
  pkg: Pick<PackageSummary, 'monthlyPricePaise' | 'annualPricePaise'>,
  interval: BillingIntervalValue,
): number {
  return interval === 'ANNUAL' ? pkg.annualPricePaise : pkg.monthlyPricePaise;
}

/** A trial or free plan has no billing term, so there is nothing to renew. */
export function hasBoughtPlan(
  sub: Pick<SubscriptionSummary, 'interval' | 'complimentary'>,
): boolean {
  return sub.interval !== null && !sub.complimentary;
}

/** When the trial or paid term ends (or ended). */
export function planEndsAt(
  sub: Pick<SubscriptionSummary, 'interval' | 'complimentary' | 'trialEndsAt' | 'currentPeriodEnd'>,
): string | null {
  if (sub.complimentary) return null;
  return hasBoughtPlan(sub) ? sub.currentPeriodEnd : sub.trialEndsAt;
}

/**
 * An ended plan keeps working while its invoice can be paid (`paymentDueBy`), but there is nothing
 * left to switch or prorate: it can only be bought again.
 */
export function withEndedState<T extends SubscriptionSummary>(sub: T, now: Date = new Date()): T {
  const endsAt = planEndsAt(sub);
  const ended = endsAt !== null && new Date(endsAt) <= now && !sub.paymentRetrying;
  return ended ? { ...sub, state: 'LAPSED' } : sub;
}

/** What a lapsed restaurant renews: the smaller plan it had scheduled, or the one it was on. */
export function renewalTarget(
  sub: Pick<SubscriptionSummary, 'package' | 'pendingPackage'>,
): SubscriptionSummary['package'] {
  return sub.pendingPackage ?? sub.package;
}

export type PlanAction = {
  /** `try` switches a trial for free; `none` is a disabled button that explains the card's state. */
  kind: 'checkout' | 'schedule' | 'try' | 'none';
  label: string;
  primary: boolean;
};

export type PlanCardView = PlanAction & { badge: string | null; isCurrent: boolean };

/** The badge and button of one plan card, for the plan and billing interval being viewed. */
export function planCardView(
  sub: SubscriptionResponse,
  current: { sortOrder: number },
  pkg: Pick<PackageSummary, 'id' | 'name' | 'sortOrder'>,
  interval: BillingIntervalValue,
  now: Date = new Date(),
): PlanCardView {
  const isCurrent = pkg.id === sub.package.id;
  const isHigher = pkg.sortOrder > current.sortOrder;
  const isPending = pkg.id === sub.pendingPackage?.id;
  const card = (
    kind: PlanAction['kind'],
    label: string,
    options: { primary?: boolean; badge?: string } = {},
  ): PlanCardView => ({
    kind,
    label,
    primary: options.primary ?? false,
    badge: options.badge ?? (isCurrent ? 'Current plan' : isPending ? 'Scheduled' : null),
    isCurrent,
  });

  if (sub.state === 'TRIAL') {
    if (!isCurrent) {
      const free = interval === 'MONTHLY' && !sub.autoRenew;
      return card(free ? 'try' : 'checkout', `Switch to ${pkg.name}`);
    }
    if (sub.paymentRetrying) {
      return card('checkout', `Pay for ${pkg.name} now`, { primary: true, badge: 'Payment due' });
    }
    if (!sub.autoRenew) {
      return interval === 'ANNUAL'
        ? card('checkout', 'Pay for a year', { primary: true, badge: 'On trial' })
        : card('none', `First invoice ${formatPlanDate(sub.trialEndsAt ?? '')}`, {
            badge: 'On trial',
          });
    }
    return interval === 'ANNUAL'
      ? card('checkout', 'Switch to annual billing', { badge: 'On trial' })
      : card('none', `First payment ${formatPlanDate(sub.trialEndsAt ?? '')}`, {
          badge: 'On trial',
        });
  }

  if (sub.paymentDueBy) {
    if (pkg.id !== renewalTarget(sub).id) return card('checkout', `Switch to ${pkg.name}`);
    return card('checkout', `Pay for ${pkg.name}`, { primary: true, badge: 'Payment due' });
  }

  if (sub.state === 'LAPSED') {
    if (!hasBoughtPlan(sub)) {
      return card('checkout', `Choose ${pkg.name}`, isCurrent ? { badge: 'Trial ended' } : {});
    }
    const primary = pkg.id === renewalTarget(sub).id;
    return isCurrent
      ? card('checkout', `Renew ${pkg.name}`, { primary, badge: 'Expired plan' })
      : card('checkout', `Switch to ${pkg.name}`, { primary });
  }

  const endsAt = planEndsAt(sub);
  if (!endsAt) {
    // Complimentary, or no end date: only a larger plan is worth paying for.
    if (isCurrent) return card('none', 'Your current plan');
    return isHigher
      ? card('checkout', `Upgrade to ${pkg.name}`, { primary: true })
      : card('none', 'Included in your plan');
  }

  if (sub.pendingChangePaid && sub.pendingChangeAt) {
    const date = formatPlanDate(sub.pendingChangeAt);
    if (isCurrent) return card('none', 'Your current plan');
    return card('none', isPending ? `Starts ${date}` : `Available from ${date}`);
  }

  const renewed =
    sub.currentPeriodStart !== null && new Date(sub.currentPeriodStart).getTime() > now.getTime();
  if (sub.paymentRetrying) {
    // The term is over, so there is nothing to prorate: any plan starts a new term.
    return isCurrent
      ? card('checkout', `Pay for ${pkg.name} now`, { primary: true, badge: 'Payment due' })
      : card('checkout', `Switch to ${pkg.name}`);
  }
  if (isCurrent && interval === 'MONTHLY') {
    if (!sub.autoRenew) return card('none', `Next invoice ${formatPlanDate(endsAt)}`);
    return sub.pendingPackage
      ? card('checkout', `Keep ${pkg.name}`)
      : card('none', `Renews on ${formatPlanDate(endsAt)}`);
  }
  if (isCurrent) {
    if (renewed) return card('none', `Paid until ${formatLastDay(endsAt)}`);
    return card(
      'checkout',
      sub.interval === 'ANNUAL' ? `Renew ${pkg.name}` : 'Switch to annual billing',
    );
  }
  if (isHigher) return card('checkout', `Upgrade to ${pkg.name}`, { primary: true });
  if (isPending) {
    const date = formatPlanDate(sub.pendingChangeAt ?? endsAt);
    const settled = renewed || interval === 'MONTHLY';
    return settled ? card('none', `Starts ${date}`) : card('checkout', `Pay for ${pkg.name}`);
  }
  // The smaller plan is on the next invoice; going from monthly to a year of it is paid now.
  const kind = interval === 'ANNUAL' && sub.interval === 'MONTHLY' ? 'checkout' : 'schedule';
  return card(kind, `Downgrade to ${pkg.name}`);
}

/** What the card lists, as additions to the next smaller plan ("Everything in Gold, plus"). */
export function planIncludes(
  packages: readonly PackageSummary[],
  pkg: PackageSummary,
): { lead: string; items: string[] } {
  const smaller = packages
    .filter((other) => other.sortOrder < pkg.sortOrder)
    .filter((other) => other.features.every((feature) => pkg.features.includes(feature)))
    .sort((a, b) => b.sortOrder - a.sortOrder)[0];
  const added = pkg.features
    .filter((feature) => !smaller?.features.includes(feature))
    .map((feature) => FEATURE_META[feature].label);
  const items = pkg.isAllAccess ? [...added, 'Every future module'] : added;
  return smaller
    ? { lead: `Everything in ${smaller.name}, plus`, items }
    : { lead: 'Includes', items: [...CORE_MODULES, ...items] };
}

/** Labels of the modules that disappear when moving from one plan to another. */
export function hiddenModules(
  from: Pick<PackageSummary, 'features'> | { features: PackageSummary['features'] },
  to: Pick<PackageSummary, 'features'>,
): string[] {
  return from.features
    .filter((feature) => !to.features.includes(feature))
    .map((feature) => FEATURE_META[feature].label);
}
