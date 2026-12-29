import { ConflictException, ServiceUnavailableException } from '@nestjs/common';

import { FakePlatformPaymentGateway } from './fake-platform-payment.gateway';
import {
  actor,
  END,
  NEXT_END,
  NOW,
  onAnnualGold,
  onEndedTrial,
  onGold,
  onTrial,
  PACKAGES,
  PAST,
  setup,
} from './testing/subscriptions-setup';

const DAY_MS = 86_400_000;
const days = (from: Date, count: number): Date => new Date(from.getTime() + count * DAY_MS);
const IN_A_MONTH = new Date('2027-01-17T10:00:00Z');

beforeEach(() => jest.useFakeTimers({ now: NOW }));
afterEach(() => jest.useRealTimers());

describe('turning auto-debit on', () => {
  it('charges at once after the trial has ended', async () => {
    const { service, state, approve, applyPackageSnapshot } = setup(onEndedTrial());
    await approve('silver');
    expect(state.sub).toMatchObject({
      status: 'ACTIVE',
      package: PACKAGES.silver,
      interval: 'MONTHLY',
      pricePaise: 79_900,
      trialEndsAt: null,
      currentPeriodStart: NOW,
      currentPeriodEnd: IN_A_MONTH,
      graceUntil: days(IN_A_MONTH, 7),
    });
    expect(state.payments).toEqual([
      expect.objectContaining({ kind: 'NEW', totalPaise: 94_282, appliedAt: NOW }),
    ]);
    expect(applyPackageSnapshot).toHaveBeenCalledTimes(1);
    expect(await service.get('r1')).toMatchObject({ autoRenew: true, paymentRetrying: false });
  });

  it('restarts a lapsed plan from today, at its locked price', async () => {
    const { state, approve, applyPackageSnapshot } = setup(
      onGold({ currentPeriodEnd: PAST, pricePaise: 99_900 }),
    );
    await approve('gold');
    expect(state.sub).toMatchObject({ currentPeriodStart: NOW, pricePaise: 99_900 });
    expect(applyPackageSnapshot).not.toHaveBeenCalled();
  });

  it('charges nothing until a running term ends', async () => {
    const { mandates, state, approve, razorpay } = setup(onGold());
    await expect(mandates.start(actor, { packageId: 'gold' })).resolves.toMatchObject({
      firstChargeAt: END.toISOString(),
    });
    const id = await approve('gold');
    expect(state.payments).toHaveLength(0);
    expect(state.sub).toMatchObject({ currentPeriodEnd: END, graceUntil: days(END, 7) });
    await expect(mandates.start(actor, { packageId: 'gold' })).rejects.toBeInstanceOf(
      ConflictException,
    );

    jest.setSystemTime(new Date('2027-01-08T00:05:00Z'));
    await razorpay(id, 'charged');
    expect(state.sub).toMatchObject({ currentPeriodStart: END, currentPeriodEnd: NEXT_END });
  });

  it('reuses the open approval', async () => {
    const { mandates, state } = setup(onGold());
    const first = await mandates.start(actor, { packageId: 'gold' });
    await expect(mandates.start(actor, { packageId: 'gold' })).resolves.toEqual(first);
    expect(state.mandates).toHaveLength(1);
  });

  it('sends a larger plan through the upgrade payment first', async () => {
    const { mandates } = setup(onGold());
    await expect(mandates.start(actor, { packageId: 'platinum' })).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('asks the browser to wait while Razorpay has not recorded the approval', async () => {
    const { mandates, state } = setup(onEndedTrial());
    const { mandateId } = await mandates.start(actor, { packageId: 'gold' });
    await expect(mandates.confirm(actor, mandateId)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(state.sub).toMatchObject({ status: 'TRIALING', graceUntil: null });
  });
});

describe('during the free trial', () => {
  it('keeps the free days, switches to the approved plan, and charges when they end', async () => {
    const { mandates, service, state, approve, razorpay, applyPackageSnapshot } = setup(onTrial());
    await expect(mandates.start(actor, { packageId: 'gold' })).resolves.toMatchObject({
      firstChargeAt: END.toISOString(),
    });
    const id = await approve('gold');
    expect(state.payments).toHaveLength(0);
    expect(state.sub).toMatchObject({
      status: 'TRIALING',
      package: PACKAGES.gold,
      trialEndsAt: END,
      graceUntil: days(END, 7),
    });
    expect(applyPackageSnapshot).toHaveBeenCalledWith(expect.anything(), 'r1', 'gold');

    // The charge is late: nothing locks, and the month still starts when the trial ended.
    jest.setSystemTime(days(END, 2));
    await razorpay(id, 'pending');
    expect(await service.get('r1')).toMatchObject({ state: 'TRIAL', paymentRetrying: true });
    await razorpay(id, 'charged');
    expect(state.sub).toMatchObject({
      status: 'ACTIVE',
      trialEndsAt: null,
      currentPeriodStart: END,
      currentPeriodEnd: NEXT_END,
    });
    expect(state.payments).toEqual([expect.objectContaining({ kind: 'NEW' })]);
  });

  it('schedules the first charge for the end of a shortened test trial', async () => {
    const { mandates, service } = setup(onTrial({ planChosenAt: null }), undefined, 10 * 60_000);
    await service.chooseTrialPlan('r1', { packageId: 'silver' });
    await expect(mandates.start(actor, { packageId: 'silver' })).resolves.toMatchObject({
      firstChargeAt: '2026-12-17T10:10:00.000Z',
    });
  });

  it('checks with Razorpay before letting an owner pay a late first charge another way', async () => {
    const gateway = new FakePlatformPaymentGateway();
    const { mandates, state, approve } = setup(onTrial(), gateway);
    const id = await approve('gold');
    const remote = state.mandates.find((row) => row.id === id)!.gatewaySubscriptionId;
    await expect(mandates.start(actor, { packageId: 'gold' })).rejects.toThrow('already on');

    // Due, but not tried yet: paying now as well would charge twice.
    jest.setSystemTime(days(END, 1));
    await expect(mandates.start(actor, { packageId: 'gold' })).rejects.toThrow("hasn't tried");

    // It failed, and no webhook told us.
    gateway.simulateSubscription(remote, 'pending');
    await expect(mandates.start(actor, { packageId: 'gold' })).resolves.toMatchObject({
      firstChargeAt: null,
    });
  });

  it('is invoiced like any trial once auto-debit is turned off', async () => {
    const { mandates, service, state, approve } = setup(onTrial());
    await approve('silver');
    await mandates.turnOff('r1');
    expect(state.sub).toMatchObject({ status: 'TRIALING', trialEndsAt: END, graceUntil: null });
    // It ends on the 8th, so its invoice can be paid until the 15th.
    jest.setSystemTime(new Date('2027-01-15T22:00:00Z'));
    expect((await service.get('r1')).state).toBe('TRIAL');
    jest.setSystemTime(new Date('2027-01-15T22:30:00Z'));
    expect((await service.get('r1')).lock).toBe('FULL');
  });
});

describe('charges', () => {
  it('adds a month per charge, and nothing for a replay', async () => {
    const { mandates, state, approve, razorpay } = setup(onEndedTrial());
    const id = await approve('gold');
    jest.setSystemTime(new Date('2027-01-16T18:30:00Z'));
    await razorpay(id, 'charged');
    const renewed = state.sub;
    expect(renewed.currentPeriodEnd).toEqual(new Date('2027-02-17T10:00:00Z'));
    await mandates.sync(id);
    expect(state.sub).toEqual(renewed);
    expect(state.payments.map((row) => row.kind)).toEqual(['NEW', 'RENEWAL']);
  });

  it('keeps working while Razorpay retries, then renews without a gap', async () => {
    const { service, state, approve, razorpay, notify } = setup(onEndedTrial());
    const id = await approve('gold');
    jest.setSystemTime(days(IN_A_MONTH, 1));
    await razorpay(id, 'pending');
    await razorpay(id, 'pending');
    expect(await service.get('r1')).toMatchObject({ state: 'ACTIVE', paymentRetrying: true });
    expect(notify).toHaveBeenCalledTimes(1);

    // Retries outlast the normal grace; it follows them.
    jest.setSystemTime(days(IN_A_MONTH, 6.5));
    await razorpay(id, 'pending');
    jest.setSystemTime(days(IN_A_MONTH, 8));
    expect((await service.get('r1')).state).toBe('ACTIVE');
    await razorpay(id, 'charged');
    expect(state.sub).toMatchObject({
      currentPeriodStart: IN_A_MONTH,
      currentPeriodEnd: new Date('2027-02-17T10:00:00Z'),
    });
    expect((await service.get('r1')).paymentRetrying).toBe(false);
  });

  it('leaves the time to pay an invoice once Razorpay gives up, and tells the owner', async () => {
    const { service, approve, razorpay, notify } = setup(onEndedTrial());
    const id = await approve('gold');
    jest.setSystemTime(days(IN_A_MONTH, 3));
    await razorpay(id, 'halted');
    // The month ended on 17 January: 7 days, up to 04:00 after the last one.
    expect(await service.get('r1')).toMatchObject({
      state: 'ACTIVE',
      autoRenew: false,
      locksAt: '2027-01-24T22:30:00.000Z',
    });
    expect(notify).toHaveBeenCalledTimes(1);
    jest.setSystemTime(new Date('2027-01-24T22:00:00Z'));
    await razorpay(id, 'halted');
    jest.setSystemTime(new Date('2027-01-24T22:30:00Z'));
    expect(await service.get('r1')).toMatchObject({ state: 'LAPSED', lock: 'FULL' });

    // The owner starts over: the old one can never charge again.
    await approve('gold');
    expect((await service.get('r1')).state).toBe('ACTIVE');
  });
});

describe('changing plans', () => {
  it('keeps the larger plan until the first smaller charge succeeds', async () => {
    const { state, approve, razorpay, applyPackageSnapshot } = setup(onGold());
    const gold = await approve('gold');
    const silver = await approve('silver');
    expect(state.mandates.find((row) => row.id === gold)).toMatchObject({
      status: 'CANCELLED',
      gatewayCancelledAt: NOW,
    });
    expect(state.sub).toMatchObject({
      package: PACKAGES.gold,
      pendingPackageId: 'silver',
      pendingChangeAt: END,
    });
    jest.setSystemTime(new Date('2027-01-08T00:05:00Z'));
    await razorpay(silver, 'charged');
    expect(state.sub).toMatchObject({
      package: PACKAGES.silver,
      pricePaise: 79_900,
      pendingPackageId: null,
      currentPeriodEnd: NEXT_END,
    });
    expect(applyPackageSnapshot).toHaveBeenCalledWith(expect.anything(), 'r1', 'silver');
  });

  it('drops the smaller auto-debit when the downgrade is cancelled', async () => {
    const { service, state, approve } = setup(onGold());
    await approve('silver');
    await service.cancelDowngrade('r1');
    expect(state.mandates[0]?.status).toBe('CANCELLED');
    expect(state.sub).toMatchObject({ pendingPackageId: null, graceUntil: null });
  });

  it('stops the old amount when an upgrade is paid', async () => {
    const { state, approve, checkout, service } = setup(onGold());
    await approve('gold');
    const { paymentId } = await checkout('platinum', 'MONTHLY');
    await service.confirm(actor, await service.simulateCheckout(actor, { paymentId }));
    expect(state.mandates[0]?.status).toBe('CANCELLED');
    expect(state.sub).toMatchObject({ package: PACKAGES.platinum, graceUntil: null });
    await approve('platinum');
    expect(state.payments).toHaveLength(1);
    expect(state.sub.graceUntil).toEqual(days(END, 7));
  });

  it('leaves auto-debit running when an outdated payment arrives', async () => {
    const { state, approve, checkout, service } = setup(onEndedTrial());
    const { paymentId } = await checkout('diamond');
    await approve('gold');
    await expect(
      service.confirm(actor, await service.simulateCheckout(actor, { paymentId })),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(state.mandates[0]?.status).toBe('ACTIVE');
    expect(state.sub.graceUntil).not.toBeNull();
  });

  it('refunds an approval given after the plan changed, and leaves the live one alone', async () => {
    const { mandates, state, approve, service } = setup(onEndedTrial());
    const late = await mandates.start(actor, { packageId: 'diamond' });
    await approve('gold');
    const before = state.sub;
    await mandates.simulateApproval(actor, late.mandateId);
    for (let attempt = 0; attempt < 2; attempt += 1) {
      await expect(mandates.confirm(actor, late.mandateId)).rejects.toBeInstanceOf(
        ConflictException,
      );
    }
    expect(state.sub).toEqual(before);
    expect(state.mandates.map((row) => row.status)).toEqual(['CANCELLED', 'ACTIVE']);
    const { data } = await service.listPayments('r1');
    expect(data.map((row) => row.refundDue)).toEqual([false, true]);
  });
});

describe('turning auto-debit off', () => {
  it('runs to the paid end date, and refunds a charge that still comes in', async () => {
    const { mandates, state, approve, razorpay } = setup(onEndedTrial());
    const id = await approve('gold');
    await mandates.turnOff('r1');
    expect(state.sub).toMatchObject({ currentPeriodEnd: IN_A_MONTH, graceUntil: null });
    await expect(mandates.turnOff('r1')).rejects.toBeInstanceOf(ConflictException);

    const before = state.sub;
    await razorpay(id, 'charged');
    expect(state.sub).toEqual(before);
    expect(state.payments.at(-1)).toMatchObject({ appliedAt: null, refundDueAt: NOW });
  });

  it('retries a cancellation Razorpay refused', async () => {
    const { mandates, state, approve } = setup(onAnnualGold());
    const id = await approve('gold');
    const { gateway } = mandates as unknown as { gateway: { cancelSubscription: jest.Mock } };
    const cancel = jest.spyOn(gateway, 'cancelSubscription').mockRejectedValueOnce(new Error('x'));
    await mandates.turnOff('r1');
    const row = state.mandates.find((mandate) => mandate.id === id);
    expect(row).toMatchObject({ status: 'CANCELLED', gatewayCancelledAt: null });
    await mandates.closeAtGateway();
    expect(cancel).toHaveBeenCalledTimes(2);
    expect(row?.gatewayCancelledAt).toEqual(NOW);
  });
});
