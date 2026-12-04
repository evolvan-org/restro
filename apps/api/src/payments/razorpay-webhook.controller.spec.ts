import { BadRequestException, NotFoundException, type RawBodyRequest } from '@nestjs/common';
import type { Request } from 'express';

import { FakeRazorpayGateway } from './fake-razorpay.gateway';
import type { RazorpayPaymentsService } from './razorpay-payments.service';
import { hmacSha256Hex } from './razorpay-signature';
import { RazorpayWebhookController } from './razorpay-webhook.controller';

describe('RazorpayWebhookController', () => {
  const body = { event: 'payment.captured', payload: { payment: { entity: { id: 'pay_1' } } } };
  const raw = Buffer.from(JSON.stringify(body));
  const request = { rawBody: raw } as RawBodyRequest<Request>;

  function setup(enabled = true) {
    const payments = { enabled, handleWebhookEvent: jest.fn().mockResolvedValue(undefined) };
    const controller = new RazorpayWebhookController(
      payments as unknown as RazorpayPaymentsService,
      new FakeRazorpayGateway(),
    );
    return { controller, payments };
  }

  it('processes a correctly signed delivery with its event id', async () => {
    const { controller, payments } = setup();
    const signature = hmacSha256Hex(raw, 'fake_webhook_secret');
    await expect(controller.receive(request, signature, 'evt_1')).resolves.toEqual({ ok: true });
    expect(payments.handleWebhookEvent).toHaveBeenCalledWith('evt_1', body);
  });

  it('rejects a bad or missing signature with 400', async () => {
    const { controller, payments } = setup();
    for (const signature of [hmacSha256Hex(raw, 'wrong'), undefined]) {
      await expect(controller.receive(request, signature, 'evt_1')).rejects.toBeInstanceOf(
        BadRequestException,
      );
    }
    expect(payments.handleWebhookEvent).not.toHaveBeenCalled();
  });

  it('ignores even a correctly signed delivery while online payment is off', async () => {
    // Production on the fake gateway: its webhook secret is public, so a signature proves nothing.
    const { controller, payments } = setup(false);
    const signature = hmacSha256Hex(raw, 'fake_webhook_secret');
    await expect(controller.receive(request, signature, 'evt_1')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(payments.handleWebhookEvent).not.toHaveBeenCalled();
  });
});
