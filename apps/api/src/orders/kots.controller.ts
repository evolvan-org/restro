import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiBody,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import {
  type DispatchBoardResponse,
  dispatchBoardResponseSchema,
  type KotBoardQuery,
  kotBoardQuerySchema,
  type KotBoardResponse,
  kotBoardResponseSchema,
  type KotQueueQuery,
  kotQueueQuerySchema,
  type KotQueueResponse,
  kotQueueResponseSchema,
  type PreparationControlRequest,
  preparationControlRequestSchema,
  type PreparationHistoryQuery,
  preparationHistoryQuerySchema,
  type PreparationHistoryResponse,
  preparationHistoryResponseSchema,
  type SendDispatchRequest,
  sendDispatchRequestSchema,
  type SendDispatchResponse,
  sendDispatchResponseSchema,
  type UpdateKotStatusRequest,
  updateKotStatusRequestSchema,
  type UpdateKotStatusResponse,
  updateKotStatusResponseSchema,
} from '@rms/api-contract';
import { Permission } from '@rms/permissions';

import type { Actor } from '../common/auth/authenticated-request';
import { CurrentActor } from '../common/auth/current-actor.decorator';
import { JwtAuthGuard } from '../common/auth/jwt-auth.guard';
import { PermissionsGuard } from '../common/auth/permissions.guard';
import { RequirePermissions } from '../common/auth/require-permissions.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { apiError, ApiZodQuery, zodOpenApiSchema } from '../common/swagger/zod-openapi';
import { OrdersService } from './orders.service';

@ApiTags('kots')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PermissionsGuard)
@ApiUnauthorizedResponse(apiError('Authentication failed or the account is inactive'))
@ApiForbiddenResponse(apiError('Missing the permission required by this route'))
@Controller('kots')
export class KotsController {
  constructor(private readonly service: OrdersService) {}

  @Patch(':id/preparation')
  @Header('Cache-Control', 'no-store')
  @RequirePermissions(Permission.KOT_UPDATE_STATUS)
  @ApiOperation({ summary: 'Accept, hold, release, prioritise or set a target for a ticket' })
  @ApiBody({ schema: zodOpenApiSchema(preparationControlRequestSchema) })
  @ApiOkResponse({ schema: zodOpenApiSchema(updateKotStatusResponseSchema) })
  @ApiBadRequestResponse(apiError('Invalid preparation action'))
  @ApiNotFoundResponse(apiError('KOT not found in the caller restaurant'))
  @ApiConflictResponse(apiError('Ticket changed or the action is not allowed in its current state'))
  controlPreparation(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(preparationControlRequestSchema)) input: PreparationControlRequest,
  ): Promise<UpdateKotStatusResponse> {
    return this.service.controlPreparation(actor, id, input);
  }

  @Get(':id/preparation-history')
  @Header('Cache-Control', 'no-store')
  @RequirePermissions(Permission.KOT_READ)
  @ApiOperation({ summary: 'Read the immutable preparation timeline for a ticket' })
  @ApiZodQuery(preparationHistoryQuerySchema)
  @ApiOkResponse({ schema: zodOpenApiSchema(preparationHistoryResponseSchema) })
  @ApiNotFoundResponse(apiError('KOT not found in the caller restaurant'))
  preparationHistory(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Query(new ZodValidationPipe(preparationHistoryQuerySchema)) query: PreparationHistoryQuery,
  ): Promise<PreparationHistoryResponse> {
    return this.service.preparationHistory(actor, id, query);
  }

  @Get('board')
  @Header('Cache-Control', 'no-store')
  @RequirePermissions(Permission.KOT_READ)
  @ApiOperation({ summary: "Get a station's complete active KOT board, oldest first" })
  @ApiZodQuery(kotBoardQuerySchema)
  @ApiOkResponse({ schema: zodOpenApiSchema(kotBoardResponseSchema) })
  @ApiBadRequestResponse(apiError('Invalid destination'))
  board(
    @CurrentActor() actor: Actor,
    @Query(new ZodValidationPipe(kotBoardQuerySchema)) query: KotBoardQuery,
  ): Promise<KotBoardResponse> {
    return this.service.kotBoard(actor, query);
  }

  @Get('dispatch')
  @Header('Cache-Control', 'no-store')
  @RequirePermissions(Permission.KOT_DISPATCH)
  @ApiOperation({
    summary: 'Get the Dispatch screen: ready orders and what is still cooking',
    description:
      'Ready tickets grouped by order, longest wait first, for the stations that use dispatch. Covers every table, whoever its captain is.',
  })
  @ApiOkResponse({ schema: zodOpenApiSchema(dispatchBoardResponseSchema) })
  dispatchBoard(@CurrentActor() actor: Actor): Promise<DispatchBoardResponse> {
    return this.service.dispatchBoard(actor);
  }

  @Post('dispatch')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RequirePermissions(Permission.KOT_DISPATCH)
  @ApiOperation({
    summary: "Send an order's ready tickets to the table",
    description: 'Completes every listed ticket together. If any of them changed, none is sent.',
  })
  @ApiBody({ schema: zodOpenApiSchema(sendDispatchRequestSchema) })
  @ApiOkResponse({ schema: zodOpenApiSchema(sendDispatchResponseSchema) })
  @ApiBadRequestResponse(apiError('Invalid order or ticket ids'))
  @ApiNotFoundResponse(apiError('Order or ticket not found in the caller restaurant'))
  @ApiConflictResponse(apiError('A ticket changed, or dispatch is off for its station'))
  sendDispatch(
    @CurrentActor() actor: Actor,
    @Body(new ZodValidationPipe(sendDispatchRequestSchema)) input: SendDispatchRequest,
  ): Promise<SendDispatchResponse> {
    return this.service.sendDispatch(actor, input);
  }

  @Get()
  @Header('Cache-Control', 'no-store')
  @RequirePermissions(Permission.KOT_READ)
  @ApiOperation({
    summary: "List a station's KOTs with items and table number, oldest first",
    description:
      'Paginated FIFO queue. Defaults to PENDING, PREPARING, READY; repeat status to include COMPLETED.',
  })
  @ApiZodQuery(kotQueueQuerySchema)
  @ApiOkResponse({ schema: zodOpenApiSchema(kotQueueResponseSchema) })
  @ApiBadRequestResponse(apiError('Invalid destination, status, or pagination'))
  queue(
    @CurrentActor() actor: Actor,
    @Query(new ZodValidationPipe(kotQueueQuerySchema)) query: KotQueueQuery,
  ): Promise<KotQueueResponse> {
    return this.service.kotQueue(actor, query);
  }

  @Patch(':id/status')
  @Header('Cache-Control', 'no-store')
  @RequirePermissions(Permission.KOT_UPDATE_STATUS)
  @ApiOperation({
    summary: 'Advance a KOT to its next status and set all of its items to match',
  })
  @ApiBody({ schema: zodOpenApiSchema(updateKotStatusRequestSchema) })
  @ApiOkResponse({ schema: zodOpenApiSchema(updateKotStatusResponseSchema) })
  @ApiBadRequestResponse(apiError('Invalid id or status'))
  @ApiNotFoundResponse(apiError('KOT not found in the caller restaurant'))
  @ApiConflictResponse(apiError('Stale expected status or invalid KOT transition'))
  updateStatus(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(updateKotStatusRequestSchema)) input: UpdateKotStatusRequest,
  ): Promise<UpdateKotStatusResponse> {
    return this.service.updateKotStatus(actor, id, input);
  }
}
