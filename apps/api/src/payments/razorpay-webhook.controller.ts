import {
  BadRequestException,
  Controller,
  Headers,
  HttpCode,
  Inject,
  NotFoundException,
  Post,
  type RawBodyRequest,
  Req,
} from '@nestjs/common';
import { ApiBadRequestResponse, ApiExcludeEndpoint, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';

import { apiError } from '../common/swagger/zod-openapi';
import { RAZORPAY_GATEWAY, type RazorpayGateway } from './razorpay.gateway';
import { RazorpayPaymentsService } from './razorpay-payments.service';
import { verifyWebhookSignature } from './razorpay-signature';

/**
 * Razorpay webhooks (`payment.captured`, `payment_link.paid`, `payment.failed`). The signature is
 * checked against the exact raw body; processing goes through the same idempotent capture as
 * `/verify`, so duplicate deliveries and closed guest tabs never leave a paid bill open.
 */
@ApiTags('payments')
@Controller('webhooks/razorpay')
export class RazorpayWebhookController {
  constructor(
    private readonly payments: RazorpayPaymentsService,
    @Inject(RAZORPAY_GATEWAY) private readonly gateway: RazorpayGateway,
  ) {}

  @Post()
  @HttpCode(200)
  @ApiExcludeEndpoint()
  @ApiBadRequestResponse(apiError('Invalid webhook signature'))
  async receive(
    @Req() request: RawBodyRequest<Request>,
    @Headers('x-razorpay-signature') signature: string | undefined,
    @Headers('x-razorpay-event-id') eventId: string | undefined,
  ): Promise<{ ok: true }> {
    // While online payment is off (the fake gateway in production), its signing secret is public
    // in the repo, so no delivery is trusted, however it is signed.
    if (!this.payments.enabled) throw new NotFoundException();
    const raw = request.rawBody;
    if (!raw || !verifyWebhookSignature(raw, signature, this.gateway.webhookSecret)) {
      throw new BadRequestException('Invalid webhook signature');
    }
    let body: unknown;
    try {
      body = JSON.parse(raw.toString('utf8'));
    } catch {
      throw new BadRequestException('Invalid webhook body');
    }
    await this.payments.handleWebhookEvent(eventId, body);
    return { ok: true };
  }
}
