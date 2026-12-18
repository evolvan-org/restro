import { BadRequestException, type RawBodyRequest } from '@nestjs/common';
import type { Request } from 'express';

import type { RazorpayPaymentsService } from './razorpay-payments.service';
import { hmacSha256Hex } from './razorpay-signature';
import { RazorpayWebhookController } from './razorpay-webhook.controller';

describe('RazorpayWebhookController', () => {
  const raw = Buffer.from('{ "event": "payment.captured" }');
  const request = { rawBody: raw } as RawBodyRequest<Request>;

  function setup() {
    const payments = { handleWebhookEvent: jest.fn().mockResolvedValue(undefined) };
    const controller = new RazorpayWebhookController(
      payments as unknown as RazorpayPaymentsService,
    );
    return { controller, payments };
  }

  it('passes the restaurant, unchanged raw body, signature and event ID to the service', async () => {
    const { controller, payments } = setup();
    const signature = hmacSha256Hex(raw, 'test-webhook-secret');
    await expect(controller.receive('r1', request, signature, 'evt_1')).resolves.toEqual({
      ok: true,
    });
    expect(payments.handleWebhookEvent).toHaveBeenCalledWith('r1', raw, signature, 'evt_1');
  });

  it('rejects malformed or missing signatures before processing', async () => {
    const { controller, payments } = setup();
    for (const signature of ['invalid', undefined]) {
      await expect(controller.receive('r1', request, signature, 'evt_1')).rejects.toBeInstanceOf(
        BadRequestException,
      );
    }
    expect(payments.handleWebhookEvent).not.toHaveBeenCalled();
  });
});
