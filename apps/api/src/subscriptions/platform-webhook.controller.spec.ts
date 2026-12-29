import { BadRequestException, type RawBodyRequest } from '@nestjs/common';
import type { Request } from 'express';

import { hmacSha256Hex } from '../payments/razorpay-signature';
import type { MandatesRepository } from './mandates.repository';
import type { MandatesService } from './mandates.service';
import { PlatformWebhookController } from './platform-webhook.controller';
import { RazorpayPlatformPaymentGateway } from './razorpay-platform-payment.gateway';
import type { SubscriptionsRepository } from './subscriptions.repository';
import type { SubscriptionsService } from './subscriptions.service';
import { actor, NOW, onGold, setup } from './testing/subscriptions-setup';

const SECRET = 'whsec';

function controller(options: { subscriptions?: SubscriptionsService; order?: string } = {}) {
  const sync = jest.fn().mockResolvedValue(undefined);
  const capturePayment = jest.fn().mockResolvedValue(undefined);
  const recordFailure = jest.fn().mockResolvedValue(undefined);
  const webhook = new PlatformWebhookController(
    new RazorpayPlatformPaymentGateway('rzp_test_x', 'secret', SECRET),
    options.subscriptions ?? ({ capturePayment } as unknown as SubscriptionsService),
    {
      findPaymentByOrder: (id: string) =>
        Promise.resolve(id === 'order_1' ? { id: options.order ?? 'payment-1' } : null),
      recordFailure,
    } as unknown as SubscriptionsRepository,
    { sync } as unknown as MandatesService,
    {
      findIdByGatewayId: (id: string) => Promise.resolve(id === 'sub_1' ? 'mandate-1' : null),
    } as unknown as MandatesRepository,
  );
  const send = (body: object, signature?: string) => {
    const rawBody = Buffer.from(JSON.stringify(body));
    return webhook.receive(
      { rawBody, body } as RawBodyRequest<Request>,
      signature ?? hmacSha256Hex(rawBody, SECRET),
    );
  };
  return { send, sync, capturePayment, recordFailure };
}

const subscriptionEvent = (event: string, id: string) => ({
  event,
  payload: { subscription: { entity: { id } } },
});
const paymentEvent = (event: string, orderId: string) => ({
  event,
  payload: {
    payment: { entity: { id: 'pay_1', order_id: orderId, error_description: 'Card declined' } },
  },
});

it('rejects a bad signature', async () => {
  const { send, sync } = controller();
  const event = subscriptionEvent('subscription.charged', 'sub_1');
  await expect(send(event, 'ab'.repeat(32))).rejects.toBeInstanceOf(BadRequestException);
  await expect(send(event, '')).rejects.toBeInstanceOf(BadRequestException);
  expect(sync).not.toHaveBeenCalled();
});

it('syncs the mandate for every subscription event', async () => {
  const { send, sync } = controller();
  await send(subscriptionEvent('subscription.charged', 'sub_1'));
  await send(subscriptionEvent('subscription.halted', 'sub_1'));
  expect(sync.mock.calls).toEqual([['mandate-1'], ['mandate-1']]);
});

it('captures paid orders, and notes a failed attempt', async () => {
  const { send, capturePayment, recordFailure } = controller();
  await send(paymentEvent('order.paid', 'order_1'));
  await send(paymentEvent('payment.captured', 'order_1'));
  await send(paymentEvent('payment.failed', 'order_1'));
  expect(capturePayment.mock.calls).toEqual([
    ['payment-1', 'pay_1'],
    ['payment-1', 'pay_1'],
  ]);
  expect(recordFailure.mock.calls).toEqual([['payment-1', 'Card declined']]);
});

it('accepts events that are not ours', async () => {
  const { send, sync, capturePayment } = controller();
  await expect(send(subscriptionEvent('subscription.charged', 'sub_x'))).resolves.toBeDefined();
  await expect(send(paymentEvent('order.paid', 'order_x'))).resolves.toBeDefined();
  expect(sync).not.toHaveBeenCalled();
  expect(capturePayment).not.toHaveBeenCalled();
});

it('lets Razorpay retry when processing fails', async () => {
  const { send, sync } = controller();
  sync.mockRejectedValueOnce(new Error('database down'));
  await expect(send(subscriptionEvent('subscription.charged', 'sub_1'))).rejects.toThrow(
    'database down',
  );
});

it('accepts an outdated payment without changing the plan', async () => {
  jest.useFakeTimers({ now: NOW });
  const { service, state, checkout, pay } = setup(onGold());
  const { paymentId } = await checkout('platinum', 'MONTHLY');
  await pay('diamond', 'MONTHLY');
  const before = state.sub;
  const { send } = controller({ subscriptions: service, order: paymentId });
  await expect(send(paymentEvent('order.paid', 'order_1'))).resolves.toEqual({ ok: true });
  expect(state.sub).toBe(before);
  expect((await service.listPayments(actor.restaurantId)).data[0]?.refundDue).toBe(true);
  jest.useRealTimers();
});
