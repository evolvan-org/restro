import { RazorpayPlatformPaymentGateway } from './razorpay-platform-payment.gateway';

const gateway = new RazorpayPlatformPaymentGateway('rzp_test_x', 'secret', 'whsec');
const calls: { method: string; path: string; body: unknown }[] = [];

/** Answers by "METHOD path"; anything else is an error in the test. */
function razorpay(replies: Record<string, { status?: number; body: unknown }>): void {
  jest.spyOn(globalThis, 'fetch').mockImplementation((url, init) => {
    const { pathname } = new URL(String(url));
    const method = init?.method ?? 'GET';
    calls.push({ method, path: pathname, body: init?.body && JSON.parse(String(init.body)) });
    const reply = replies[`${method} ${pathname}`];
    if (!reply) throw new Error(`Unexpected ${method} ${pathname}`);
    return Promise.resolve(
      new Response(JSON.stringify(reply.body), { status: reply.status ?? 200 }),
    );
  });
}

beforeEach(() => calls.splice(0));
afterEach(() => jest.restoreAllMocks());

it('creates a monthly plan and an auto-debit that starts later or at once', async () => {
  razorpay({
    'POST /v1/plans': { body: { id: 'plan_1' } },
    'POST /v1/subscriptions': { body: { id: 'sub_1' } },
  });
  await expect(gateway.createPlan({ name: 'Gold', amountPaise: 176_882 })).resolves.toEqual({
    id: 'plan_1',
  });
  const startAt = new Date('2027-01-08T00:00:00Z');
  await gateway.createSubscription({ planId: 'plan_1', startAt, notes: {} });
  await gateway.createSubscription({ planId: 'plan_1', startAt: null, notes: {} });
  expect(calls.map((call) => call.body)).toEqual([
    {
      period: 'monthly',
      interval: 1,
      item: { name: 'Gold', amount: 176_882, currency: 'INR' },
    },
    expect.objectContaining({ total_count: 120, start_at: startAt.getTime() / 1000 }),
    expect.not.objectContaining({ start_at: expect.anything() }),
  ]);
});

it('reads only paid invoices, oldest first', async () => {
  const invoice = { status: 'paid', amount: 94_282, billing_end: 1_800_642_600 };
  razorpay({
    'GET /v1/subscriptions/sub_1': { body: { status: 'active' } },
    'GET /v1/invoices': {
      body: {
        items: [
          { ...invoice, status: 'issued', payment_id: null, paid_at: null },
          { ...invoice, payment_id: 'pay_2', paid_at: 200 },
          { ...invoice, payment_id: 'pay_1', paid_at: 100, billing_end: null },
        ],
      },
    },
  });
  await expect(gateway.fetchSubscription('sub_1')).resolves.toEqual({
    status: 'active',
    paidInvoices: [
      { paymentId: 'pay_1', amountPaise: 94_282, billingEnd: null },
      { paymentId: 'pay_2', amountPaise: 94_282, billingEnd: new Date(1_800_642_600_000) },
    ],
  });
});

describe('cancelling', () => {
  const refused = {
    status: 400,
    body: { error: { description: 'Subscription is not cancellable in cancelled status.' } },
  };

  it('treats an ended subscription as cancelled', async () => {
    razorpay({
      'POST /v1/subscriptions/sub_1/cancel': refused,
      'GET /v1/subscriptions/sub_1': { body: { status: 'cancelled' } },
    });
    await expect(gateway.cancelSubscription('sub_1')).resolves.toBeUndefined();
  });

  it('fails when it is still running', async () => {
    razorpay({
      'POST /v1/subscriptions/sub_1/cancel': refused,
      'GET /v1/subscriptions/sub_1': { body: { status: 'pending' } },
    });
    await expect(gateway.cancelSubscription('sub_1')).rejects.toThrow('not cancellable');
  });
});
