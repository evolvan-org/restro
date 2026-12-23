import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';

import type { Actor } from '../common/auth/authenticated-request';
import type { EntitlementsRepository } from '../entitlements/entitlements.repository';
import { FakePlatformPaymentGateway } from './fake-platform-payment.gateway';
import type { PlatformPaymentGateway } from './platform-payment.gateway';
import type {
  PackageRecord,
  PaymentRecord,
  SubscriptionRecord,
  SubscriptionsRepository,
} from './subscriptions.repository';
import { SubscriptionsService } from './subscriptions.service';

const NOW = new Date('2026-12-17T10:00:00Z');
const START = new Date('2026-12-08T00:00:00Z');
const END = new Date('2027-01-08T00:00:00Z');
const NEXT_END = new Date('2027-02-08T00:00:00Z');
const PAST = new Date('2026-12-11T00:00:00Z');
const actor = { userId: 'owner', restaurantId: 'r1' } as Actor;

const pkg = (id: string, sortOrder: number, monthlyPricePaise: number): PackageRecord => ({
  id,
  key: id,
  name: id,
  sortOrder,
  isActive: true,
  monthlyPricePaise,
  annualPricePaise: monthlyPricePaise * 10,
});
const PACKAGES = {
  silver: pkg('silver', 1, 79_900),
  gold: pkg('gold', 2, 149_900),
  platinum: pkg('platinum', 3, 249_900),
  diamond: pkg('diamond', 4, 399_900),
};

function onGold(overrides: Partial<SubscriptionRecord> = {}): SubscriptionRecord {
  return {
    status: 'ACTIVE',
    interval: 'MONTHLY',
    pricePaise: 149_900,
    trialEndsAt: null,
    currentPeriodStart: START,
    currentPeriodEnd: END,
    pendingPackageId: null,
    pendingChangeAt: null,
    pendingPackage: null,
    package: PACKAGES.gold,
    ...overrides,
  } as SubscriptionRecord;
}

/** An in-memory stand-in for the two tables, so the tests check the resulting state. */
function setup(
  initial: SubscriptionRecord,
  gateway: PlatformPaymentGateway | null = new FakePlatformPaymentGateway(),
) {
  const packages: Record<string, PackageRecord> = PACKAGES;
  const state = { sub: initial, payments: [] as (PaymentRecord & { appliedAt: Date | null })[] };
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
        createdAt: new Date(),
        package: packages[packageId] as PaymentRecord['package'],
      };
      state.payments.push(row);
      return Promise.resolve(row);
    },
    listPayments: () => Promise.resolve(state.payments.filter((row) => row.status === 'CAPTURED')),
    findPayment: (_restaurantId: string, id: string) => Promise.resolve(payment(id)),
    findPaymentById: (_tx: unknown, id: string) => Promise.resolve(payment(id)),
    markCaptured: (_tx: unknown, id: string, gatewayPaymentId: string, capturedAt: Date) => {
      const row = payment(id);
      if (row?.status !== 'CREATED') return Promise.resolve(false);
      Object.assign(row, { status: 'CAPTURED', gatewayPaymentId, capturedAt });
      return Promise.resolve(true);
    },
    updatePayment: (_tx: unknown, id: string, data: object) =>
      Promise.resolve(void Object.assign(payment(id) ?? {}, data)),
    updateSubscription: (_tx: unknown, _id: string, data: object) => update(data),
    schedulePending: (_tx: unknown, _id: string, pendingPackageId: string, pendingChangeAt: Date) =>
      update({ pendingPackageId, pendingChangeAt }),
    clearPending: () => update({ pendingPackageId: null, pendingChangeAt: null }),
    findDueChanges: () => Promise.resolve(['r1']),
    findWaitingPayment: (_tx: unknown, _id: string, packageId: string) =>
      Promise.resolve(
        state.payments.find(
          (row) =>
            row.status === 'CAPTURED' &&
            !row.appliedAt &&
            !row.refundDueAt &&
            row.package.id === packageId,
        ) ?? null,
      ),
  };
  const applyPackageSnapshot = jest.fn().mockResolvedValue(undefined);
  const service = new SubscriptionsService(
    repository as unknown as SubscriptionsRepository,
    { applyPackageSnapshot } as unknown as EntitlementsRepository,
    gateway,
  );
  const checkout = (packageId: string, interval: 'MONTHLY' | 'ANNUAL' = 'MONTHLY') =>
    service.startCheckout(actor, { packageId, interval });
  const pay = async (packageId: string, interval: 'MONTHLY' | 'ANNUAL' = 'MONTHLY') => {
    const { paymentId } = await checkout(packageId, interval);
    const confirmation = await service.simulateCheckout(actor, { paymentId });
    await service.confirm(actor, confirmation);
    return confirmation;
  };
  return { service, state, applyPackageSnapshot, checkout, pay };
}

beforeEach(() => jest.useFakeTimers({ now: NOW }));
afterEach(() => jest.useRealTimers());

describe('buying', () => {
  it('charges the prorated difference for an upgrade and unlocks it at once', async () => {
    const { state, checkout, pay, applyPackageSnapshot } = setup(onGold());
    await expect(checkout('platinum')).resolves.toMatchObject({
      amountPaise: 83_742,
      quote: { kind: 'UPGRADE', amountPaise: 70_968, gstPaise: 12_774 },
    });
    await pay('platinum');
    expect(state.sub).toMatchObject({
      package: PACKAGES.platinum,
      pricePaise: 249_900,
      currentPeriodStart: START,
      currentPeriodEnd: END,
    });
    expect(applyPackageSnapshot).toHaveBeenCalledWith(expect.anything(), 'r1', 'platinum');
  });

  it('starts a term now when a trial buys a smaller package', async () => {
    const { state, pay, applyPackageSnapshot } = setup(
      onGold({
        status: 'TRIALING',
        package: PACKAGES.diamond,
        interval: null,
        pricePaise: null,
        trialEndsAt: END,
        currentPeriodStart: null,
        currentPeriodEnd: null,
      }),
    );
    await pay('silver');
    expect(state.sub).toMatchObject({
      status: 'ACTIVE',
      package: PACKAGES.silver,
      trialEndsAt: null,
      currentPeriodStart: NOW,
      currentPeriodEnd: new Date('2027-01-17T10:00:00Z'),
    });
    expect(applyPackageSnapshot).toHaveBeenCalledTimes(1);
  });

  it('renews from the current end and keeps the locked price and modules', async () => {
    const { state, pay, applyPackageSnapshot } = setup(onGold({ pricePaise: 99_900 }));
    await pay('gold');
    expect(state.payments[0]).toMatchObject({ amountPaise: 99_900, periodStart: END });
    expect(state.sub).toMatchObject({ pricePaise: 99_900, currentPeriodEnd: NEXT_END });
    expect(applyPackageSnapshot).not.toHaveBeenCalled();
    await expect(pay('gold')).rejects.toBeInstanceOf(ConflictException);
  });

  it('restarts a lapsed plan from the payment, not from the old end', async () => {
    const { service, state, pay } = setup(onGold({ currentPeriodEnd: PAST }));
    expect((await service.get('r1')).state).toBe('LAPSED');
    await pay('gold');
    expect(state.sub).toMatchObject({
      currentPeriodStart: NOW,
      currentPeriodEnd: new Date('2027-01-17T10:00:00Z'),
    });
    expect((await service.get('r1')).state).toBe('ACTIVE');
  });

  it('reuses the open order for the same purchase', async () => {
    const { state, checkout } = setup(onGold());
    const [first, second] = [await checkout('platinum'), await checkout('platinum')];
    expect(second.gatewayOrderId).toBe(first.gatewayOrderId);
    expect(state.payments).toHaveLength(1);
  });

  it('refuses to sell a downgrade mid-term', async () => {
    await expect(setup(onGold()).checkout('silver')).rejects.toBeInstanceOf(ConflictException);
  });

  it('has no checkout and no simulated payments without a gateway', async () => {
    const { service, checkout } = setup(onGold(), null);
    await expect(checkout('platinum')).rejects.toBeInstanceOf(ServiceUnavailableException);
    await expect(service.simulateCheckout(actor, { paymentId: 'p1' })).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});

describe('capturing', () => {
  it('changes nothing the second time', async () => {
    const { service, state, pay, applyPackageSnapshot } = setup(onGold());
    const { paymentId, gatewayPaymentId } = await pay('gold');
    const after = state.sub;
    await service.capturePayment(paymentId, gatewayPaymentId);
    expect(state.sub).toBe(after);
    expect(applyPackageSnapshot).not.toHaveBeenCalled();
  });

  it('rejects a bad signature', async () => {
    const { service, state, checkout } = setup(onGold());
    const { paymentId } = await checkout('platinum');
    const confirmation = await service.simulateCheckout(actor, { paymentId });
    await expect(
      service.confirm(actor, { ...confirmation, signature: 'nope' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.confirm(actor, { ...confirmation, gatewayPaymentId: 'pay_other' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(state.sub.package.id).toBe('gold');
  });

  describe('a checkout opened before the plan changed', () => {
    /** Pays the checkout opened first, and expects it to be kept for a refund instead of applied. */
    async function expectRefund(
      { service, state, applyPackageSnapshot }: ReturnType<typeof setup>,
      paymentId: string,
    ): Promise<void> {
      const before = state.sub;
      applyPackageSnapshot.mockClear();
      const confirmation = await service.simulateCheckout(actor, { paymentId });
      // Confirming again must not report success either.
      for (let attempt = 0; attempt < 2; attempt += 1) {
        await expect(service.confirm(actor, confirmation)).rejects.toBeInstanceOf(
          ConflictException,
        );
      }
      expect(state.sub).toBe(before);
      expect(applyPackageSnapshot).not.toHaveBeenCalled();
      expect(state.payments.find((row) => row.id === paymentId)).toMatchObject({
        status: 'CAPTURED',
        appliedAt: null,
        refundDueAt: expect.any(Date),
      });
      const { data } = await service.listPayments('r1');
      expect(data.find((row) => row.id === paymentId)?.refundDue).toBe(true);
    }

    it('never lets a slower, smaller upgrade replace a larger one', async () => {
      const context = setup(onGold());
      const slow = await context.checkout('platinum');
      await context.pay('diamond');
      await expectRefund(context, slow.paymentId);
    });

    it('does not stretch a cheap upgrade over a term renewed since', async () => {
      const lastDay = new Date('2026-12-18T10:00:00Z');
      const context = setup(
        onGold({ interval: 'ANNUAL', pricePaise: 1_499_000, currentPeriodEnd: lastDay }),
      );
      const cheap = await context.checkout('diamond');
      await context.pay('gold', 'ANNUAL');
      await expectRefund(context, cheap.paymentId);
      // A new checkout is priced for the renewed term.
      expect((await context.checkout('diamond')).amountPaise).toBeGreaterThan(cheap.amountPaise);
    });

    it('does not put a second purchase from a trial on top of the first', async () => {
      const context = setup(
        onGold({
          status: 'TRIALING',
          package: PACKAGES.diamond,
          interval: null,
          pricePaise: null,
          trialEndsAt: END,
          currentPeriodStart: null,
          currentPeriodEnd: null,
        }),
      );
      const monthly = await context.checkout('diamond');
      await context.pay('silver', 'ANNUAL');
      await expectRefund(context, monthly.paymentId);
    });

    it('does not take an upgrade for a term that has ended', async () => {
      const context = setup(onGold());
      const late = await context.checkout('platinum');
      jest.setSystemTime(new Date('2027-01-08T00:30:00Z'));
      await expectRefund(context, late.paymentId);
    });

    it('never switches a paid downgrade to the refunded checkout', async () => {
      const context = setup(onGold());
      await context.service.scheduleDowngrade('r1', { packageId: 'silver' });
      const annual = await context.checkout('silver', 'ANNUAL');
      await context.pay('silver');
      await expectRefund(context, annual.paymentId);
      jest.setSystemTime(new Date('2027-01-08T00:30:00Z'));
      await expect(context.service.applyPaidChanges()).resolves.toBe(1);
      expect(context.state.sub).toMatchObject({ interval: 'MONTHLY', pricePaise: 79_900 });
    });
  });

  it('still renews when the term ends between checkout and payment', async () => {
    const { service, state, checkout } = setup(onGold());
    const { paymentId } = await checkout('gold');
    const paidAt = new Date('2027-01-08T00:30:00Z');
    jest.setSystemTime(paidAt);
    await service.confirm(actor, await service.simulateCheckout(actor, { paymentId }));
    expect(state.sub).toMatchObject({ package: PACKAGES.gold, currentPeriodStart: paidAt });
  });
});

describe('scheduling a downgrade', () => {
  it('only accepts a smaller package, and changes nothing yet', async () => {
    const { service, state } = setup(onGold());
    for (const packageId of ['gold', 'platinum']) {
      await expect(service.scheduleDowngrade('r1', { packageId })).rejects.toBeInstanceOf(
        ConflictException,
      );
    }
    await expect(service.scheduleDowngrade('r1', { packageId: 'silver' })).resolves.toMatchObject({
      package: { id: 'gold' },
      pendingPackage: { id: 'silver' },
      pendingChangeAt: END.toISOString(),
      pendingChangePaid: false,
    });
    await service.cancelDowngrade('r1');
    expect(state.sub).toMatchObject({ pendingPackageId: null, pendingChangeAt: null });
  });

  it('needs a running paid term', async () => {
    const { service } = setup(onGold({ currentPeriodEnd: PAST }));
    await expect(service.scheduleDowngrade('r1', { packageId: 'silver' })).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('keeps the larger package until the term ends when paid early, then switches', async () => {
    const { service, state, pay, applyPackageSnapshot } = setup(onGold());
    await service.scheduleDowngrade('r1', { packageId: 'silver' });
    await pay('silver');
    expect(state.sub).toMatchObject({
      package: PACKAGES.gold,
      pricePaise: 149_900,
      currentPeriodEnd: NEXT_END,
      pendingChangeAt: END,
    });
    expect(applyPackageSnapshot).not.toHaveBeenCalled();
    await expect(service.cancelDowngrade('r1')).rejects.toBeInstanceOf(ConflictException);
    await expect(service.applyPaidChanges()).resolves.toBe(0);

    jest.setSystemTime(new Date('2027-01-08T00:30:00Z'));
    expect((await service.get('r1')).state).toBe('ACTIVE');
    await expect(service.applyPaidChanges()).resolves.toBe(1);
    expect(state.sub).toMatchObject({
      package: PACKAGES.silver,
      pricePaise: 79_900,
      currentPeriodStart: END,
      currentPeriodEnd: NEXT_END,
      pendingPackageId: null,
    });
    expect(applyPackageSnapshot).toHaveBeenCalledWith(expect.anything(), 'r1', 'silver');
    await expect(service.applyPaidChanges()).resolves.toBe(0);
  });

  it('applies the smaller package at once when paid after the term ended', async () => {
    const { state, pay, applyPackageSnapshot } = setup(
      onGold({ currentPeriodEnd: PAST, pendingPackageId: 'silver', pendingChangeAt: PAST }),
    );
    await pay('silver');
    expect(state.sub).toMatchObject({ package: PACKAGES.silver, pendingPackageId: null });
    expect(applyPackageSnapshot).toHaveBeenCalledWith(expect.anything(), 'r1', 'silver');
  });

  it('drops the unpaid downgrade when the owner upgrades instead', async () => {
    const { service, state, pay } = setup(onGold());
    await service.scheduleDowngrade('r1', { packageId: 'silver' });
    await pay('platinum');
    expect(state.sub).toMatchObject({ package: PACKAGES.platinum, pendingPackageId: null });
  });
});
