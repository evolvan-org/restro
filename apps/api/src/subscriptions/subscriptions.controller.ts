import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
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
  type ChooseTrialPlanRequest,
  chooseTrialPlanRequestSchema,
  type ConfirmCheckoutRequest,
  confirmCheckoutRequestSchema,
  type ConfirmMandateRequest,
  confirmMandateRequestSchema,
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
  type SimulateMandateRequest,
  simulateMandateRequestSchema,
  type StartCheckoutRequest,
  startCheckoutRequestSchema,
  type StartCheckoutResponse,
  startCheckoutResponseSchema,
  type StartMandateRequest,
  startMandateRequestSchema,
  type StartMandateResponse,
  startMandateResponseSchema,
  type SubscriptionPaymentListResponse,
  subscriptionPaymentListResponseSchema,
  type SubscriptionResponse,
  subscriptionResponseSchema,
} from '@rms/api-contract';
import { AUTO_DEBIT_ENABLED } from '@rms/entitlements';
import { Permission } from '@rms/permissions';

import { AllowDuringLapse } from '../common/auth/allow-during-lapse.decorator';
import { AllowDuringSetup } from '../common/auth/allow-during-setup.decorator';
import type { Actor } from '../common/auth/authenticated-request';
import { CurrentActor } from '../common/auth/current-actor.decorator';
import { JwtAuthGuard } from '../common/auth/jwt-auth.guard';
import { PermissionsGuard } from '../common/auth/permissions.guard';
import {
  RequireAnyPermission,
  RequirePermissions,
} from '../common/auth/require-permissions.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { apiError, zodOpenApiSchema } from '../common/swagger/zod-openapi';
import { MandatesService } from './mandates.service';
import { SubscriptionsService } from './subscriptions.service';

@ApiTags('subscription')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PermissionsGuard)
@AllowDuringSetup()
@AllowDuringLapse()
@ApiUnauthorizedResponse(apiError('Authentication failed or the account is inactive'))
@ApiForbiddenResponse(apiError('Missing `subscription:manage`'))
@Controller('subscription')
export class SubscriptionsController {
  constructor(
    private readonly subscriptions: SubscriptionsService,
    private readonly mandates: MandatesService,
  ) {}

  @Get()
  @ApiOperation({
    summary: "The restaurant's plan",
    description: 'Plan, state, dates and scheduled change. Any signed-in user.',
  })
  @ApiOkResponse({ description: 'Plan', schema: zodOpenApiSchema(subscriptionResponseSchema) })
  @ApiNotFoundResponse(apiError('No plan picked yet, so setup is unfinished'))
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

  @Post('trial-plan')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(Permission.SUBSCRIPTION_MANAGE)
  @ApiOperation({
    summary: 'Choose the plan to try for free',
    description:
      'In setup this starts the 14-day trial; later it switches the trial to another plan. Requires `subscription:manage`.',
  })
  @ApiOkResponse({
    description: 'Updated plan',
    schema: zodOpenApiSchema(subscriptionResponseSchema),
  })
  @ApiNotFoundResponse(apiError('Plan not found'))
  @ApiConflictResponse(apiError('The trial is over, or auto-debit is on'))
  chooseTrialPlan(
    @CurrentActor() actor: Actor,
    @Body(new ZodValidationPipe(chooseTrialPlanRequestSchema)) body: ChooseTrialPlanRequest,
  ): Promise<SubscriptionResponse> {
    return this.subscriptions.chooseTrialPlan(actor.restaurantId, body);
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
    summary: 'Start a one-time plan payment',
    description:
      'For annual plans, upgrades, and starting again after a lock. An unpaid invoice is settled by it, or replaced when another plan is bought. Creates the payment order, or returns the open one for the same purchase. Requires `subscription:manage`.',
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
  @RequireAnyPermission(Permission.SUBSCRIPTION_MANAGE, Permission.SUBSCRIPTION_PAY)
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
  @RequireAnyPermission(Permission.SUBSCRIPTION_MANAGE, Permission.SUBSCRIPTION_PAY)
  @ApiOperation({
    summary: 'Confirm a plan payment',
    description:
      'Verifies the payment signature and updates the plan. Safe to repeat. Requires `subscription:manage` or `subscription:pay`.',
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

  @Post('mandate')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(Permission.SUBSCRIPTION_MANAGE)
  @ApiOperation({
    summary: 'Start auto-debit for a monthly plan (turned off)',
    description:
      'Creates the approval the owner completes in Razorpay Checkout, or returns the open one. The first month is charged on approval, or when the running trial or paid term ends. Requires `subscription:manage`.',
  })
  @ApiOkResponse({ description: 'Approval', schema: zodOpenApiSchema(startMandateResponseSchema) })
  @ApiNotFoundResponse(apiError('Plan not found, or auto-debit is turned off'))
  @ApiConflictResponse(apiError("Already on, or this plan can't be bought this way right now"))
  @ApiServiceUnavailableResponse(apiError("Plan payments aren't available"))
  startMandate(
    @CurrentActor() actor: Actor,
    @Body(new ZodValidationPipe(startMandateRequestSchema)) body: StartMandateRequest,
  ): Promise<StartMandateResponse> {
    if (!AUTO_DEBIT_ENABLED) throw new NotFoundException('Auto-debit is turned off');
    return this.mandates.start(actor, body);
  }

  @Post('mandate/simulate')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(Permission.SUBSCRIPTION_MANAGE)
  @ApiOperation({
    summary: 'Test provider only: approve auto-debit',
    description: 'Approves and confirms it. 404 with a real provider.',
  })
  @ApiOkResponse({
    description: 'Updated plan',
    schema: zodOpenApiSchema(subscriptionResponseSchema),
  })
  @ApiNotFoundResponse(apiError('Approval not found, or not the test provider'))
  async simulateMandate(
    @CurrentActor() actor: Actor,
    @Body(new ZodValidationPipe(simulateMandateRequestSchema)) body: SimulateMandateRequest,
  ): Promise<SubscriptionResponse> {
    await this.mandates.simulateApproval(actor, body.mandateId);
    return this.confirmMandate(actor, body);
  }

  @Post('mandate/confirm')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(Permission.SUBSCRIPTION_MANAGE)
  @ApiOperation({
    summary: 'Confirm auto-debit after Checkout',
    description:
      "Reads the approval from Razorpay and updates the plan. Safe to repeat, e.g. after a 503 while Razorpay hasn't recorded it yet. Requires `subscription:manage`.",
  })
  @ApiOkResponse({
    description: 'Updated plan',
    schema: zodOpenApiSchema(subscriptionResponseSchema),
  })
  @ApiNotFoundResponse(apiError('Approval not found'))
  @ApiConflictResponse(apiError('The plan changed since, so auto-debit was not turned on'))
  @ApiServiceUnavailableResponse(apiError("Razorpay hasn't confirmed it yet"))
  async confirmMandate(
    @CurrentActor() actor: Actor,
    @Body(new ZodValidationPipe(confirmMandateRequestSchema)) body: ConfirmMandateRequest,
  ): Promise<SubscriptionResponse> {
    await this.mandates.confirm(actor, body.mandateId);
    return this.subscriptions.get(actor.restaurantId);
  }

  @Delete('mandate')
  @RequirePermissions(Permission.SUBSCRIPTION_MANAGE)
  @ApiOperation({
    summary: 'Turn off auto-debit',
    description: 'The plan runs to its paid end date. Requires `subscription:manage`.',
  })
  @ApiOkResponse({
    description: 'Updated plan',
    schema: zodOpenApiSchema(subscriptionResponseSchema),
  })
  @ApiConflictResponse(apiError('Auto-debit is already off'))
  async turnOffMandate(@CurrentActor() actor: Actor): Promise<SubscriptionResponse> {
    await this.mandates.turnOff(actor.restaurantId);
    return this.subscriptions.get(actor.restaurantId);
  }

  @Post('downgrade')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(Permission.SUBSCRIPTION_MANAGE)
  @ApiOperation({
    summary: 'Schedule a smaller plan',
    description:
      'It is on the next invoice, when the current term ends. Requires `subscription:manage`.',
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
