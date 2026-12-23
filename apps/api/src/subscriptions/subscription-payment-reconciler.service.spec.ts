import type { MandatesRepository } from './mandates.repository';
import type { MandatesService } from './mandates.service';
import type { PlatformPaymentGateway } from './platform-payment.gateway';
import type { SubscriptionCustomersService } from './subscription-customers.service';
import { SubscriptionPaymentReconcilerService } from './subscription-payment-reconciler.service';
import type { SubscriptionsRepository } from './subscriptions.repository';
import type { SubscriptionsService } from './subscriptions.service';

const NOW = new Date('2027-01-01T06:00:00Z');
const hoursAgo = (hours: number): Date => new Date(NOW.getTime() - hours * 3_600_000);

function setup(orders: Record<string, { age: number; status: string }>) {
  const capturePayment = jest.fn().mockResolvedValue(undefined);
  const markFailed = jest.fn().mockResolvedValue(undefined);
  const findUnconfirmedOrders = jest.fn().mockResolvedValue(
    Object.entries(orders).map(([id, { age }]) => ({
      id,
      gatewayOrderId: id,
      createdAt: hoursAgo(age),
    })),
  );
  const sync = jest.fn().mockResolvedValue(undefined);
  const closeAtGateway = jest.fn().mockResolvedValue(undefined);
  const service = new SubscriptionPaymentReconcilerService(
    {
      provider: 'razorpay',
      fetchOrderPayment: (id: string) =>
        orders[id]?.status === 'down'
          ? Promise.reject(new Error('Razorpay is down'))
          : Promise.resolve({ status: orders[id]?.status, paymentId: `pay_${id}` }),
    } as unknown as PlatformPaymentGateway,
    { findUnconfirmedOrders, markFailed } as unknown as SubscriptionsRepository,
    { capturePayment } as unknown as SubscriptionsService,
    { findToSync: () => Promise.resolve(['m1', 'm2']) } as unknown as MandatesRepository,
    { sync, closeAtGateway } as unknown as MandatesService,
    { createMissing: () => Promise.resolve() } as unknown as SubscriptionCustomersService,
  );
  return { service, capturePayment, markFailed, findUnconfirmedOrders, sync, closeAtGateway };
}

it('captures paid orders and gives up on unpaid ones after a day', async () => {
  const { service, capturePayment, markFailed, findUnconfirmedOrders } = setup({
    broken: { age: 30, status: 'down' },
    paid: { age: 30, status: 'paid' },
    open: { age: 2, status: 'pending' },
    old: { age: 25, status: 'pending' },
  });
  await service.run(NOW);
  expect(findUnconfirmedOrders).toHaveBeenCalledWith('razorpay', new Date(NOW.getTime() - 600_000));
  expect(capturePayment.mock.calls).toEqual([['paid', 'pay_paid']]);
  expect(markFailed.mock.calls).toEqual([['old']]);
});

it('syncs every due mandate and finishes open cancellations, whatever fails', async () => {
  const { service, sync, closeAtGateway } = setup({});
  sync.mockRejectedValueOnce(new Error('Razorpay is down'));
  await service.run(NOW);
  expect(sync.mock.calls).toEqual([['m1'], ['m2']]);
  expect(closeAtGateway).toHaveBeenCalledWith();
});
