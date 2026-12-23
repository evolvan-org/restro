import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import {
  type ConfirmCheckoutRequest,
  confirmCheckoutRequestSchema,
  type QuoteRequest,
  quoteRequestSchema,
  type QuoteResponse,
  quoteResponseSchema,
  type ScheduleDowngradeRequest,
  scheduleDowngradeRequestSchema,
  type SimulateCheckoutRequest,
  simulateCheckoutRequestSchema,
  type SimulateCheckoutResponse,
  simulateCheckoutResponseSchema,
  type StartCheckoutRequest,
  startCheckoutRequestSchema,
  type StartCheckoutResponse,
  startCheckoutResponseSchema,
  type SubscriptionPaymentListResponse,
  subscriptionPaymentListResponseSchema,
  type SubscriptionResponse,
  subscriptionResponseSchema,
} from '@rms/api-contract';
import { Permission } from '@rms/permissions';

import { AllowDuringLapse } from '../common/auth/allow-during-lapse.decorator';
import type { Actor } from '../common/auth/authenticated-request';
import { CurrentActor } from '../common/auth/current-actor.decorator';
import { JwtAuthGuard } from '../common/auth/jwt-auth.guard';
import { PermissionsGuard } from '../common/auth/permissions.guard';
import { RequirePermissions } from '../common/auth/require-permissions.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { apiError, zodOpenApiSchema } from '../common/swagger/zod-openapi';
import { SubscriptionsService } from './subscriptions.service';

@ApiTags('subscription')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PermissionsGuard)
@AllowDuringLapse()
@ApiUnauthorizedResponse(apiError('Authentication failed or the account is inactive'))
@ApiForbiddenResponse(apiError('Missing `subscription:manage`'))
@Controller('subscription')
export class SubscriptionsController {
  constructor(private readonly subscriptions: SubscriptionsService) {}

  @Get()
  @ApiOperation({
    summary: "The restaurant's plan",
    description: 'Plan, state, dates and scheduled change. Any signed-in user.',
  })
  @ApiOkResponse({ description: 'Plan', schema: zodOpenApiSchema(subscriptionResponseSchema) })
  get(@CurrentActor() actor: Actor): Promise<SubscriptionResponse> {
    return this.subscriptions.get(actor.restaurantId);
  }

  @Get('payments')
  @RequirePermissions(Permission.SUBSCRIPTION_MANAGE)
  @ApiOperation({
    summary: 'Plan payment history',
    description: 'The latest 50 completed payments, newest first. Requires `subscription:manage`.',
  })
  @ApiOkResponse({
    description: 'Payments',
    schema: zodOpenApiSchema(subscriptionPaymentListResponseSchema),
  })
  payments(@CurrentActor() actor: Actor): Promise<SubscriptionPaymentListResponse> {
    return this.subscriptions.listPayments(actor.restaurantId);
  }

  @Post('quote')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(Permission.SUBSCRIPTION_MANAGE)
  @ApiOperation({
    summary: 'Price a plan purchase',
    description:
      'Amount due now to subscribe, renew or upgrade, with 18% GST. An upgrade keeps the running term, so its interval may differ from the one asked for. Requires `subscription:manage`.',
  })
  @ApiOkResponse({ description: 'Quote', schema: zodOpenApiSchema(quoteResponseSchema) })
  @ApiNotFoundResponse(apiError('Plan not found'))
  @ApiConflictResponse(apiError("This plan can't be bought right now, e.g. it's a downgrade"))
  quote(
    @CurrentActor() actor: Actor,
    @Body(new ZodValidationPipe(quoteRequestSchema)) body: QuoteRequest,
  ): Promise<QuoteResponse> {
    return this.subscriptions.quote(actor.restaurantId, body);
  }

  @Post('checkout')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(Permission.SUBSCRIPTION_MANAGE)
  @ApiOperation({
    summary: 'Start paying for a plan',
    description:
      'Creates the payment order, or returns the open one for the same purchase. Requires `subscription:manage`.',
  })
  @ApiOkResponse({ description: 'Order', schema: zodOpenApiSchema(startCheckoutResponseSchema) })
  @ApiNotFoundResponse(apiError('Plan not found'))
  @ApiConflictResponse(apiError("This plan can't be bought right now, e.g. it's a downgrade"))
  @ApiServiceUnavailableResponse(apiError("Plan payments aren't available"))
  checkout(
    @CurrentActor() actor: Actor,
    @Body(new ZodValidationPipe(startCheckoutRequestSchema)) body: StartCheckoutRequest,
  ): Promise<StartCheckoutResponse> {
    return this.subscriptions.startCheckout(actor, body);
  }

  @Post('checkout/simulate')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(Permission.SUBSCRIPTION_MANAGE)
  @ApiOperation({
    summary: 'Test provider only: pay an order',
    description: 'Returns the body to send to `checkout/confirm`. 404 with a real provider.',
  })
  @ApiOkResponse({
    description: 'Confirmation',
    schema: zodOpenApiSchema(simulateCheckoutResponseSchema),
  })
  @ApiNotFoundResponse(apiError('Payment not found, or not the test provider'))
  simulate(
    @CurrentActor() actor: Actor,
    @Body(new ZodValidationPipe(simulateCheckoutRequestSchema)) body: SimulateCheckoutRequest,
  ): Promise<SimulateCheckoutResponse> {
    return this.subscriptions.simulateCheckout(actor, body);
  }

  @Post('checkout/confirm')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(Permission.SUBSCRIPTION_MANAGE)
  @ApiOperation({
    summary: 'Confirm a plan payment',
    description:
      'Verifies the payment signature and updates the plan. Safe to repeat. Requires `subscription:manage`.',
  })
  @ApiOkResponse({
    description: 'Updated plan',
    schema: zodOpenApiSchema(subscriptionResponseSchema),
  })
  @ApiBadRequestResponse(apiError("The payment couldn't be verified"))
  @ApiNotFoundResponse(apiError('Payment not found'))
  @ApiServiceUnavailableResponse(apiError("Plan payments aren't available"))
  confirm(
    @CurrentActor() actor: Actor,
    @Body(new ZodValidationPipe(confirmCheckoutRequestSchema)) body: ConfirmCheckoutRequest,
  ): Promise<SubscriptionResponse> {
    return this.subscriptions.confirm(actor, body);
  }

  @Post('downgrade')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(Permission.SUBSCRIPTION_MANAGE)
  @ApiOperation({
    summary: 'Schedule a smaller plan',
    description: 'Takes effect when the current term ends. Requires `subscription:manage`.',
  })
  @ApiOkResponse({
    description: 'Updated plan',
    schema: zodOpenApiSchema(subscriptionResponseSchema),
  })
  @ApiNotFoundResponse(apiError('Plan not found'))
  @ApiConflictResponse(apiError('Not a smaller plan, or no paid term is running'))
  scheduleDowngrade(
    @CurrentActor() actor: Actor,
    @Body(new ZodValidationPipe(scheduleDowngradeRequestSchema)) body: ScheduleDowngradeRequest,
  ): Promise<SubscriptionResponse> {
    return this.subscriptions.scheduleDowngrade(actor.restaurantId, body);
  }

  @Delete('downgrade')
  @RequirePermissions(Permission.SUBSCRIPTION_MANAGE)
  @ApiOperation({
    summary: 'Cancel the scheduled plan change',
    description: 'Possible until it is paid for. Requires `subscription:manage`.',
  })
  @ApiOkResponse({
    description: 'Updated plan',
    schema: zodOpenApiSchema(subscriptionResponseSchema),
  })
  @ApiConflictResponse(apiError('Nothing is scheduled, or it is already paid for'))
  cancelDowngrade(@CurrentActor() actor: Actor): Promise<SubscriptionResponse> {
    return this.subscriptions.cancelDowngrade(actor.restaurantId);
  }
}
