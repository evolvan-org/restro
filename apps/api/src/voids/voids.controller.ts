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
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiBody,
  ApiConflictResponse,
  ApiConsumes,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import {
  type CreateVoidReasonRequest,
  createVoidReasonRequestSchema,
  type ItemVoid,
  itemVoidSchema,
  type MyVoidRestrictionResponse,
  myVoidRestrictionResponseSchema,
  type PendingVoidsQuery,
  pendingVoidsQuerySchema,
  pendingVoidsResponseSchema,
  type ResolveVoidRequest,
  resolveVoidRequestSchema,
  type ServeTarget,
  serveTargetsResponseSchema,
  type SettleKitchenWasteRequest,
  settleKitchenWasteRequestSchema,
  type UpdateVoidReasonRequest,
  updateVoidReasonRequestSchema,
  type VoidOrderItemRequest,
  voidOrderItemRequestSchema,
  type VoidOrderRequest,
  voidOrderRequestSchema,
  type VoidOrderResponse,
  voidOrderResponseSchema,
  type VoidReason,
  type VoidReasonListQuery,
  voidReasonListQuerySchema,
  voidReasonListResponseSchema,
  voidReasonSchema,
  WASTE_PHOTO_MAX_BYTES,
  wasteOrderItemFieldsSchema,
  type WasteOrderItemRequest,
  wasteVoidFieldsSchema,
  type WasteVoidRequest,
} from '@rms/api-contract';
import { Feature } from '@rms/entitlements';
import { Permission } from '@rms/permissions';

import type { Actor } from '../common/auth/authenticated-request';
import { CurrentActor } from '../common/auth/current-actor.decorator';
import { FeatureGuard } from '../common/auth/feature.guard';
import { JwtAuthGuard } from '../common/auth/jwt-auth.guard';
import { PermissionsGuard } from '../common/auth/permissions.guard';
import { RequireFeature } from '../common/auth/require-feature.decorator';
import { RequirePermissions } from '../common/auth/require-permissions.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { apiError, ApiZodQuery, zodOpenApiSchema } from '../common/swagger/zod-openapi';
import type { UploadedPhoto } from '../waste/waste.service';
import { VoidsService } from './voids.service';

@ApiTags('orders')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PermissionsGuard)
@ApiUnauthorizedResponse(apiError('Authentication failed or the account is inactive'))
@ApiForbiddenResponse(apiError('Missing void permission'))
@Controller('orders')
export class VoidsController {
  constructor(private readonly service: VoidsService) {}

  @Get('void-reasons')
  @Header('Cache-Control', 'no-store')
  @RequirePermissions(Permission.ORDER_READ)
  @ApiOperation({ summary: 'Active void reasons for the void dialogs' })
  @ApiZodQuery(voidReasonListQuerySchema)
  @ApiOkResponse({ schema: zodOpenApiSchema(voidReasonListResponseSchema) })
  reasons(
    @CurrentActor() actor: Actor,
    @Query(new ZodValidationPipe(voidReasonListQuerySchema)) query: VoidReasonListQuery,
  ): Promise<VoidReason[]> {
    return this.service.reasons(actor, { ...query, activeOnly: true });
  }

  @Get('voids/my-restriction')
  @Header('Cache-Control', 'no-store')
  @RequirePermissions(Permission.ORDER_READ)
  @ApiOperation({
    summary: "The signed-in user's active void restriction",
    description:
      'Set from a Loss Detective case: until then, items the kitchen has started need another manager to void.',
  })
  @ApiOkResponse({ schema: zodOpenApiSchema(myVoidRestrictionResponseSchema) })
  myRestriction(@CurrentActor() actor: Actor): Promise<MyVoidRestrictionResponse> {
    return this.service.myRestriction(actor);
  }

  @Post(':orderId/void')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RequirePermissions(Permission.ORDER_VOID)
  @ApiOperation({
    summary: 'Void a whole order before prep (soft delete)',
    description:
      'Only while no ticket has left PENDING and nothing is paid. Cancels pending tickets and an open bill, closes QR visits, and frees the table or keeps the guests seated.',
  })
  @ApiBody({ schema: zodOpenApiSchema(voidOrderRequestSchema) })
  @ApiOkResponse({ schema: zodOpenApiSchema(voidOrderResponseSchema) })
  @ApiBadRequestResponse(apiError('Unknown reason, or "Other" without text'))
  @ApiNotFoundResponse(apiError('Order not found'))
  @ApiConflictResponse(apiError('Order closed, being prepared, or already paid'))
  voidOrder(
    @CurrentActor() actor: Actor,
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Body(new ZodValidationPipe(voidOrderRequestSchema)) input: VoidOrderRequest,
  ): Promise<VoidOrderResponse> {
    return this.service.voidOrder(actor, orderId, input);
  }

  @Get('voids/pending')
  @Header('Cache-Control', 'no-store')
  @RequirePermissions(Permission.WASTE_LOG)
  @ApiOperation({
    summary: 'Voids after cooking still waiting for the station to say what happened',
  })
  @ApiZodQuery(pendingVoidsQuerySchema)
  @ApiOkResponse({ schema: zodOpenApiSchema(pendingVoidsResponseSchema) })
  pending(
    @CurrentActor() actor: Actor,
    @Query(new ZodValidationPipe(pendingVoidsQuerySchema)) query: PendingVoidsQuery,
  ): Promise<ItemVoid[]> {
    return this.service.pending(actor, query.destination);
  }

  @Get('voids/:voidId/serve-targets')
  @Header('Cache-Control', 'no-store')
  @RequirePermissions(Permission.WASTE_LOG)
  @ApiOperation({
    summary: "Other tables' ticket lines a voided dish can be served to (REST-151)",
    description:
      'Same dish and portion, on another open order, not yet served, with units no other voided dish covers.',
  })
  @ApiOkResponse({ schema: zodOpenApiSchema(serveTargetsResponseSchema) })
  serveTargets(
    @CurrentActor() actor: Actor,
    @Param('voidId', ParseUUIDPipe) voidId: string,
  ): Promise<ServeTarget[]> {
    return this.service.serveTargets(actor, voidId);
  }

  @Get('voids/:voidId')
  @Header('Cache-Control', 'no-store')
  @RequirePermissions(Permission.WASTE_LOG)
  @ApiOperation({ summary: 'One void, for the station resolution sheet' })
  @ApiOkResponse({ schema: zodOpenApiSchema(itemVoidSchema) })
  @ApiNotFoundResponse(apiError('Void not found'))
  detail(
    @CurrentActor() actor: Actor,
    @Param('voidId', ParseUUIDPipe) voidId: string,
  ): Promise<ItemVoid> {
    return this.service.detail(actor, voidId);
  }

  @Post('voids/:voidId/resolve')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RequirePermissions(Permission.WASTE_LOG)
  @ApiOperation({
    summary: 'Say what happened to a dish voided after cooking started',
    description:
      'SERVED_ELSEWHERE keeps the sale deduction; RETURN_TO_STOCK gives the stock back (SALE_REVERSAL), only while PREPARING or for a bar void; GIVEN_TO_GUEST (charged voids only) keeps the sale. Logging as waste goes through POST /waste/entries with kotItemVoidId. The first teammate to confirm wins.',
  })
  @ApiBody({ schema: zodOpenApiSchema(resolveVoidRequestSchema) })
  @ApiOkResponse({ schema: zodOpenApiSchema(itemVoidSchema) })
  @ApiNotFoundResponse(apiError('Void not found'))
  @ApiConflictResponse(
    apiError('A teammate already resolved this void, or the outcome is not allowed for it'),
  )
  resolve(
    @CurrentActor() actor: Actor,
    @Param('voidId', ParseUUIDPipe) voidId: string,
    @Body(new ZodValidationPipe(resolveVoidRequestSchema)) input: ResolveVoidRequest,
  ): Promise<ItemVoid> {
    return this.service.resolve(actor, voidId, input);
  }

  @Post('voids/:voidId/waste')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RequirePermissions(Permission.WASTE_LOG)
  @ApiOperation({
    summary: 'Log a dish voided after cooking as waste (REST-151)',
    description:
      'ORDER (the void dialog, right after voiding): a photo is required. STATION (kitchen / bar display, kot:update-status): the photo may follow from a phone. The waste entry resolves the void.',
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['entry'],
      properties: {
        photo: { type: 'string', format: 'binary', description: 'JPEG, PNG or WebP, ≤ 8 MB' },
        entry: { type: 'string', description: 'JSON: wasteVoidRequestSchema' },
      },
    },
  })
  @ApiOkResponse({ schema: zodOpenApiSchema(itemVoidSchema) })
  @ApiBadRequestResponse(apiError('No photo or unknown reason'))
  @ApiNotFoundResponse(apiError('Void not found'))
  @ApiConflictResponse(apiError('A teammate already resolved this void'))
  @UseInterceptors(
    FileInterceptor('photo', { limits: { fileSize: WASTE_PHOTO_MAX_BYTES, files: 1, fields: 1 } }),
  )
  wasteVoid(
    @CurrentActor() actor: Actor,
    @Param('voidId', ParseUUIDPipe) voidId: string,
    @UploadedFile() photo: UploadedPhoto | undefined,
    @Body(new ZodValidationPipe(wasteVoidFieldsSchema)) fields: { entry: WasteVoidRequest },
  ): Promise<ItemVoid> {
    return this.service.wasteVoid(actor, voidId, fields.entry, photo);
  }

  /**
   * Permission is checked in the service under the order lock: `order:void` or `order:void-sent`
   * for unsent / pending units, `order:void-sent` once a started ticket is touched.
   */
  @Post(':orderId/items/:itemId/void')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RequirePermissions(Permission.ORDER_READ)
  @ApiOperation({
    summary: 'Void units of one order line (full or partial)',
    description:
      'Takes unsent units first, then pending, then started ones. Started units need order:void-sent and ask the station for a resolution. An open bill re-totals; unpaid QR splits are cleared.',
  })
  @ApiBody({ schema: zodOpenApiSchema(voidOrderItemRequestSchema) })
  @ApiOkResponse({ schema: zodOpenApiSchema(voidOrderResponseSchema) })
  @ApiBadRequestResponse(apiError('Unknown reason, too many units, or a combo component target'))
  @ApiNotFoundResponse(apiError('Order or line not found'))
  @ApiConflictResponse(apiError('Order closed, already paid, or changed on another screen'))
  voidItem(
    @CurrentActor() actor: Actor,
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Param('itemId', ParseUUIDPipe) itemId: string,
    @Body(new ZodValidationPipe(voidOrderItemRequestSchema)) input: VoidOrderItemRequest,
  ): Promise<VoidOrderResponse> {
    return this.service.voidItem(actor, orderId, itemId, input);
  }

  @Post(':orderId/items/:itemId/waste')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RequirePermissions(Permission.WASTE_LOG)
  @ApiOperation({
    summary: 'Send started units of a line to waste (REST-151)',
    description:
      'ORDER (order screen): a photo is required and the units come off the bill. STATION (kitchen / bar display, kot:update-status): one ticket line, the photo may follow, and the units stay billed until the captain picks Remake or Take off bill.',
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['entry'],
      properties: {
        photo: { type: 'string', format: 'binary', description: 'JPEG, PNG or WebP, ≤ 8 MB' },
        entry: { type: 'string', description: 'JSON: wasteOrderItemRequestSchema' },
      },
    },
  })
  @ApiOkResponse({ schema: zodOpenApiSchema(voidOrderResponseSchema) })
  @ApiBadRequestResponse(apiError('No photo, unknown reason, or more than was started'))
  @ApiConflictResponse(apiError('Not started yet, order closed, or already paid'))
  @UseInterceptors(
    FileInterceptor('photo', { limits: { fileSize: WASTE_PHOTO_MAX_BYTES, files: 1, fields: 1 } }),
  )
  wasteItem(
    @CurrentActor() actor: Actor,
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Param('itemId', ParseUUIDPipe) itemId: string,
    @UploadedFile() photo: UploadedPhoto | undefined,
    @Body(new ZodValidationPipe(wasteOrderItemFieldsSchema))
    fields: { entry: WasteOrderItemRequest },
  ): Promise<VoidOrderResponse> {
    return this.service.wasteItem(actor, orderId, itemId, fields.entry, photo);
  }

  @Post(':orderId/kitchen-waste/:voidId')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RequirePermissions(Permission.ORDER_READ)
  @ApiOperation({
    summary: 'Remake a dish the kitchen wasted, or take it off the bill (REST-151)',
  })
  @ApiBody({ schema: zodOpenApiSchema(settleKitchenWasteRequestSchema) })
  @ApiOkResponse({ schema: zodOpenApiSchema(voidOrderResponseSchema) })
  @ApiConflictResponse(apiError('Already handled, order closed, or already paid'))
  settleKitchenWaste(
    @CurrentActor() actor: Actor,
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Param('voidId', ParseUUIDPipe) voidId: string,
    @Body(new ZodValidationPipe(settleKitchenWasteRequestSchema)) input: SettleKitchenWasteRequest,
  ): Promise<VoidOrderResponse> {
    return this.service.settleKitchenWaste(actor, orderId, voidId, input);
  }
}

@ApiTags('restaurant')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PermissionsGuard, FeatureGuard)
@ApiUnauthorizedResponse(apiError('Authentication failed or the account is inactive'))
@ApiForbiddenResponse(apiError('Missing restaurant settings permission'))
@RequireFeature(Feature.VOID_CONTROLS)
@Controller('restaurant/void-reasons')
export class VoidReasonsController {
  constructor(private readonly service: VoidsService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @RequirePermissions(Permission.SETTINGS_READ)
  @ApiOperation({ summary: 'Void reasons, including disabled ones' })
  @ApiZodQuery(voidReasonListQuerySchema)
  @ApiOkResponse({ schema: zodOpenApiSchema(voidReasonListResponseSchema) })
  list(
    @CurrentActor() actor: Actor,
    @Query(new ZodValidationPipe(voidReasonListQuerySchema)) query: VoidReasonListQuery,
  ): Promise<VoidReason[]> {
    return this.service.reasons(actor, query);
  }

  @Post()
  @RequirePermissions(Permission.RESTAURANT_WRITE)
  @ApiOperation({ summary: 'Add a void reason' })
  @ApiBody({ schema: zodOpenApiSchema(createVoidReasonRequestSchema) })
  @ApiOkResponse({ schema: zodOpenApiSchema(voidReasonSchema) })
  @ApiConflictResponse(apiError('A reason with this name already exists'))
  create(
    @CurrentActor() actor: Actor,
    @Body(new ZodValidationPipe(createVoidReasonRequestSchema)) input: CreateVoidReasonRequest,
  ): Promise<VoidReason> {
    return this.service.createReason(actor, input);
  }

  @Patch(':id')
  @RequirePermissions(Permission.RESTAURANT_WRITE)
  @ApiOperation({ summary: 'Rename, re-flag or switch a void reason on/off' })
  @ApiBody({ schema: zodOpenApiSchema(updateVoidReasonRequestSchema) })
  @ApiOkResponse({ schema: zodOpenApiSchema(voidReasonSchema) })
  @ApiNotFoundResponse(apiError('Void reason not found'))
  update(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(updateVoidReasonRequestSchema)) input: UpdateVoidReasonRequest,
  ): Promise<VoidReason> {
    return this.service.updateReason(actor, id, input);
  }
}
