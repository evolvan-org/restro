import type { PackageSummary, SubscriptionResponse } from '@rms/api-contract';
import { Feature } from '@rms/entitlements';

import {
  formatPaise,
  hiddenModules,
  planCardView,
  planIncludes,
  renewalTarget,
  withEndedState,
} from './plan-view';

const NOW = new Date('2026-12-17T10:00:00Z');
const END = '2027-01-08T00:00:00.000Z';

const pkg = (
  id: string,
  name: string,
  sortOrder: number,
  features: PackageSummary['features'],
): PackageSummary => ({
  id,
  key: id,
  name,
  description: null,
  sortOrder,
  monthlyPricePaise: 1000,
  annualPricePaise: 10_000,
  isAllAccess: id === 'diamond',
  isActive: true,
  features,
});
const silver = pkg('silver', 'Silver', 1, []);
const gold = pkg('gold', 'Gold', 2, [Feature.WASTE]);
const platinum = pkg('platinum', 'Platinum', 3, [Feature.WASTE, Feature.WHATSAPP]);
const diamond = pkg('diamond', 'Diamond', 4, [
  Feature.WASTE,
  Feature.WHATSAPP,
  Feature.VOID_CONTROLS,
]);
const all = [silver, gold, platinum, diamond];
const ref = ({ id, key, name }: PackageSummary): SubscriptionResponse['package'] => ({
  id,
  key,
  name,
});

const onGold: SubscriptionResponse = {
  package: ref(gold),
  status: 'ACTIVE',
  state: 'ACTIVE',
  interval: 'MONTHLY',
  trialEndsAt: null,
  currentPeriodStart: '2026-12-08T00:00:00.000Z',
  currentPeriodEnd: END,
  complimentary: false,
  pendingPackage: null,
  pendingChangeAt: null,
  pendingChangePaid: false,
  autoRenew: false,
  paymentRetrying: false,
  paymentDueBy: null,
  planChosen: true,
  lock: 'NONE',
  locksAt: null,
  fullLockAt: null,
  pricePaise: 149_900,
};
const trial: SubscriptionResponse = {
  ...onGold,
  package: ref(diamond),
  status: 'TRIALING',
  state: 'TRIAL',
  interval: null,
  trialEndsAt: END,
  currentPeriodStart: null,
  currentPeriodEnd: null,
  pricePaise: null,
};
const scheduled = { ...onGold, pendingPackage: ref(silver), pendingChangeAt: END };

function actions(sub: SubscriptionResponse, interval: 'MONTHLY' | 'ANNUAL' = 'MONTHLY'): string[] {
  const current = all.find((p) => p.id === sub.package.id) as PackageSummary;
  return all.map((p) => {
    const view = planCardView(sub, current, p, interval, NOW);
    return `${view.kind}: ${view.label}`;
  });
}

describe('planCardView', () => {
  it.each<[string, SubscriptionResponse, string[]]>([
    [
      'trial',
      trial,
      [
        'try: Switch to Silver',
        'try: Switch to Gold',
        'try: Switch to Platinum',
        'none: First invoice 8 Jan 2027',
      ],
    ],
    [
      'trial whose first invoice is unpaid',
      { ...trial, state: 'LAPSED', paymentDueBy: '2027-01-16T00:00:00.000Z' },
      [
        'checkout: Switch to Silver',
        'checkout: Switch to Gold',
        'checkout: Switch to Platinum',
        'checkout: Pay for Diamond',
      ],
    ],
    [
      'downgrade on an unpaid invoice',
      { ...scheduled, state: 'LAPSED', paymentDueBy: '2027-01-16T00:00:00.000Z' },
      [
        'checkout: Pay for Silver',
        'checkout: Switch to Gold',
        'checkout: Switch to Platinum',
        'checkout: Switch to Diamond',
      ],
    ],
    [
      'trial with auto-debit on',
      { ...trial, autoRenew: true },
      [
        'checkout: Switch to Silver',
        'checkout: Switch to Gold',
        'checkout: Switch to Platinum',
        'none: First payment 8 Jan 2027',
      ],
    ],
    [
      'trial whose first charge is late',
      { ...trial, autoRenew: true, paymentRetrying: true },
      [
        'checkout: Switch to Silver',
        'checkout: Switch to Gold',
        'checkout: Switch to Platinum',
        'checkout: Pay for Diamond now',
      ],
    ],
    [
      'active',
      onGold,
      [
        'schedule: Downgrade to Silver',
        'none: Next invoice 8 Jan 2027',
        'checkout: Upgrade to Platinum',
        'checkout: Upgrade to Diamond',
      ],
    ],
    [
      'auto-debit on',
      { ...onGold, autoRenew: true },
      [
        'schedule: Downgrade to Silver',
        'none: Renews on 8 Jan 2027',
        'checkout: Upgrade to Platinum',
        'checkout: Upgrade to Diamond',
      ],
    ],
    [
      'auto-debit approved for a smaller plan',
      { ...scheduled, autoRenew: true },
      [
        'none: Starts 8 Jan 2027',
        'checkout: Keep Gold',
        'checkout: Upgrade to Platinum',
        'checkout: Upgrade to Diamond',
      ],
    ],
    [
      'renewal being retried',
      { ...onGold, autoRenew: true, paymentRetrying: true },
      [
        'checkout: Switch to Silver',
        'checkout: Pay for Gold now',
        'checkout: Switch to Platinum',
        'checkout: Switch to Diamond',
      ],
    ],
    [
      'downgrade scheduled',
      scheduled,
      [
        'none: Starts 8 Jan 2027',
        'none: Next invoice 8 Jan 2027',
        'checkout: Upgrade to Platinum',
        'checkout: Upgrade to Diamond',
      ],
    ],
    [
      'downgrade paid for',
      { ...scheduled, pendingChangePaid: true, currentPeriodEnd: '2027-02-08T00:00:00.000Z' },
      [
        'none: Starts 8 Jan 2027',
        'none: Your current plan',
        'none: Available from 8 Jan 2027',
        'none: Available from 8 Jan 2027',
      ],
    ],
    [
      'lapsed plan',
      { ...onGold, state: 'LAPSED' },
      [
        'checkout: Switch to Silver',
        'checkout: Renew Gold',
        'checkout: Switch to Platinum',
        'checkout: Switch to Diamond',
      ],
    ],
    [
      'lapsed trial',
      { ...trial, state: 'LAPSED' },
      [
        'checkout: Choose Silver',
        'checkout: Choose Gold',
        'checkout: Choose Platinum',
        'checkout: Choose Diamond',
      ],
    ],
    [
      'complimentary',
      {
        ...onGold,
        status: 'COMPLIMENTARY',
        complimentary: true,
        interval: null,
        currentPeriodEnd: null,
      },
      [
        'none: Included in your plan',
        'none: Your current plan',
        'checkout: Upgrade to Platinum',
        'checkout: Upgrade to Diamond',
      ],
    ],
  ])('%s', (_name, sub, expected) => {
    expect(actions(sub)).toEqual(expected);
  });

  it('offers annual billing on a monthly plan', () => {
    expect(actions(onGold, 'ANNUAL').slice(0, 2)).toEqual([
      'checkout: Downgrade to Silver',
      'checkout: Switch to annual billing',
    ]);
  });

  it('schedules a downgrade between annual terms', () => {
    const annual = { ...onGold, interval: 'ANNUAL' as const };
    const next = { currentPeriodStart: END, currentPeriodEnd: '2028-01-08T00:00:00.000Z' };
    expect(actions(annual, 'ANNUAL').slice(0, 2)).toEqual([
      'schedule: Downgrade to Silver',
      'checkout: Renew Gold',
    ]);
    expect(actions({ ...annual, ...next }, 'ANNUAL')[1]).toBe('none: Paid until 8 Jan 2028');
  });
});

describe('plan contents', () => {
  it('lists what each plan adds to the one below', () => {
    expect(planIncludes(all, platinum)).toEqual({
      lead: 'Everything in Gold, plus',
      items: ['WhatsApp messaging'],
    });
    expect(planIncludes(all, diamond).items).toContain('Every future module');
    expect(planIncludes(all, silver).lead).toBe('Includes');
  });

  it('names the modules a smaller plan hides', () => {
    expect(hiddenModules(platinum, gold)).toEqual(['WhatsApp messaging']);
  });
});

it('renews the scheduled plan after a lapse', () => {
  expect(renewalTarget(scheduled).name).toBe('Silver');
  expect(renewalTarget(onGold).name).toBe('Gold');
});

it('shows paise only when there are any', () => {
  expect(formatPaise(149_900)).toBe('₹1,499');
  expect(formatPaise(70_968)).toBe('₹709.68');
});

describe('withEndedState', () => {
  const ended = { ...trial, trialEndsAt: '2026-12-17T09:00:00.000Z' };

  it('treats an ended plan as lapsed before the lock, unless a charge is still being tried', () => {
    expect(withEndedState(trial, NOW).state).toBe('TRIAL');
    expect(withEndedState(ended, NOW).state).toBe('LAPSED');
    expect(withEndedState({ ...ended, paymentRetrying: true }, NOW).state).toBe('TRIAL');
  });
});
