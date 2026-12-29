import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';

import {
  actor,
  END,
  NOW,
  onAnnualGold,
  onEndedTrial,
  onGold,
  onTrial,
  PACKAGES,
  PAST,
  setup,
  START,
} from './testing/subscriptions-setup';

const NEXT_YEAR = new Date('2028-01-08T00:00:00Z');

beforeEach(() => jest.useFakeTimers({ now: NOW }));
afterEach(() => jest.useRealTimers());

describe('choosing a plan to try', () => {
  it('starts the trial on the first choice, and later only switches it', async () => {
    const { service, state, applyPackageSnapshot } = setup(
      onTrial({ planChosenAt: null, trialEndsAt: PAST }),
    );
    await service.chooseTrialPlan('r1', { packageId: 'silver' });
    // Free for the rest of the 17th and 14 full days: the first invoice comes on 1 January.
    const trialEndsAt = new Date('2027-01-01T00:00:00+05:30');
    expect(state.sub).toMatchObject({
      package: PACKAGES.silver,
      planChosenAt: NOW,
      trialEndsAt,
    });
    jest.setSystemTime(new Date('2026-12-20T10:00:00Z'));
    await service.chooseTrialPlan('r1', { packageId: 'gold' });
    expect(state.sub).toMatchObject({ package: PACKAGES.gold, planChosenAt: NOW, trialEndsAt });
    expect(applyPackageSnapshot).toHaveBeenCalledTimes(2);
  });

  it('has no plan or Razorpay customer until one is picked in setup', async () => {
    const { service, state, ensureCustomer, applyPackageSnapshot } = setup(null);
    await expect(service.get('r1')).rejects.toBeInstanceOf(NotFoundException);
    expect(ensureCustomer).not.toHaveBeenCalled();
    await service.chooseTrialPlan('r1', { packageId: 'silver' });
    expect(state.sub).toMatchObject({
      status: 'TRIALING',
      package: PACKAGES.silver,
      planChosenAt: NOW,
      trialEndsAt: new Date('2027-01-01T00:00:00+05:30'),
    });
    expect(applyPackageSnapshot).toHaveBeenCalledWith(expect.anything(), 'r1', 'silver');
    expect(ensureCustomer).toHaveBeenCalledWith('r1');
  });

  it.each([
    ['the trial has ended', onEndedTrial()],
    ['a plan is paid for', onGold()],
    ['auto-debit is on', onTrial({ graceUntil: END })],
  ])('refuses once %s', async (_name, sub) => {
    const { service, state } = setup(sub);
    await expect(service.chooseTrialPlan('r1', { packageId: 'silver' })).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(state.sub).toBe(sub);
  });
});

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

  it('adds a year after the free days when a trial buys one', async () => {
    const { state, service, pay, checkout } = setup(onTrial());
    await pay('silver');
    expect(state.sub).toMatchObject({
      status: 'ACTIVE',
      package: PACKAGES.silver,
      trialEndsAt: END,
      currentPeriodStart: END,
      currentPeriodEnd: NEXT_YEAR,
    });
    await expect(pay('silver')).rejects.toBeInstanceOf(ConflictException);
    // The whole year's difference, but nothing for the free days before it.
    await expect(checkout('gold')).resolves.toMatchObject({
      quote: { kind: 'UPGRADE', amountPaise: 700_000 },
    });
    expect((await service.get('r1')).state).toBe('ACTIVE');
  });

  it('starts a term now when an ended trial buys a smaller package', async () => {
    const { state, pay, applyPackageSnapshot } = setup(onEndedTrial());
    await pay('silver');
    expect(state.sub).toMatchObject({
      status: 'ACTIVE',
      package: PACKAGES.silver,
      trialEndsAt: null,
      currentPeriodStart: NOW,
      currentPeriodEnd: new Date('2027-12-17T10:00:00Z'),
    });
    expect(applyPackageSnapshot).toHaveBeenCalledTimes(1);
  });

  it('renews from the current end and keeps the locked price and modules', async () => {
    const { state, pay, applyPackageSnapshot } = setup(onAnnualGold({ pricePaise: 999_000 }));
    await pay('gold');
    expect(state.payments[0]).toMatchObject({ amountPaise: 999_000, periodStart: END });
    expect(state.sub).toMatchObject({ pricePaise: 999_000, currentPeriodEnd: NEXT_YEAR });
    expect(applyPackageSnapshot).not.toHaveBeenCalled();
    await expect(pay('gold')).rejects.toBeInstanceOf(ConflictException);
  });

  it('restarts a lapsed plan from the payment, not from the old end', async () => {
    const { service, state, pay } = setup(
      onAnnualGold({ currentPeriodEnd: new Date('2026-12-01T00:00:00Z') }),
    );
    expect((await service.get('r1')).state).toBe('LAPSED');
    await pay('gold');
    expect(state.sub).toMatchObject({
      currentPeriodStart: NOW,
      currentPeriodEnd: new Date('2027-12-17T10:00:00Z'),
    });
    expect((await service.get('r1')).state).toBe('ACTIVE');
  });

  it('reuses the open order for the same purchase', async () => {
    const { state, checkout } = setup(onGold());
    const [first, second] = [await checkout('platinum'), await checkout('platinum')];
    expect(second.gatewayOrderId).toBe(first.gatewayOrderId);
    expect(state.payments).toHaveLength(1);
  });

  it('refuses to sell an annual downgrade mid-term', async () => {
    await expect(setup(onAnnualGold()).checkout('silver')).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('has nothing to sell for a month that is already paid', async () => {
    const { checkout } = setup(onGold());
    await expect(checkout('gold', 'MONTHLY')).rejects.toBeInstanceOf(ConflictException);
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
    const { paymentId, gatewayPaymentId } = await pay('platinum');
    const after = state.sub;
    applyPackageSnapshot.mockClear();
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
      const context = setup(onAnnualGold({ currentPeriodEnd: lastDay }));
      const cheap = await context.checkout('diamond');
      await context.pay('gold', 'ANNUAL');
      await expectRefund(context, cheap.paymentId);
      // A new checkout is priced for the renewed term.
      expect((await context.checkout('diamond')).amountPaise).toBeGreaterThan(cheap.amountPaise);
    });

    it('does not put a second purchase from a trial on top of the first', async () => {
      const context = setup(onTrial());
      const diamond = await context.checkout('diamond');
      await context.pay('silver');
      await expectRefund(context, diamond.paymentId);
    });

    it('does not take an upgrade for a term that has ended', async () => {
      const context = setup(onGold());
      const late = await context.checkout('platinum');
      jest.setSystemTime(new Date('2027-01-08T00:30:00Z'));
      await expectRefund(context, late.paymentId);
    });

    it('never switches a paid downgrade to the refunded checkout', async () => {
      const context = setup(onAnnualGold());
      await context.service.scheduleDowngrade('r1', { packageId: 'silver' });
      const renewal = await context.checkout('gold');
      await context.pay('silver');
      await expectRefund(context, renewal.paymentId);
      jest.setSystemTime(new Date('2027-01-08T00:30:00Z'));
      await expect(context.service.applyPaidChanges()).resolves.toBe(1);
      expect(context.state.sub).toMatchObject({ package: PACKAGES.silver, pricePaise: 799_000 });
    });
  });

  it('still renews when the term ends between checkout and payment', async () => {
    const { service, state, checkout } = setup(onAnnualGold());
    const { paymentId } = await checkout('gold');
    const paidAt = new Date('2027-01-08T00:30:00Z');
    jest.setSystemTime(paidAt);
    await service.confirm(actor, await service.simulateCheckout(actor, { paymentId }));
    expect(state.sub).toMatchObject({ package: PACKAGES.gold, currentPeriodStart: paidAt });
  });
});

it('still settles money that arrives after the reconciler gave up', async () => {
  const { service, state, checkout } = setup(onAnnualGold());
  const { paymentId } = await checkout('gold');
  Object.assign(state.payments[0] ?? {}, { status: 'FAILED' });
  await service.capturePayment(paymentId, 'pay_late');
  expect(state.payments[0]).toMatchObject({ status: 'CAPTURED', appliedAt: NOW });
  expect(state.sub.currentPeriodEnd).toEqual(NEXT_YEAR);
});

describe('scheduling a downgrade', () => {
  it('only accepts a smaller package, and changes nothing yet', async () => {
    const { service, state } = setup(onAnnualGold());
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

  it('works on monthly plans too', async () => {
    const { service } = setup(onGold());
    await expect(service.scheduleDowngrade('r1', { packageId: 'silver' })).resolves.toMatchObject({
      pendingPackage: { id: 'silver' },
      pendingChangeAt: END.toISOString(),
    });
  });

  it('needs a running paid term', async () => {
    const { service } = setup(onAnnualGold({ currentPeriodEnd: PAST }));
    await expect(service.scheduleDowngrade('r1', { packageId: 'silver' })).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('keeps the larger package until the term ends when paid early, then switches', async () => {
    const { service, state, pay, applyPackageSnapshot } = setup(onAnnualGold());
    await service.scheduleDowngrade('r1', { packageId: 'silver' });
    await pay('silver');
    expect(state.sub).toMatchObject({
      package: PACKAGES.gold,
      pricePaise: 1_499_000,
      currentPeriodEnd: NEXT_YEAR,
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
      pricePaise: 799_000,
      currentPeriodStart: END,
      currentPeriodEnd: NEXT_YEAR,
      pendingPackageId: null,
    });
    expect(applyPackageSnapshot).toHaveBeenCalledWith(expect.anything(), 'r1', 'silver');
    await expect(service.applyPaidChanges()).resolves.toBe(0);
  });

  it('applies the smaller package at once when paid after the term ended', async () => {
    const { state, pay, applyPackageSnapshot } = setup(
      onAnnualGold({ currentPeriodEnd: PAST, pendingPackageId: 'silver', pendingChangeAt: PAST }),
    );
    await pay('silver');
    expect(state.sub).toMatchObject({ package: PACKAGES.silver, pendingPackageId: null });
    expect(applyPackageSnapshot).toHaveBeenCalledWith(expect.anything(), 'r1', 'silver');
  });

  it('drops the unpaid downgrade when the owner upgrades instead', async () => {
    const { service, state, pay } = setup(onAnnualGold());
    await service.scheduleDowngrade('r1', { packageId: 'silver' });
    await pay('platinum');
    expect(state.sub).toMatchObject({ package: PACKAGES.platinum, pendingPackageId: null });
  });
});
