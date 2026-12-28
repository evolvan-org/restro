import {
  BadRequestException,
  Controller,
  Headers,
  HttpCode,
  Inject,
  Post,
  type RawBodyRequest,
  Req,
} from '@nestjs/common';
import { ApiBadRequestResponse, ApiExcludeEndpoint, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { z } from 'zod';

import { apiError } from '../common/swagger/zod-openapi';
import { MandatesRepository } from './mandates.repository';
import { MandatesService } from './mandates.service';
import { PLATFORM_PAYMENT_GATEWAY, type PlatformPaymentGateway } from './platform-payment.gateway';
import { SubscriptionsRepository } from './subscriptions.repository';
import { SubscriptionsService } from './subscriptions.service';

const eventSchema = z.object({
  event: z.string(),
  payload: z.object({
    subscription: z.object({ entity: z.object({ id: z.string() }) }).optional(),
    payment: z
      .object({
        entity: z.object({
          id: z.string(),
          order_id: z.string().nullish(),
          error_description: z.string().nullish(),
        }),
      })
      .optional(),
  }),
});

/**
 * Events from Restro's own Razorpay account. Anything unknown gets a 200; a processing error gets
 * a 5xx, so Razorpay sends the event again.
 */
@ApiTags('subscription')
@Controller('webhooks/restro-billing')
export class PlatformWebhookController {
  constructor(
    @Inject(PLATFORM_PAYMENT_GATEWAY) private readonly gateway: PlatformPaymentGateway | null,
    private readonly subscriptions: SubscriptionsService,
    private readonly payments: SubscriptionsRepository,
    private readonly mandates: MandatesService,
    private readonly mandatesRepository: MandatesRepository,
  ) {}

  @Post()
  @HttpCode(200)
  @ApiExcludeEndpoint()
  @ApiBadRequestResponse(apiError('Invalid webhook signature or payload'))
  async receive(
    @Req() request: RawBodyRequest<Request>,
    @Headers('x-razorpay-signature') signature: string | undefined,
  ): Promise<{ ok: true }> {
    const { rawBody } = request;
    if (!rawBody || !this.gateway?.verifyWebhook(rawBody, signature)) {
      throw new BadRequestException('Invalid webhook signature');
    }
    const parsed = eventSchema.safeParse(request.body);
    if (!parsed.success) throw new BadRequestException('Invalid webhook payload');
    const { event, payload } = parsed.data;

    if (event.startsWith('subscription.') && payload.subscription) {
      const id = await this.mandatesRepository.findIdByGatewayId(payload.subscription.entity.id);
      if (id) await this.mandates.sync(id);
    } else if (event === 'order.paid' || event === 'payment.captured') {
      const paid = payload.payment?.entity;
      const payment = paid?.order_id && (await this.payments.findPaymentByOrder(paid.order_id));
      if (paid && payment) await this.subscriptions.capturePayment(payment.id, paid.id);
    } else if (event === 'payment.failed') {
      // Only shown on the invoice: the same order can be tried again.
      const failed = payload.payment?.entity;
      const payment = failed?.order_id && (await this.payments.findPaymentByOrder(failed.order_id));
      if (failed && payment) {
        await this.payments.recordFailure(payment.id, failed.error_description ?? null);
      }
    }
    return { ok: true };
  }
}
