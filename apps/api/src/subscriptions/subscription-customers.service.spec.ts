import type { PlatformPaymentGateway } from './platform-payment.gateway';
import { SubscriptionCustomersService } from './subscription-customers.service';
import type { SubscriptionsRepository } from './subscriptions.repository';

const PICKED = {
  gatewayCustomerId: null as string | null,
  planChosenAt: new Date() as Date | null,
};

function setup({
  name = 'Spice Hub',
  subscription = PICKED as typeof PICKED | null,
  provider = 'razorpay',
}) {
  const saveCustomer = jest.fn().mockResolvedValue(undefined);
  const createCustomer = jest.fn().mockResolvedValue({ id: 'cust_1' });
  const service = new SubscriptionCustomersService(
    {
      findCustomer: () =>
        Promise.resolve({
          id: 'r1',
          name,
          users: [{ id: 'o', name: 'Asha', email: 'a@example.test', phone: '+919800000001' }],
          subscription,
        }),
      findWithoutCustomer: () => Promise.resolve(['r1']),
      saveCustomer,
    } as unknown as SubscriptionsRepository,
    { provider, createCustomer } as unknown as PlatformPaymentGateway,
  );
  return { service, saveCustomer, createCustomer };
}

it('creates the customer under the restaurant name', async () => {
  const { service, saveCustomer, createCustomer } = setup({ name: 'Café  Déjà 🍛' });
  await service.ensure('r1');
  expect(createCustomer).toHaveBeenCalledWith({
    name: 'Cafe Deja',
    email: 'a@example.test',
    phone: '+919800000001',
    notes: { restaurantId: 'r1' },
  });
  expect(saveCustomer).toHaveBeenCalledWith('r1', 'cust_1');
});

it('does nothing before a plan is picked, when there is one already, or without real Razorpay', async () => {
  for (const options of [
    { subscription: null },
    { subscription: { ...PICKED, planChosenAt: null } },
    { subscription: { ...PICKED, gatewayCustomerId: 'cust_0' } },
    { provider: 'fake' },
  ]) {
    const { service, createCustomer } = setup(options);
    await service.ensure('r1');
    expect(createCustomer).not.toHaveBeenCalled();
  }
});

it('never fails the plan choice, and succeeds on the retry', async () => {
  const { service, saveCustomer, createCustomer } = setup({ name: 'स्वाद' });
  createCustomer.mockRejectedValueOnce(new Error('Razorpay is down'));
  await service.ensure('r1');
  expect(saveCustomer).not.toHaveBeenCalled();
  await service.createMissing(new Date());
  expect(createCustomer.mock.calls[1]?.[0]).toMatchObject({ name: 'Restro restaurant' });
  expect(saveCustomer).toHaveBeenCalledTimes(1);
});
