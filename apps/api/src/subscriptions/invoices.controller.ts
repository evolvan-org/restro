import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import {
  type StartCheckoutResponse,
  startCheckoutResponseSchema,
  type SubscriptionInvoiceListResponse,
  subscriptionInvoiceListResponseSchema,
} from '@rms/api-contract';
import { Permission } from '@rms/permissions';

import { AllowDuringLapse } from '../common/auth/allow-during-lapse.decorator';
import { AllowDuringSetup } from '../common/auth/allow-during-setup.decorator';
import type { Actor } from '../common/auth/authenticated-request';
import { CurrentActor } from '../common/auth/current-actor.decorator';
import { JwtAuthGuard } from '../common/auth/jwt-auth.guard';
import { PermissionsGuard } from '../common/auth/permissions.guard';
import { RequirePermissions } from '../common/auth/require-permissions.decorator';
import { apiError, zodOpenApiSchema } from '../common/swagger/zod-openapi';
import { InvoicesService } from './invoices.service';
import { SubscriptionsService } from './subscriptions.service';

/** There is no route to change or delete an invoice, and the database refuses a delete. */
@ApiTags('subscription')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PermissionsGuard)
@AllowDuringSetup()
@AllowDuringLapse()
@ApiUnauthorizedResponse(apiError('Authentication failed or the account is inactive'))
@ApiForbiddenResponse(apiError('Missing `subscription:read` or `subscription:pay`'))
@Controller('subscription/invoices')
export class InvoicesController {
  constructor(
    private readonly invoices: InvoicesService,
    private readonly subscriptions: SubscriptionsService,
  ) {}

  @Get()
  @RequirePermissions(Permission.SUBSCRIPTION_READ)
  @ApiOperation({
    summary: 'Plan invoices',
    description: 'Every invoice from Restro, newest first. Requires `subscription:read`.',
  })
  @ApiOkResponse({
    description: 'Invoices',
    schema: zodOpenApiSchema(subscriptionInvoiceListResponseSchema),
  })
  list(@CurrentActor() actor: Actor): Promise<SubscriptionInvoiceListResponse> {
    return this.invoices.list(actor.restaurantId);
  }

  @Get(':id/pdf')
  @RequirePermissions(Permission.SUBSCRIPTION_READ)
  @ApiOperation({ summary: 'Invoice as a PDF', description: 'Requires `subscription:read`.' })
  @ApiProduces('application/pdf')
  @ApiOkResponse({ description: 'PDF' })
  @ApiNotFoundResponse(apiError('Invoice not found'))
  async pdf(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<StreamableFile> {
    const { file, fileName } = await this.invoices.pdf(actor.restaurantId, id);
    return new StreamableFile(file, {
      type: 'application/pdf',
      disposition: `attachment; filename="${fileName}"`,
    });
  }

  @Post(':id/pay')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(Permission.SUBSCRIPTION_PAY)
  @ApiOperation({
    summary: 'Start paying an invoice',
    description:
      'Creates the payment order, or returns the open one. Finish with `subscription/checkout/confirm`. Requires `subscription:pay`.',
  })
  @ApiOkResponse({ description: 'Order', schema: zodOpenApiSchema(startCheckoutResponseSchema) })
  @ApiNotFoundResponse(apiError('Invoice not found'))
  @ApiConflictResponse(apiError('Already paid, or its month has passed'))
  @ApiServiceUnavailableResponse(apiError("Plan payments aren't available"))
  async pay(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<StartCheckoutResponse> {
    const { packageId, interval } = await this.invoices.requirePayable(actor.restaurantId, id);
    return this.subscriptions.startCheckout(actor, { packageId, interval });
  }
}
