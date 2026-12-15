import {
  Body,
  Controller,
  Get,
  Header,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import {
  type BillRazorpayQuery,
  billRazorpayQuerySchema,
  type BillRazorpayState,
  billRazorpayStateSchema,
  type CreateRazorpayLinkRequest,
  createRazorpayLinkRequestSchema,
  type RazorpayLink,
  razorpayLinkSchema,
} from '@rms/api-contract';
import { Permission } from '@rms/permissions';

import type { Actor } from '../common/auth/authenticated-request';
import { CurrentActor } from '../common/auth/current-actor.decorator';
import { JwtAuthGuard } from '../common/auth/jwt-auth.guard';
import { PermissionsGuard } from '../common/auth/permissions.guard';
import { RequirePermissions } from '../common/auth/require-permissions.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { apiError, ApiZodQuery, zodOpenApiSchema } from '../common/swagger/zod-openapi';
import { RazorpayPaymentsService } from './razorpay-payments.service';

/** Staff POS: collect a bill with a Razorpay payment link / dynamic QR (REST-121). */
@ApiTags('billing')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PermissionsGuard)
@RequirePermissions(Permission.BILL_READ)
@ApiUnauthorizedResponse(apiError('Authentication required'))
@ApiForbiddenResponse(apiError('Missing billing or payment permission'))
@ApiNotFoundResponse(apiError('Bill not found in the caller restaurant'))
@Controller('bills/:id/razorpay')
export class RazorpayBillsController {
  constructor(private readonly payments: RazorpayPaymentsService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Online collection state: waiters for the tip and the latest payment link',
    description: 'With refresh=true, an open link is checked with Razorpay and settled if paid.',
  })
  @ApiZodQuery(billRazorpayQuerySchema)
  @ApiOkResponse({ schema: zodOpenApiSchema(billRazorpayStateSchema) })
  state(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Query(new ZodValidationPipe(billRazorpayQuerySchema)) query: BillRazorpayQuery,
  ): Promise<BillRazorpayState> {
    return this.payments.billState(actor, id, query.refresh === 'true');
  }

  @Post('link')
  @Header('Cache-Control', 'no-store')
  @RequirePermissions(Permission.PAYMENT_WRITE)
  @ApiOperation({
    summary: 'Create (or reuse) a Razorpay payment link / dynamic QR for an open bill',
    description:
      'Collects the bill total plus an optional tip for a waiter (default: the table captain). The bill settles automatically when Razorpay confirms.',
  })
  @ApiBody({ schema: zodOpenApiSchema(createRazorpayLinkRequestSchema) })
  @ApiCreatedResponse({ schema: zodOpenApiSchema(razorpayLinkSchema) })
  @ApiConflictResponse(apiError('Bill not open, items changed, or QR payments exist'))
  @ApiResponse({ status: 503, ...apiError('Razorpay is unavailable') })
  createLink(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(createRazorpayLinkRequestSchema)) input: CreateRazorpayLinkRequest,
  ): Promise<RazorpayLink> {
    return this.payments.createStaffLink(actor, id, input);
  }

  @Post('link/simulate')
  @Header('Cache-Control', 'no-store')
  @RequirePermissions(Permission.PAYMENT_WRITE)
  @ApiOperation({ summary: 'Fake mode only: simulate the guest paying the open link' })
  @ApiCreatedResponse({ schema: zodOpenApiSchema(razorpayLinkSchema) })
  simulate(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<RazorpayLink> {
    return this.payments.simulateStaffLinkPaid(actor, id);
  }
}
