import {
  BadRequestException,
  Controller,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  type RawBodyRequest,
  Req,
} from '@nestjs/common';
import { ApiBadRequestResponse, ApiExcludeEndpoint, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';

import { apiError } from '../common/swagger/zod-openapi';
import { RazorpayPaymentsService } from './razorpay-payments.service';

@ApiTags('payments')
@Controller('webhooks/razorpay')
export class RazorpayWebhookController {
  constructor(private readonly payments: RazorpayPaymentsService) {}

  /** Restro's platform account (Route): set up once by Restro, not by restaurants. */
  @Post('route')
  @HttpCode(200)
  @ApiExcludeEndpoint()
  async receiveRoute(
    @Req() request: RawBodyRequest<Request>,
    @Headers('x-razorpay-signature') signature: string | undefined,
    @Headers('x-razorpay-event-id') eventId: string | undefined,
  ): Promise<{ ok: true }> {
    const { raw, sig } = checkHeaders(request, signature, eventId);
    await this.payments.handleRouteWebhookEvent(raw, sig, eventId);
    return { ok: true };
  }

  @Post(':restaurantId')
  @HttpCode(200)
  @ApiExcludeEndpoint()
  @ApiBadRequestResponse(apiError('Invalid webhook signature or payload'))
  async receive(
    @Param('restaurantId', ParseUUIDPipe) restaurantId: string,
    @Req() request: RawBodyRequest<Request>,
    @Headers('x-razorpay-signature') signature: string | undefined,
    @Headers('x-razorpay-event-id') eventId: string | undefined,
  ): Promise<{ ok: true }> {
    const { raw, sig } = checkHeaders(request, signature, eventId);
    await this.payments.handleWebhookEvent(restaurantId, raw, sig, eventId);
    return { ok: true };
  }
}

function checkHeaders(
  request: RawBodyRequest<Request>,
  signature: string | undefined,
  eventId: string | undefined,
): { raw: Buffer; sig: string } {
  if (!request.rawBody || !signature || !/^[0-9a-f]{64}$/i.test(signature)) {
    throw new BadRequestException('Invalid webhook signature');
  }
  if (eventId && eventId.length > 255) {
    throw new BadRequestException('Invalid webhook event ID');
  }
  return { raw: request.rawBody, sig: signature };
}
