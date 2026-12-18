import { RazorpayHttpGateway } from './razorpay-http.gateway';

describe('Razorpay merchant requests', () => {
  const gateway = new RazorpayHttpGateway('rzp_test_merchant', 'test-secret', 'test-webhook');

  afterEach(() => jest.restoreAllMocks());

  it('validates the configured account with a read-only request', async () => {
    const fetch = jest.spyOn(global, 'fetch').mockResolvedValue(Response.json({ items: [] }));
    await gateway.checkCredentials();
    expect(fetch).toHaveBeenCalledWith(
      'https://api.razorpay.com/v1/orders?count=1',
      expect.objectContaining({
        method: 'GET',
        redirect: 'error',
        headers: {
          Authorization: `Basic ${Buffer.from('rzp_test_merchant:test-secret').toString('base64')}`,
        },
      }),
    );
  });

  it('creates a standard payment link using the configured merchant', async () => {
    const fetch = jest
      .spyOn(global, 'fetch')
      .mockResolvedValue(
        Response.json({ id: 'plink_one', short_url: 'https://rzp.io/i/merchant' }),
      );
    await gateway.createPaymentLink({
      amountPaise: 69000,
      currency: 'INR',
      notes: {},
      description: 'Table 7',
      referenceId: 'INV-1',
      expireBy: new Date(),
    });
    expect(fetch).toHaveBeenCalledWith(
      'https://api.razorpay.com/v1/payment_links',
      expect.objectContaining({ method: 'POST' }),
    );
    const body = JSON.parse(String(fetch.mock.calls[0]?.[1]?.body));
    expect(body).toMatchObject({ amount: 69000, currency: 'INR', accept_partial: false });
    expect(body).not.toHaveProperty('options');
  });

  it('adds Route transfers to an order', async () => {
    const fetch = jest.spyOn(global, 'fetch').mockResolvedValue(Response.json({ id: 'order_1' }));
    await gateway.createOrder({
      amountPaise: 10000,
      currency: 'INR',
      receipt: 'INV-1',
      notes: {},
      transfers: [{ account: 'acc_restaurant1', amountPaise: 9800, notes: { bill_id: 'b1' } }],
    });
    const body = JSON.parse(String(fetch.mock.calls[0]?.[1]?.body));
    expect(body.transfers).toEqual([
      {
        account: 'acc_restaurant1',
        amount: 9800,
        currency: 'INR',
        notes: { bill_id: 'b1' },
        on_hold: false,
      },
    ]);
  });

  it('adds Route transfers to a payment link under options.order', async () => {
    const fetch = jest
      .spyOn(global, 'fetch')
      .mockResolvedValue(Response.json({ id: 'plink_1', short_url: 'https://rzp.io/i/1' }));
    await gateway.createPaymentLink({
      amountPaise: 5000,
      currency: 'INR',
      notes: {},
      description: 'Table 7',
      referenceId: 'INV-2',
      expireBy: new Date(),
      transfers: [{ account: 'acc_restaurant1', amountPaise: 5000, notes: {} }],
    });
    const body = JSON.parse(String(fetch.mock.calls[0]?.[1]?.body));
    expect(body.options.order.transfers).toEqual([
      { account: 'acc_restaurant1', amount: 5000, currency: 'INR', notes: {}, on_hold: false },
    ]);
  });

  it('reads Route product activation and requirements', async () => {
    const fetch = jest.spyOn(global, 'fetch').mockResolvedValue(
      Response.json({
        id: 'acc_prd_1',
        activation_status: 'needs_clarification',
        requirements: [
          {
            field_reference: 'settlements.beneficiary_name',
            reason_code: 'field_missing',
            resolution_url: '/accounts/acc_1/products/acc_prd_1',
            status: 'required',
          },
        ],
      }),
    );
    await expect(gateway.fetchRouteProduct('acc_1', 'acc_prd_1')).resolves.toEqual({
      id: 'acc_prd_1',
      activationStatus: 'needs_clarification',
      requirements: [
        {
          field: 'settlements.beneficiary_name',
          reason: 'field_missing',
          description: null,
          resolutionUrl: '/accounts/acc_1/products/acc_prd_1',
        },
      ],
    });
    expect(fetch).toHaveBeenCalledWith(
      'https://api.razorpay.com/v2/accounts/acc_1/products/acc_prd_1',
      expect.objectContaining({ method: 'GET' }),
    );
  });
});
