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
});
