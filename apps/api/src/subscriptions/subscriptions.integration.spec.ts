import { randomUUID } from 'node:crypto';

import type { ConfigService } from '@nestjs/config';

import type { Actor } from '../common/auth/authenticated-request';
import { PrismaService } from '../common/database/prisma.service';
import { EntitlementsRepository } from '../entitlements/entitlements.repository';
import { FakePlatformPaymentGateway } from './fake-platform-payment.gateway';
import { InvoicesRepository } from './invoices.repository';
import { InvoicesService } from './invoices.service';
import { MandatesRepository } from './mandates.repository';
import { MandatesService } from './mandates.service';
import type { PlanMessagesService } from './plan-messages.service';
import { SubscriptionCustomersService } from './subscription-customers.service';
import { SubscriptionsRepository } from './subscriptions.repository';
import { SubscriptionsService } from './subscriptions.service';

const databaseUrl = process.env.RESERVATION_TEST_DATABASE_URL;
const describeWithPostgres = databaseUrl ? describe : describe.skip;
const DAY_MS = 86_400_000;

describeWithPostgres('Subscriptions in PostgreSQL', () => {
  const prisma = new PrismaService({ datasourceUrl: databaseUrl });
  const repository = new SubscriptionsRepository(prisma);
  const gateway = new FakePlatformPaymentGateway();
  const entitlements = new EntitlementsRepository(prisma);
  const mandatesRepository = new MandatesRepository(prisma);
  const customers = new SubscriptionCustomersService(repository, gateway);
  const mandates = new MandatesService(
    mandatesRepository,
    repository,
    entitlements,
    { send: jest.fn() } as unknown as PlanMessagesService,
    customers,
    gateway,
  );
  const invoicesRepository = new InvoicesRepository(prisma);
  const invoices = new InvoicesService(
    invoicesRepository,
    repository,
    { send: jest.fn() } as unknown as PlanMessagesService,
    { get: () => undefined } as unknown as ConfigService,
  );
  const service = new SubscriptionsService(
    repository,
    entitlements,
    mandates,
    customers,
    invoices,
    gateway,
  );
  const packages: Record<string, string> = {};
  let actor: Actor;

  const features = async (): Promise<string[]> =>
    (
      await prisma.restaurantEntitlement.findMany({
        where: { restaurantId: actor.restaurantId },
        orderBy: { featureKey: 'asc' },
      })
    ).map((row) => `${row.source}:${row.featureKey}`);
  const pay = async (key: string): Promise<{ paymentId: string; gatewayPaymentId: string }> => {
    const { paymentId } = await service.startCheckout(actor, {
      packageId: packages[key] as string,
      interval: 'ANNUAL',
    });
    return service.simulateCheckout(actor, { paymentId });
  };

  beforeAll(async () => {
    for (const { id, key } of await prisma.package.findMany()) packages[key] = id;
  });

  beforeEach(async () => {
    const restaurant = await prisma.restaurant.create({
      data: { name: `Subscriptions ${randomUUID()}` },
    });
    actor = { userId: randomUUID(), restaurantId: restaurant.id } as Actor;
    await prisma.restaurantSubscription.create({
      data: {
        restaurantId: restaurant.id,
        packageId: packages.gold as string,
        status: 'ACTIVE',
        interval: 'ANNUAL',
        pricePaise: 1_499_000,
        currentPeriodStart: new Date(Date.now() - 10 * DAY_MS),
        currentPeriodEnd: new Date(Date.now() + 20 * DAY_MS),
      },
    });
    await prisma.restaurantEntitlement.create({
      data: { restaurantId: restaurant.id, featureKey: 'void-controls', source: 'GRANT' },
    });
  });

  afterEach(async () => {
    const where = { restaurantId: actor.restaurantId };
    await prisma.subscriptionPayment.deleteMany({ where });
    // Invoices can't be deleted, so this skips the trigger for this one transaction.
    await prisma.$transaction([
      prisma.$executeRaw`SET LOCAL session_replication_role = replica`,
      prisma.subscriptionInvoice.deleteMany({ where }),
    ]);
    await prisma.restaurant.delete({ where: { id: actor.restaurantId } });
  });

  afterAll(() => prisma.$disconnect());

  it('settles a payment once when it is confirmed several times at the same moment', async () => {
    const before = await service.get(actor.restaurantId);
    const { paymentId, gatewayPaymentId } = await pay('gold');
    await Promise.all(
      Array.from({ length: 4 }, () => service.capturePayment(paymentId, gatewayPaymentId)),
    );
    const after = await service.get(actor.restaurantId);
    // One term longer, not four.
    expect(after.currentPeriodStart).toBe(before.currentPeriodEnd);
    expect((await service.listPayments(actor.restaurantId)).data).toHaveLength(1);
  });

  it('creates one trial when the first plan is picked twice at the same moment', async () => {
    const { restaurantId } = actor;
    await prisma.restaurantSubscription.delete({ where: { restaurantId } });
    const pick = (): Promise<unknown> =>
      service.chooseTrialPlan(restaurantId, { packageId: packages.gold as string });
    await Promise.all([pick(), pick()]);
    expect(await service.get(restaurantId)).toMatchObject({
      state: 'TRIAL',
      planChosen: true,
      package: { key: 'gold' },
    });
    expect((await features()).length).toBeGreaterThan(1);
  });

  it('tries the chosen plan, then keeps it once auto-debit is approved', async () => {
    const { restaurantId } = actor;
    await prisma.restaurantSubscription.update({
      where: { restaurantId },
      data: {
        packageId: packages.diamond as string,
        status: 'TRIALING',
        interval: null,
        pricePaise: null,
        trialEndsAt: new Date(Date.now() + DAY_MS),
        currentPeriodStart: null,
        currentPeriodEnd: null,
      },
    });
    const chosen = await service.chooseTrialPlan(restaurantId, {
      packageId: packages.silver as string,
    });
    expect(chosen).toMatchObject({ state: 'TRIAL', planChosen: true, package: { key: 'silver' } });
    expect(await features()).toEqual(['GRANT:void-controls']);

    const { mandateId, firstChargeAt } = await mandates.start(actor, {
      packageId: packages.gold as string,
    });
    expect(firstChargeAt).toBe(chosen.trialEndsAt);
    await mandates.simulateApproval(actor, mandateId);
    await mandates.confirm(actor, mandateId);
    expect(await service.get(restaurantId)).toMatchObject({
      state: 'TRIAL',
      autoRenew: true,
      package: { key: 'gold' },
      trialEndsAt: chosen.trialEndsAt,
    });
    expect((await features()).length).toBeGreaterThan(1);
    const later = new Date(Date.now() + 15 * DAY_MS);
    expect(await mandatesRepository.findToSync('fake', later, later)).toContain(mandateId);
    expect(await repository.findWithoutCustomer(new Date(0))).toContain(restaurantId);
    expect(await repository.findCustomer(restaurantId)).toMatchObject({ id: restaurantId });
  });

  it('finds ended plans and those in the notice period', async () => {
    const { restaurantId } = actor;
    const ids = (rows: { restaurant: { id: string } }[]): string[] =>
      rows.map((row) => row.restaurant.id);
    const now = new Date();
    await prisma.restaurant.update({
      where: { id: restaurantId },
      data: { onboardingCompletedAt: now },
    });
    expect(ids(await repository.findEnded(now))).not.toContain(restaurantId);
    await prisma.restaurantSubscription.update({
      where: { restaurantId },
      data: {
        currentPeriodEnd: new Date(now.getTime() - 13 * DAY_MS),
        fullLockAt: new Date(now.getTime() + DAY_MS),
      },
    });
    expect(ids(await repository.findEnded(now))).toContain(restaurantId);
    expect(ids(await repository.findToldAboutFullLock(now))).toContain(restaurantId);
    expect((await service.get(restaurantId)).lock).toBe('READ_ONLY');
    await prisma.restaurantSubscription.update({
      where: { restaurantId },
      data: { graceUntil: new Date(now.getTime() + DAY_MS) },
    });
    expect(ids(await repository.findEnded(now))).not.toContain(restaurantId);
  });

  it('unlocks an upgrade and keeps modules granted by Restro', async () => {
    const { paymentId, gatewayPaymentId } = await pay('platinum');
    await service.capturePayment(paymentId, gatewayPaymentId);
    const rows = await features();
    const platinum = await prisma.packageFeature.count({ where: { packageId: packages.platinum } });
    expect(rows).toContain('GRANT:void-controls');
    expect(rows).toHaveLength(platinum + 1);
  });

  it('applies a prepaid downgrade only after the old term ends', async () => {
    await service.scheduleDowngrade(actor.restaurantId, { packageId: packages.silver as string });
    const { paymentId, gatewayPaymentId } = await pay('silver');
    await service.capturePayment(paymentId, gatewayPaymentId);

    await service.applyPaidChanges();
    expect(await service.get(actor.restaurantId)).toMatchObject({
      package: { key: 'gold' },
      pendingChangePaid: true,
    });

    await service.applyPaidChanges(new Date(Date.now() + 21 * DAY_MS));
    expect(await service.get(actor.restaurantId)).toMatchObject({
      package: { key: 'silver' },
      pricePaise: 799_000,
      pendingPackage: null,
    });
    expect(await features()).toEqual(['GRANT:void-controls']);
  });

  it('keeps an outdated checkout for a refund and never reuses it', async () => {
    const outdated = await pay('platinum');
    const renewal = await pay('gold');
    await service.capturePayment(renewal.paymentId, renewal.gatewayPaymentId);
    const before = await service.get(actor.restaurantId);

    const fresh = await pay('platinum');
    expect(fresh.paymentId).not.toBe(outdated.paymentId);
    await service.capturePayment(outdated.paymentId, outdated.gatewayPaymentId);
    expect(await service.get(actor.restaurantId)).toEqual(before);
    const { data } = await service.listPayments(actor.restaurantId);
    expect(data.filter((row) => row.refundDue).map((row) => row.id)).toEqual([outdated.paymentId]);

    await service.capturePayment(fresh.paymentId, fresh.gatewayPaymentId);
    expect(await service.get(actor.restaurantId)).toMatchObject({ package: { key: 'platinum' } });
  });

  it('leaves an unpaid downgrade alone when the term ends', async () => {
    await service.scheduleDowngrade(actor.restaurantId, { packageId: packages.silver as string });
    const later = new Date(Date.now() + 21 * DAY_MS);
    expect(await repository.findDueChanges(later)).not.toContain(actor.restaurantId);
  });

  it('records one payment and one month when auto-debit is synced several times at once', async () => {
    const before = await service.get(actor.restaurantId);
    const offer = await mandates.start(actor, { packageId: packages.gold as string });
    gateway.simulateSubscription(offer.gatewaySubscriptionId, 'charged');
    await Promise.all(Array.from({ length: 4 }, () => mandates.sync(offer.mandateId)));
    const after = await service.get(actor.restaurantId);
    expect(after).toMatchObject({ interval: 'MONTHLY', autoRenew: true });
    expect(after.currentPeriodStart).toBe(before.currentPeriodEnd);
    expect((await service.listPayments(actor.restaurantId)).data).toHaveLength(1);
  });

  it('keeps one live mandate per restaurant, and the database insists on it', async () => {
    const approve = async (key: string): Promise<string> => {
      const offer = await mandates.start(actor, { packageId: packages[key] as string });
      gateway.simulateSubscription(offer.gatewaySubscriptionId, 'approved');
      await mandates.confirm(actor, offer.mandateId);
      return offer.mandateId;
    };
    const first = await approve('gold');
    const second = await approve('silver');
    expect((await mandatesRepository.findLive(actor.restaurantId))?.id).toBe(second);
    expect(await mandatesRepository.findById(first)).toMatchObject({
      status: 'CANCELLED',
      gatewayCancelledAt: expect.any(Date),
    });
    await expect(mandatesRepository.update(first, { status: 'ACTIVE' })).rejects.toThrow();
    expect(await service.get(actor.restaurantId)).toMatchObject({
      package: { key: 'gold' },
      pendingPackage: { key: 'silver' },
    });
  });

  describe('invoices', () => {
    const endTerm = async (daysAgo: number): Promise<void> => {
      const { restaurantId } = actor;
      await prisma.restaurant.update({
        where: { id: restaurantId },
        data: { onboardingCompletedAt: new Date(), gstNumber: '27AAAAA0000A1Z5' },
      });
      await prisma.restaurantSubscription.update({
        where: { restaurantId },
        data: { interval: 'MONTHLY', currentPeriodEnd: new Date(Date.now() - daysAgo * DAY_MS) },
      });
    };
    const list = () => invoicesRepository.list(actor.restaurantId);

    it('bills an ended term once, however many jobs run at the same moment', async () => {
      await endTerm(1);
      await Promise.all([invoices.run(), invoices.run(), invoices.run()]);
      expect(await list()).toMatchObject([
        { status: 'OPEN', kind: 'RENEWAL', packageName: 'Gold', buyerGstin: '27AAAAA0000A1Z5' },
      ]);
    });

    it('bills only the restaurant whose page is opened, once', async () => {
      await endTerm(1);
      const now = new Date();
      const since = new Date(now.getTime() - 9 * DAY_MS);
      expect(await invoicesRepository.findToBill(now, since, actor.restaurantId)).toEqual([
        actor.restaurantId,
      ]);
      expect(await invoicesRepository.findToBill(now, since, randomUUID())).toEqual([]);
      await Promise.all(Array.from({ length: 3 }, () => invoices.list(actor.restaurantId)));
      expect(await list()).toHaveLength(1);
    });

    it('is paid once, by whoever confirms first', async () => {
      await endTerm(1);
      await invoices.run();
      const [open] = (await invoices.list(actor.restaurantId)).data;
      expect(open).toMatchObject({ payable: true, status: 'OPEN' });
      const target = await invoices.requirePayable(actor.restaurantId, open?.id ?? '');
      const { paymentId } = await service.startCheckout(actor, target);
      await repository.recordFailure(paymentId, 'Card declined');
      expect((await invoices.list(actor.restaurantId)).data[0]?.failedPayments).toMatchObject([
        { reason: 'Card declined' },
      ]);
      const { gatewayPaymentId } = await service.simulateCheckout(actor, { paymentId });
      await Promise.all(
        Array.from({ length: 4 }, () => service.capturePayment(paymentId, gatewayPaymentId)),
      );
      expect(await list()).toMatchObject([{ id: open?.id, status: 'PAID' }]);
      expect(await service.get(actor.restaurantId)).toMatchObject({
        state: 'ACTIVE',
        paymentDueBy: null,
        currentPeriodStart: open?.periodStart,
        currentPeriodEnd: open?.periodEnd,
      });
      await invoices.run();
      expect(await list()).toHaveLength(1);
    });

    it('can never be deleted, or found by another restaurant', async () => {
      await endTerm(1);
      await invoices.run();
      const [invoice] = await list();
      const where = { id: invoice?.id };
      await expect(prisma.subscriptionInvoice.delete({ where })).rejects.toThrow(
        'cannot be deleted',
      );
      expect(await invoicesRepository.find(randomUUID(), invoice?.id ?? '')).toBeNull();
    });

    it('numbers invoices without gaps when many come at once', async () => {
      const issue = (hour: number) =>
        repository.transaction((tx) =>
          invoicesRepository.create(tx, '98-99', {
            restaurantId: actor.restaurantId,
            packageId: packages.gold as string,
            packageName: 'Gold',
            kind: 'UPGRADE',
            interval: 'MONTHLY',
            status: 'PAID',
            pricePaise: 1,
            amountPaise: 1,
            gstPaise: 0,
            totalPaise: 1,
            periodStart: new Date(hour),
            periodEnd: new Date(hour + 1),
            issuedAt: new Date(),
            buyerName: 'Buyer',
            sellerName: 'Restro',
          }),
        );
      const issued = await Promise.all(Array.from({ length: 5 }, (_, index) => issue(index)));
      const numbers = issued.map((row) => Number(row.number.slice(-6))).sort((a, b) => a - b);
      expect(numbers.map((n) => n - (numbers[0] as number))).toEqual([0, 1, 2, 3, 4]);
    });
  });

  it('claims a reminder once', async () => {
    const end = new Date(Date.now() + 3 * DAY_MS);
    const claims = await Promise.all(
      Array.from({ length: 3 }, () => repository.claimReminder(actor.restaurantId, end, 3)),
    );
    expect(claims.filter(Boolean)).toHaveLength(1);
  });

  it("does not find another restaurant's payment", async () => {
    const { paymentId } = await pay('platinum');
    expect(await repository.findPayment(randomUUID(), paymentId)).toBeNull();
  });
});
