import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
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
  type StartStockCountRequest,
  startStockCountRequestSchema,
  type StockCountListQuery,
  stockCountListQuerySchema,
  type StockCountListResponse,
  stockCountListResponseSchema,
  type StockCountSheet,
  stockCountSheetSchema,
  type StockCountSummary,
  stockCountSummarySchema,
  type UpsertStockCountLineRequest,
  upsertStockCountLineRequestSchema,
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
import { StockCountsService } from './stock-counts.service';

@ApiTags('stock-counts')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PermissionsGuard, FeatureGuard)
@RequirePermissions(Permission.STOCK_COUNT_WRITE)
@ApiUnauthorizedResponse(apiError('Authentication failed or the account is inactive'))
@ApiForbiddenResponse(apiError('Missing stock-count:write'))
@RequireFeature(Feature.INVENTORY)
@Controller('stock-counts')
export class StockCountsController {
  constructor(private readonly service: StockCountsService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Stock counts, newest first' })
  @ApiZodQuery(stockCountListQuerySchema)
  @ApiOkResponse({ schema: zodOpenApiSchema(stockCountListResponseSchema) })
  list(
    @CurrentActor() actor: Actor,
    @Query(new ZodValidationPipe(stockCountListQuerySchema)) query: StockCountListQuery,
  ): Promise<StockCountListResponse> {
    return this.service.list(actor, query);
  }

  @Post()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Start a stock count (one open count per restaurant)',
    description:
      'Blind follows the restaurant setting unless a loss:read holder passes blind: false. stockItemIds makes it a spot count.',
  })
  @ApiBody({ schema: zodOpenApiSchema(startStockCountRequestSchema) })
  @ApiOkResponse({ schema: zodOpenApiSchema(stockCountSheetSchema) })
  @ApiBadRequestResponse(apiError('A spot-count ingredient is archived or has no opening stock'))
  @ApiConflictResponse(apiError('Another count is still open'))
  start(
    @CurrentActor() actor: Actor,
    @Body(new ZodValidationPipe(startStockCountRequestSchema)) input: StartStockCountRequest,
  ): Promise<StockCountSheet> {
    return this.service.start(actor, input);
  }

  @Get(':id')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'The count sheet, grouped by storage area',
    description: 'Expected quantities are null while a blind count is open.',
  })
  @ApiOkResponse({ schema: zodOpenApiSchema(stockCountSheetSchema) })
  @ApiNotFoundResponse(apiError('Stock count not found'))
  sheet(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<StockCountSheet> {
    return this.service.sheet(actor, id);
  }

  @Put(':id/lines/:stockItemId')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Save one counted ingredient (last write wins)' })
  @ApiBody({ schema: zodOpenApiSchema(upsertStockCountLineRequestSchema) })
  @ApiOkResponse({ schema: zodOpenApiSchema(stockCountSheetSchema) })
  @ApiBadRequestResponse(apiError('The unit does not fit the ingredient'))
  @ApiNotFoundResponse(apiError('Count not found, or the ingredient is not on the sheet'))
  @ApiConflictResponse(apiError('The count is no longer open'))
  saveLine(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('stockItemId', ParseUUIDPipe) stockItemId: string,
    @Body(new ZodValidationPipe(upsertStockCountLineRequestSchema))
    input: UpsertStockCountLineRequest,
  ): Promise<StockCountSheet> {
    return this.service.saveLine(actor, id, stockItemId, input);
  }

  @Post(':id/fill-expected')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Fill never-counted ingredients with their system quantity (assumed lines)',
    description:
      'Only ingredients with no earlier submitted count, no line on this count, stock ≥ 0 and no recount flag. Lines are marked ASSUMED. Works on blind counts.',
  })
  @ApiOkResponse({ schema: zodOpenApiSchema(stockCountSheetSchema) })
  @ApiBadRequestResponse(apiError('No ingredient on the sheet can be filled'))
  @ApiNotFoundResponse(apiError('Stock count not found'))
  @ApiConflictResponse(apiError('The count is no longer open'))
  fillExpected(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<StockCountSheet> {
    return this.service.fillExpected(actor, id);
  }

  @Delete(':id/lines/:stockItemId')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Clear one counted ingredient' })
  @ApiOkResponse({ schema: zodOpenApiSchema(stockCountSheetSchema) })
  @ApiNotFoundResponse(apiError('Count or line not found'))
  @ApiConflictResponse(apiError('The count is no longer open'))
  clearLine(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('stockItemId', ParseUUIDPipe) stockItemId: string,
  ): Promise<StockCountSheet> {
    return this.service.clearLine(actor, id, stockItemId);
  }

  @Post(':id/submit')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Submit the count (analysis only; stock is not changed)',
    description: "Snapshots each line's system quantity as of the moment it was counted.",
  })
  @ApiOkResponse({ schema: zodOpenApiSchema(stockCountSheetSchema) })
  @ApiBadRequestResponse(apiError('Nothing counted'))
  @ApiConflictResponse(apiError('The count is no longer open'))
  submit(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<StockCountSheet> {
    return this.service.submit(actor, id);
  }

  @Post(':id/apply')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Apply a submitted count to stock (ADJUSTMENT movements, once)',
    description: 'Moves each ingredient by counted − system quantity and clears recount flags.',
  })
  @ApiOkResponse({ schema: zodOpenApiSchema(stockCountSheetSchema) })
  @ApiConflictResponse(apiError('Not submitted, already applied, or an ingredient has no cost'))
  apply(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<StockCountSheet> {
    return this.service.apply(actor, id);
  }

  @Delete(':id')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Cancel an open count' })
  @ApiOkResponse({ schema: zodOpenApiSchema(stockCountSummarySchema) })
  @ApiNotFoundResponse(apiError('Stock count not found'))
  @ApiConflictResponse(apiError('The count is no longer open'))
  cancel(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<StockCountSummary> {
    return this.service.cancel(actor, id);
  }
}
