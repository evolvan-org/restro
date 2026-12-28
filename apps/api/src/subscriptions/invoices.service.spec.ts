import { ConflictException, NotFoundException } from '@nestjs/common';

import { configureTestTerms } from '../common/billing/billing-terms';
import { gstLines } from './invoice-pdf';
import { financialYear } from './invoices.service';
import { actor, onGold, onTrial, PACKAGES, setup } from './testing/subscriptions-setup';

const ist = (time: string): Date =>
  new Date(`${time.includes('T') ? time : `${time}T00:00:00`}+05:30`);
const travel = (time: string): void => void jest.setSystemTime(ist(time));

beforeEach(() => jest.useFakeTimers({ now: ist('2026-12-10T11:00:00') }));
afterEach(() => jest.useRealTimers());

type Context = ReturnType<typeof setup>;
const pay = async ({ service, invoices }: Context, id: string): Promise<void> => {
  const { packageId, interval } = await invoices.requirePayable('r1', id);
  const { paymentId } = await service.startCheckout(actor, { packageId, interval });
  await service.confirm(actor, await service.simulateCheckout(actor, { paymentId }));
};

/** Signed up on the 10th with Gold; free to the 24th, billed on the 25th. */
async function signUp(): Promise<Context> {
  const context = setup(null);
  await context.service.chooseTrialPlan('r1', { packageId: 'gold' });
  return context;
}
async function invoiced(): Promise<Context> {
  const context = await signUp();
  travel('2026-12-25T00:30:00');
  await context.invoices.run();
  return context;
}

describe('the first invoice', () => {
  it('comes on the 25th for a signup on the 10th, once, with the 1st as the last day', async () => {
    const context = await signUp();
    const { state, invoices, notify, service } = context;
    travel('2026-12-24T23:59:00');
    await invoices.run();
    expect(state.invoices).toHaveLength(0);

    travel('2026-12-25T00:30:00');
    await invoices.run();
    await invoices.run();
    expect(state.invoices).toHaveLength(1);
    expect(state.invoices[0]).toMatchObject({
      number: 'RST/26-27/000001',
      status: 'OPEN',
      kind: 'NEW',
      packageName: 'gold',
      amountPaise: 149_900,
      gstPaise: 26_982,
      periodStart: ist('2026-12-25'),
      periodEnd: ist('2027-01-25'),
      dueAt: ist('2027-01-02'),
      buyerGstin: '27AAAAA0000A1Z5',
    });
    // Ready once, although the job ran twice.
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.mock.calls[0]?.[2]).toMatchObject({
      template: 'SUBSCRIPTION_INVOICE_READY',
      variables: { amount: '₹1,768.82', dueOn: '1 Jan 2027' },
    });
    expect(await service.get('r1')).toMatchObject({
      state: 'TRIAL',
      lock: 'NONE',
      paymentDueBy: ist('2027-01-02').toISOString(),
    });
  });

  it('is there as soon as the page is opened, before the job runs', async () => {
    const { invoices, notify } = await signUp();
    expect((await invoices.list('r1')).data).toHaveLength(0);
    travel('2026-12-25T00:01:00');
    const [first] = (await invoices.list('r1')).data;
    expect(first).toMatchObject({ status: 'OPEN', payable: true });
    expect((await invoices.list('r1')).data).toHaveLength(1);
    // The job doesn't bill it again, and still announces it.
    await invoices.run();
    expect((await invoices.list('r1')).data).toHaveLength(1);
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it('reminds 3 days and 1 day before it is due', async () => {
    const { invoices, notify } = await invoiced();
    for (const [time, sent] of [
      ['2026-12-28T12:00:00', 1],
      ['2026-12-30T12:00:00', 2],
      ['2026-12-31T12:00:00', 2],
      ['2027-01-01T12:00:00', 3],
    ] as const) {
      travel(time);
      await invoices.run();
      expect(notify).toHaveBeenCalledTimes(sent);
    }
  });

  it('keeps the dates when it is paid late, and the next one comes on the 25th', async () => {
    const context = await invoiced();
    const { state, invoices } = context;
    travel('2026-12-31T18:00:00');
    await pay(context, 'invoice-1');
    expect(state.invoices[0]?.status).toBe('PAID');
    expect(state.payments[0]).toMatchObject({ invoiceId: 'invoice-1' });
    expect(state.sub).toMatchObject({
      status: 'ACTIVE',
      interval: 'MONTHLY',
      currentPeriodStart: ist('2026-12-25'),
      currentPeriodEnd: ist('2027-01-25'),
      billingDay: 25,
    });
    travel('2027-01-24T23:00:00');
    await invoices.run();
    expect(state.invoices).toHaveLength(1);
    travel('2027-01-25T00:10:00');
    await invoices.run();
    expect(state.invoices[1]).toMatchObject({
      kind: 'RENEWAL',
      status: 'OPEN',
      periodEnd: ist('2027-02-25'),
    });
    await expect(invoices.requirePayable('r1', 'invoice-1')).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('is replaced when another plan is bought instead, for the same dates', async () => {
    const context = await invoiced();
    const { state, service } = context;
    const { paymentId } = await service.startCheckout(actor, {
      packageId: 'silver',
      interval: 'ANNUAL',
    });
    // Nothing changes until the money arrives.
    expect(state.invoices).toHaveLength(1);
    await service.confirm(actor, await service.simulateCheckout(actor, { paymentId }));
    expect(state.invoices.map((row) => row.status)).toEqual(['CANCELLED', 'PAID']);
    expect(state.invoices[1]).toMatchObject({
      packageName: 'silver',
      periodStart: ist('2026-12-25'),
      periodEnd: ist('2027-12-25'),
    });
    expect(state.sub.package).toBe(PACKAGES.silver);
  });
});

describe('after a lock', () => {
  it('in the same month, pays the same invoice and keeps the billing day', async () => {
    const context = await invoiced();
    travel('2027-01-10T15:00:00');
    expect((await context.service.get('r1')).lock).toBe('FULL');
    await context.invoices.run();
    expect((await context.invoices.list('r1')).data).toMatchObject([
      { status: 'OVERDUE', payable: true },
    ]);
    await pay(context, 'invoice-1');
    expect(context.state.sub).toMatchObject({
      currentPeriodEnd: ist('2027-01-25'),
      billingDay: 25,
    });
    expect((await context.service.get('r1')).lock).toBe('NONE');
  });

  it('later, cancels it, bills nothing while locked, and starts a new month', async () => {
    const context = await invoiced();
    const { state, invoices, service } = context;
    travel('2027-03-10T15:00:00');
    await invoices.run();
    await invoices.run();
    expect(state.invoices).toMatchObject([
      { status: 'CANCELLED', cancelReason: 'Not paid in time' },
    ]);
    await expect(invoices.requirePayable('r1', 'invoice-1')).rejects.toBeInstanceOf(
      ConflictException,
    );
    const { paymentId } = await service.startCheckout(actor, {
      packageId: 'gold',
      interval: 'MONTHLY',
    });
    await service.confirm(actor, await service.simulateCheckout(actor, { paymentId }));
    expect(state.sub).toMatchObject({
      currentPeriodStart: ist('2027-03-10T15:00:00'),
      currentPeriodEnd: ist('2027-04-10T15:00:00'),
      billingDay: 10,
    });
    expect(state.invoices[1]).toMatchObject({ status: 'PAID', number: 'RST/26-27/000002' });
  });
});

describe('plan changes', () => {
  const paid = (): Context =>
    setup(
      onGold({
        currentPeriodStart: ist('2026-11-25'),
        currentPeriodEnd: ist('2026-12-25'),
        billingDay: 25,
      }),
    );

  it('puts a downgrade on the next invoice, and switches when it is paid', async () => {
    const context = paid();
    const { state, service, invoices } = context;
    await service.scheduleDowngrade('r1', { packageId: 'silver' });
    travel('2026-12-25T01:00:00');
    await invoices.run();
    expect(state.invoices[0]).toMatchObject({ packageName: 'silver', amountPaise: 79_900 });
    expect(state.sub.package).toBe(PACKAGES.gold);
    await pay(context, 'invoice-1');
    expect(state.sub).toMatchObject({ package: PACKAGES.silver, pendingPackageId: null });
  });

  it('bills an upgrade as its own paid invoice, for the difference', async () => {
    const context = paid();
    await context.pay('platinum', 'MONTHLY');
    expect(context.state.invoices).toMatchObject([
      { kind: 'UPGRADE', status: 'PAID', periodEnd: ist('2026-12-25'), dueAt: null },
    ]);
    expect(context.state.invoices[0]?.amountPaise).toBeLessThan(100_000);
    expect(context.state.sub.package).toBe(PACKAGES.platinum);
  });

  it('has nothing to pay for a month that is already covered', async () => {
    await expect(paid().checkout('gold', 'MONTHLY')).rejects.toThrow('25 Dec 2026');
    await expect(setup(onTrial()).checkout('gold', 'MONTHLY')).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('cancels the invoice when Restro moves the end date', async () => {
    const { state, invoices } = await invoiced();
    state.sub = { ...state.sub, trialEndsAt: ist('2027-01-05') };
    await invoices.run();
    expect(state.invoices).toMatchObject([{ cancelReason: 'Restro changed the plan' }]);
  });

  it('leaves complimentary plans and auto-debit alone', async () => {
    const ended = { currentPeriodEnd: ist('2026-12-09') };
    for (const sub of [
      onGold({ status: 'COMPLIMENTARY', ...ended }),
      onGold({ ...ended, graceUntil: ist('2026-12-16') }),
    ]) {
      const { state, invoices } = setup(sub);
      await invoices.run();
      expect(state.invoices).toHaveLength(0);
    }
  });
});

it('renders a PDF, and only for the restaurant that owns the invoice', async () => {
  const { invoices } = await invoiced();
  const { fileName, file } = await invoices.pdf('r1', 'invoice-1');
  expect(fileName).toBe('RST-26-27-000001.pdf');
  expect(file.subarray(0, 5).toString()).toBe('%PDF-');
  await expect(invoices.pdf('r1', 'nope')).rejects.toBeInstanceOf(NotFoundException);
});

it.each([
  ['2027-03-31T23:59:00', '26-27'],
  ['2027-04-01T00:00:00', '27-28'],
])('numbers %s in %s', (time, year) => {
  expect(financialYear(ist(time))).toBe(year);
});

it('splits GST by state', () => {
  const labels = (buyerGstin: string | null, sellerGstin: string | null): string[] =>
    gstLines({ gstPaise: 101, buyerGstin, sellerGstin }).map((l) => `${l.label} ${l.paise}`);
  const seller = '27AAAAA0000A1Z5';
  expect(labels('27BBBBB0000B1Z5', seller)).toEqual(['CGST (9%) 50', 'SGST (9%) 51']);
  expect(labels(null, seller)).toEqual(['CGST (9%) 50', 'SGST (9%) 51']);
  expect(labels('29BBBBB0000B1Z5', seller)).toEqual(['IGST (18%) 101']);
  expect(labels('29BBBBB0000B1Z5', null)).toEqual(['GST (18%) 101']);
});

describe('messages', () => {
  const sent = ({ notify }: Context, template: string) =>
    notify.mock.calls.filter(
      ([, , email]) => (email as { template: string }).template === template,
    );

  it('thanks the owner once for a payment, however often it is reported', async () => {
    const context = await invoiced();
    const { state, service } = context;
    await pay(context, state.invoices[0]?.id ?? '');
    const paid = state.payments[0];
    await service.capturePayment(paid?.id ?? '', paid?.gatewayPaymentId ?? '');
    await jest.advanceTimersByTimeAsync(0);
    const calls = sent(context, 'SUBSCRIPTION_PAYMENT_RECEIVED');
    expect(calls).toHaveLength(1);
    expect(calls[0]?.[2]).toMatchObject({
      variables: {
        invoiceNumber: 'RST/26-27/000001',
        amount: '₹1,768.82',
        paidOn: '25 Dec 2026',
        coversFrom: '25 Dec 2026',
        coversTo: '24 Jan 2027',
      },
    });
  });

  it('with a shortened time to pay, reminds once, halfway', async () => {
    configureTestTerms({ monthMs: null, dueMs: 60 * 60_000 });
    try {
      const context = await signUp();
      const due = (): number => sent(context, 'SUBSCRIPTION_INVOICE_DUE').length;
      for (const [time, count] of [
        ['2026-12-25T00:01:00', 0],
        ['2026-12-25T00:20:00', 0],
        ['2026-12-25T00:31:00', 1],
        ['2026-12-25T00:50:00', 1],
      ] as const) {
        travel(time);
        await context.invoices.run();
        expect(due()).toBe(count);
      }
    } finally {
      configureTestTerms({ monthMs: null, dueMs: null });
    }
  });
});
