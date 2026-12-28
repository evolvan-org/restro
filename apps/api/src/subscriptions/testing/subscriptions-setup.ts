import type { ConfigService } from '@nestjs/config';
import { termEnd } from '@rms/entitlements';

import type { Actor } from '../../common/auth/authenticated-request';
import type { EntitlementsRepository } from '../../entitlements/entitlements.repository';
import { FakePlatformPaymentGateway } from '../fake-platform-payment.gateway';
import type { InvoiceRecord, InvoicesRepository, NewInvoice } from '../invoices.repository';
import { InvoicesService } from '../invoices.service';
import { isApprovedMandate, isLiveMandate } from '../mandate-status';
import type { MandateRecord, MandatesRepository } from '../mandates.repository';
import { MandatesService } from '../mandates.service';
import type { PlanMessagesService } from '../plan-messages.service';
import type { PlatformPaymentGateway } from '../platform-payment.gateway';
import type { SubscriptionCustomersService } from '../subscription-customers.service';
import type {
  PackageRecord,
  PaymentRecord,
  SubscriptionRecord,
  SubscriptionsRepository,
} from '../subscriptions.repository';
import { SubscriptionsService } from '../subscriptions.service';

export const NOW = new Date('2026-12-17T10:00:00Z');
export const START = new Date('2026-12-08T00:00:00Z');
export const END = new Date('2027-01-08T00:00:00Z');
export const NEXT_END = new Date('2027-02-08T00:00:00Z');
export const PAST = new Date('2026-12-11T00:00:00Z');
export const actor = { userId: 'owner', restaurantId: 'r1' } as Actor;

const pkg = (id: string, sortOrder: number, monthlyPricePaise: number): PackageRecord => ({
  id,
  key: id,
  name: id,
  sortOrder,
  isActive: true,
  monthlyPricePaise,
  annualPricePaise: monthlyPricePaise * 10,
});
export const PACKAGES = {
  silver: pkg('silver', 1, 79_900),
  gold: pkg('gold', 2, 149_900),
  platinum: pkg('platinum', 3, 249_900),
  diamond: pkg('diamond', 4, 399_900),
};

export function onGold(overrides: Partial<SubscriptionRecord> = {}): SubscriptionRecord {
  return {
    status: 'ACTIVE',
    interval: 'MONTHLY',
    pricePaise: 149_900,
    trialEndsAt: null,
    currentPeriodStart: START,
    currentPeriodEnd: END,
    graceUntil: null,
    fullLockAt: null,
    planChosenAt: START,
    billingDay: null,
    restaurant: { timezone: 'Asia/Kolkata', dayClosingCutoffMinute: 240 },
    pendingPackageId: null,
    pendingChangeAt: null,
    pendingPackage: null,
    package: PACKAGES.gold,
    ...overrides,
  } as SubscriptionRecord;
}

export const onAnnualGold = (overrides: Partial<SubscriptionRecord> = {}): SubscriptionRecord =>
  onGold({ interval: 'ANNUAL', pricePaise: 1_499_000, ...overrides });

/** On a free Diamond trial. */
export const onTrial = (overrides: Partial<SubscriptionRecord> = {}): SubscriptionRecord =>
  onGold({
    status: 'TRIALING',
    package: PACKAGES.diamond,
    interval: null,
    pricePaise: null,
    trialEndsAt: END,
    currentPeriodStart: null,
    currentPeriodEnd: null,
    ...overrides,
  });

export const onEndedTrial = (): SubscriptionRecord => onTrial({ trialEndsAt: PAST });

/** An in-memory stand-in for the two tables, so the tests check the resulting state. */
export function setup(
  initial: SubscriptionRecord | null,
  gateway: PlatformPaymentGateway | null = new FakePlatformPaymentGateway(),
  trialPeriodMs?: number,
) {
  const packages: Record<string, PackageRecord> = PACKAGES;
  const state = {
    // Null only until a plan is picked; tests that start there read it afterwards.
    sub: initial as SubscriptionRecord,
    payments: [] as (PaymentRecord & { appliedAt: Date | null; mandateId?: string | null })[],
    mandates: [] as (MandateRecord & { createdAt: Date })[],
    invoices: [] as InvoiceRecord[],
  };
  const update = (data: Partial<SubscriptionRecord> & { packageId?: string }): Promise<void> => {
    const { packageId, ...rest } = data;
    const next = { ...state.sub, ...rest };
    if (packageId) next.package = packages[packageId] as SubscriptionRecord['package'];
    next.pendingPackage = next.pendingPackageId
      ? (packages[next.pendingPackageId] as SubscriptionRecord['pendingPackage'])
      : null;
    state.sub = next;
    return Promise.resolve();
  };
  const payment = (id: string) => state.payments.find((row) => row.id === id) ?? null;
  const claimed = new Set<string>();
  const repository = {
    transaction: (work: (tx: unknown) => unknown) => work({}),
    lockRestaurant: jest.fn(),
    findByRestaurant: () => Promise.resolve(state.sub),
    findPackage: (id: string) => Promise.resolve(packages[id] ?? null),
    findOpenPayment: (match: Partial<PaymentRecord> & { packageId: string }) =>
      Promise.resolve(
        state.payments.find(
          (row) =>
            row.status === 'CREATED' &&
            row.package.id === match.packageId &&
            row.interval === match.interval &&
            row.totalPaise === match.totalPaise &&
            row.basePackageId === match.basePackageId &&
            row.basePeriodEnd?.getTime() === match.basePeriodEnd?.getTime(),
        ) ?? null,
      ),
    createPayment: ({ packageId, ...data }: PaymentRecord & { packageId: string }) => {
      const row = {
        ...data,
        status: 'CREATED' as const,
        gatewayPaymentId: null,
        capturedAt: null,
        appliedAt: null,
        refundDueAt: null,
        refundedAt: null,
        createdAt: new Date(),
        package: packages[packageId] as PaymentRecord['package'],
      };
      state.payments.push(row);
      return Promise.resolve(row);
    },
    listPayments: () => Promise.resolve(state.payments.filter((row) => row.status === 'CAPTURED')),
    findPayment: (_restaurantId: string, id: string) => Promise.resolve(payment(id)),
    findPaymentById: (id: string) => Promise.resolve(payment(id)),
    markCaptured: (_tx: unknown, id: string, gatewayPaymentId: string, capturedAt: Date) => {
      const row = payment(id);
      if (!row || row.status === 'CAPTURED') return Promise.resolve(false);
      Object.assign(row, { status: 'CAPTURED', gatewayPaymentId, capturedAt });
      return Promise.resolve(true);
    },
    updatePayment: (_tx: unknown, id: string, data: object) =>
      Promise.resolve(void Object.assign(payment(id) ?? {}, data)),
    createSubscription: (
      _tx: unknown,
      { restaurantId: _id, ...data }: { restaurantId: string },
    ) => {
      state.sub = onTrial({ trialEndsAt: null });
      return update(data);
    },
    updateSubscription: (_tx: unknown, _id: string, data: object) => update(data),
    schedulePending: (_tx: unknown, _id: string, pendingPackageId: string, pendingChangeAt: Date) =>
      update({ pendingPackageId, pendingChangeAt }),
    clearPending: () => update({ pendingPackageId: null, pendingChangeAt: null }),
    findContact: () =>
      Promise.resolve({ id: 'r1', name: 'Spice Hub', timezone: 'Asia/Kolkata', users: [] }),
    claimReminder: (_id: string, end: Date, days: number) => {
      const key = `${end.getTime()}|${days}`;
      const isNew = !claimed.has(key);
      claimed.add(key);
      return Promise.resolve(isNew);
    },
    findDueChanges: () => Promise.resolve(['r1']),
    findWaitingPayment: (_tx: unknown, _id: string, packageId: string) =>
      Promise.resolve(
        state.payments.find(
          (row) =>
            row.status === 'CAPTURED' &&
            !row.appliedAt &&
            !row.refundDueAt &&
            !row.mandateId &&
            row.package.id === packageId,
        ) ?? null,
      ),
  };
  const invoice = (id: string) => state.invoices.find((row) => row.id === id);
  const openInvoice = () => state.invoices.find((row) => row.status === 'OPEN') ?? null;
  const invoicesRepository = {
    create: (_tx: unknown, financialYear: string, data: NewInvoice) => {
      const count = state.invoices.length + 1;
      const row = {
        dueAt: null,
        paidAt: null,
        cancelledAt: null,
        cancelReason: null,
        status: 'OPEN',
        payments: [],
        ...data,
        id: `invoice-${count}`,
        number: `RST/${financialYear}/${String(count).padStart(6, '0')}`,
      } as unknown as InvoiceRecord;
      state.invoices.push(row);
      return Promise.resolve(row);
    },
    findBuyer: () =>
      Promise.resolve({ name: 'Spice Hub', address: 'Pune', gstNumber: '27AAAAA0000A1Z5' }),
    findOpen: () => Promise.resolve(openInvoice()),
    existsForPeriod: (_tx: unknown, _id: string, periodStart: Date) =>
      Promise.resolve(
        state.invoices.some(
          (row) =>
            row.status !== 'CANCELLED' &&
            row.kind !== 'UPGRADE' &&
            row.periodStart.getTime() === periodStart.getTime(),
        ),
      ),
    list: () => Promise.resolve([...state.invoices].reverse()),
    find: (_restaurantId: string, id: string) => Promise.resolve(invoice(id) ?? null),
    markPaid: (_tx: unknown, id: string, paidAt: Date) =>
      Promise.resolve(void Object.assign(invoice(id) ?? {}, { status: 'PAID', paidAt })),
    cancel: (_tx: unknown, id: string, cancelReason: string, cancelledAt: Date) =>
      Promise.resolve(
        void Object.assign(invoice(id) ?? {}, { status: 'CANCELLED', cancelReason, cancelledAt }),
      ),
    findToBill: (now: Date) => {
      const end = termEnd(state.sub);
      return Promise.resolve(end && end <= now ? ['r1'] : []);
    },
    findAllOpen: () => {
      const users = [{ id: 'owner', name: 'Asha', email: 'asha@example.test', phone: null }];
      const restaurant = { id: 'r1', name: 'Spice Hub', timezone: 'Asia/Kolkata', users };
      const open = openInvoice();
      return Promise.resolve(open ? [{ ...open, restaurant }] : []);
    },
  };
  const applyPackageSnapshot = jest.fn().mockResolvedValue(undefined);
  const mandate = (id: string) => state.mandates.find((row) => row.id === id) ?? null;
  const mandatesRepository = {
    create: ({ packageId, ...data }: MandateRecord & { packageId: string }) => {
      const row = {
        ...data,
        status: 'CREATED' as const,
        gatewayCancelledAt: null,
        createdAt: new Date(),
        package: packages[packageId] as MandateRecord['package'],
      };
      state.mandates.push(row);
      return Promise.resolve(row);
    },
    findOpen: (match: MandateRecord & { packageId: string }) =>
      Promise.resolve(
        state.mandates.find(
          (row) =>
            row.status === 'CREATED' &&
            row.package.id === match.packageId &&
            row.startAt?.getTime() === match.startAt?.getTime(),
        ) ?? null,
      ),
    findForRestaurant: (_restaurantId: string, id: string) => Promise.resolve(mandate(id)),
    findById: (id: string) => Promise.resolve(mandate(id) && { ...mandate(id) }),
    findLive: () =>
      Promise.resolve(state.mandates.find((row) => isLiveMandate(row.status)) ?? null),
    update: (id: string, data: object) =>
      Promise.resolve(void Object.assign(mandate(id) ?? {}, data)),
    cancelApproved: (
      _tx: unknown,
      _id: string,
      { exceptId, packageId }: { exceptId?: string; packageId?: string } = {},
    ) => {
      const rows = state.mandates.filter(
        (row) =>
          isApprovedMandate(row.status) &&
          row.id !== exceptId &&
          (!packageId || row.package.id === packageId),
      );
      for (const row of rows) row.status = 'CANCELLED';
      return Promise.resolve(rows.length);
    },
    findUnclosed: () =>
      Promise.resolve(
        state.mandates.filter((row) => row.status === 'CANCELLED' && !row.gatewayCancelledAt),
      ),
    findPlanId: () => Promise.resolve(null),
    savePlan: jest.fn().mockResolvedValue(undefined),
    hasPayment: (id: string) => Promise.resolve(state.payments.some((row) => row.mandateId === id)),
    findRecordedPayments: () =>
      Promise.resolve(new Set(state.payments.map((row) => row.gatewayPaymentId))),
    recordPayment: (_tx: unknown, { packageId, ...data }: PaymentRecord & { packageId: string }) =>
      Promise.resolve(
        void state.payments.push({
          ...data,
          id: `charge-${state.payments.length + 1}`,
          refundedAt: null,
          createdAt: new Date(),
          package: packages[packageId] as PaymentRecord['package'],
        } as (typeof state.payments)[number]),
      ),
  };
  const entitlements = { applyPackageSnapshot } as unknown as EntitlementsRepository;
  const notify = jest.fn().mockResolvedValue(undefined);
  const ensureCustomer = jest.fn().mockResolvedValue(undefined);
  const customers = {
    ensure: ensureCustomer,
  } as unknown as SubscriptionCustomersService;
  const mandates = new MandatesService(
    mandatesRepository as unknown as MandatesRepository,
    repository as unknown as SubscriptionsRepository,
    entitlements,
    { send: notify } as unknown as PlanMessagesService,
    customers,
    gateway,
    trialPeriodMs,
  );
  const invoices = new InvoicesService(
    invoicesRepository as unknown as InvoicesRepository,
    repository as unknown as SubscriptionsRepository,
    { send: notify } as unknown as PlanMessagesService,
    { get: () => undefined } as unknown as ConfigService,
  );
  const service = new SubscriptionsService(
    repository as unknown as SubscriptionsRepository,
    entitlements,
    mandates,
    customers,
    invoices,
    gateway,
    trialPeriodMs,
  );
  const checkout = (packageId: string, interval: 'MONTHLY' | 'ANNUAL' = 'ANNUAL') =>
    service.startCheckout(actor, { packageId, interval });
  const pay = async (packageId: string, interval: 'MONTHLY' | 'ANNUAL' = 'ANNUAL') => {
    const { paymentId } = await checkout(packageId, interval);
    const confirmation = await service.simulateCheckout(actor, { paymentId });
    await service.confirm(actor, confirmation);
    return confirmation;
  };
  /** Starts auto-debit and approves it, as the owner does in Razorpay Checkout. */
  const approve = async (packageId: string): Promise<string> => {
    const { mandateId } = await mandates.start(actor, { packageId });
    await mandates.simulateApproval(actor, mandateId);
    await mandates.confirm(actor, mandateId);
    return mandateId;
  };
  /** Something happens at Razorpay, and we hear about it. */
  const razorpay = async (
    mandateId: string,
    event: Parameters<FakePlatformPaymentGateway['simulateSubscription']>[1],
  ): Promise<void> => {
    if (gateway instanceof FakePlatformPaymentGateway) {
      gateway.simulateSubscription(mandate(mandateId)?.gatewaySubscriptionId ?? '', event);
    }
    await mandates.sync(mandateId);
  };
  return {
    service,
    invoices,
    mandates,
    state,
    applyPackageSnapshot,
    notify,
    ensureCustomer,
    checkout,
    pay,
    approve,
    razorpay,
  };
}
