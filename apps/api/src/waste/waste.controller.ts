import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import {
  type CreateWasteEntryFields,
  createWasteEntryFieldsSchema,
  type CreateWasteReasonRequest,
  createWasteReasonRequestSchema,
  type ReviewWasteEntryRequest,
  reviewWasteEntryRequestSchema,
  type UpdateWastePolicyRequest,
  updateWastePolicyRequestSchema,
  type UpdateWasteReasonRequest,
  updateWasteReasonRequestSchema,
  WASTE_PHOTO_MAX_BYTES,
  type WasteDay,
  wasteDaySchema,
  type WasteEntry,
  type WasteEntryListQuery,
  wasteEntryListQuerySchema,
  type WasteEntryListResponse,
  wasteEntryListResponseSchema,
  wasteEntrySchema,
  type WasteEstimateRequest,
  wasteEstimateRequestSchema,
  type WasteEstimateResponse,
  wasteEstimateResponseSchema,
  type WasteOptionsResponse,
  wasteOptionsResponseSchema,
  type WasteOverviewQuery,
  wasteOverviewQuerySchema,
  type WasteOverviewResponse,
  wasteOverviewResponseSchema,
  type WastePolicy,
  wastePolicySchema,
  type WasteReason,
  type WasteReasonListQuery,
  wasteReasonListQuerySchema,
  wasteReasonListResponseSchema,
  wasteReasonSchema,
} from '@rms/api-contract';
import { Feature } from '@rms/entitlements';
import { Permission } from '@rms/permissions';
import type { Response } from 'express';

import type { Actor } from '../common/auth/authenticated-request';
import { CurrentActor } from '../common/auth/current-actor.decorator';
import { FeatureGuard } from '../common/auth/feature.guard';
import { JwtAuthGuard } from '../common/auth/jwt-auth.guard';
import { PermissionsGuard } from '../common/auth/permissions.guard';
import { RequireFeature } from '../common/auth/require-feature.decorator';
import { RequirePermissions } from '../common/auth/require-permissions.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { apiError, ApiZodQuery, zodOpenApiSchema } from '../common/swagger/zod-openapi';
import { type UploadedPhoto, WasteService } from './waste.service';
import { WasteSettingsService } from './waste-settings.service';

const photoUpload = FileInterceptor('photo', {
  limits: { fileSize: WASTE_PHOTO_MAX_BYTES, files: 1, fields: 1 },
});

@ApiTags('waste')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PermissionsGuard, FeatureGuard)
@ApiUnauthorizedResponse(apiError('Authentication failed or the account is inactive'))
@ApiForbiddenResponse(apiError('The caller lacks the required waste permission'))
@RequireFeature(Feature.WASTE)
@Controller('waste')
export class WasteController {
  constructor(
    private readonly waste: WasteService,
    private readonly settings: WasteSettingsService,
  ) {}

  // ---- Logging -------------------------------------------------------------

  @Get('options')
  @RequirePermissions(Permission.WASTE_LOG)
  @ApiOperation({ summary: 'Dishes, ingredients and reasons a person can log waste against' })
  @ApiOkResponse({ schema: zodOpenApiSchema(wasteOptionsResponseSchema) })
  options(@CurrentActor() actor: Actor): Promise<WasteOptionsResponse> {
    return this.waste.options(actor);
  }

  @Post('estimate')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(Permission.WASTE_LOG)
  @ApiOperation({
    summary: 'Cost, deductions and over-limit warning for a waste entry, without saving it',
  })
  @ApiBody({ schema: zodOpenApiSchema(wasteEstimateRequestSchema) })
  @ApiOkResponse({ schema: zodOpenApiSchema(wasteEstimateResponseSchema) })
  estimate(
    @CurrentActor() actor: Actor,
    @Body(new ZodValidationPipe(wasteEstimateRequestSchema)) input: WasteEstimateRequest,
  ): Promise<WasteEstimateResponse> {
    return this.waste.estimate(actor, input);
  }

  @Post('entries')
  @RequirePermissions(Permission.WASTE_LOG)
  @ApiOperation({
    summary:
      'Log waste with exactly one photo; deducts stock FIFO and escalates over-limit entries',
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['photo', 'entry'],
      properties: {
        photo: { type: 'string', format: 'binary', description: 'JPEG, PNG or WebP, ≤ 8 MB' },
        entry: { type: 'string', description: 'JSON: createWasteEntryRequestSchema' },
      },
    },
  })
  @ApiOkResponse({ schema: zodOpenApiSchema(wasteEntrySchema) })
  @UseInterceptors(photoUpload)
  create(
    @CurrentActor() actor: Actor,
    @UploadedFile() photo: UploadedPhoto | undefined,
    @Body(new ZodValidationPipe(createWasteEntryFieldsSchema)) fields: CreateWasteEntryFields,
  ): Promise<WasteEntry> {
    return this.waste.create(actor, fields.entry, photo);
  }

  @Get('today')
  @RequirePermissions(Permission.WASTE_LOG)
  @ApiOperation({ summary: "Today's waste beyond buffer against the daily threshold" })
  @ApiOkResponse({ schema: zodOpenApiSchema(wasteDaySchema) })
  today(@CurrentActor() actor: Actor): Promise<WasteDay> {
    return this.waste.today(actor);
  }

  // ---- Reading and review --------------------------------------------------

  @Get('entries')
  @RequirePermissions(Permission.WASTE_LOG)
  @ApiOperation({
    summary: 'Waste entries, newest first; only your own without waste:read or waste:review',
  })
  @ApiZodQuery(wasteEntryListQuerySchema)
  @ApiOkResponse({ schema: zodOpenApiSchema(wasteEntryListResponseSchema) })
  list(
    @CurrentActor() actor: Actor,
    @Query(new ZodValidationPipe(wasteEntryListQuerySchema)) query: WasteEntryListQuery,
  ): Promise<WasteEntryListResponse> {
    return this.waste.list(actor, query);
  }

  @Get('entries/:id')
  @RequirePermissions(Permission.WASTE_LOG)
  @ApiOperation({ summary: 'One waste entry with its deductions' })
  @ApiOkResponse({ schema: zodOpenApiSchema(wasteEntrySchema) })
  detail(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<WasteEntry> {
    return this.waste.detail(actor, id);
  }

  @Get('entries/:id/photo')
  @RequirePermissions(Permission.WASTE_LOG)
  @ApiOperation({ summary: "The entry's proof photo" })
  async photo(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Res() response: Response,
  ): Promise<void> {
    const image = await this.waste.photo(actor, id);
    response
      .status(HttpStatus.OK)
      .set({ 'Content-Type': image.type, 'Cache-Control': 'private, max-age=86400' })
      .send(image.data);
  }

  @Post('entries/:id/photo')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(Permission.WASTE_LOG)
  @ApiOperation({
    summary: 'Add the photo to an entry logged without one (from a display with no camera)',
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['photo'],
      properties: {
        photo: { type: 'string', format: 'binary', description: 'JPEG, PNG or WebP, ≤ 8 MB' },
      },
    },
  })
  @ApiOkResponse({ schema: zodOpenApiSchema(wasteEntrySchema) })
  @UseInterceptors(photoUpload)
  addPhoto(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile() photo: UploadedPhoto | undefined,
  ): Promise<WasteEntry> {
    return this.waste.addPhoto(actor, id, photo);
  }

  @Post('entries/:id/review')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(Permission.WASTE_REVIEW)
  @ApiOperation({
    summary: 'Acknowledge or dispute an escalated entry; a dispute flags a recount, never reverses',
  })
  @ApiBody({ schema: zodOpenApiSchema(reviewWasteEntryRequestSchema) })
  @ApiOkResponse({ schema: zodOpenApiSchema(wasteEntrySchema) })
  review(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(reviewWasteEntryRequestSchema)) input: ReviewWasteEntryRequest,
  ): Promise<WasteEntry> {
    return this.waste.review(actor, id, input);
  }

  @Get('overview')
  @RequirePermissions(Permission.WASTE_READ)
  @ApiOperation({ summary: "Today's meter, KPIs, 14-day trend and breakdowns" })
  @ApiZodQuery(wasteOverviewQuerySchema)
  @ApiOkResponse({ schema: zodOpenApiSchema(wasteOverviewResponseSchema) })
  overview(
    @CurrentActor() actor: Actor,
    @Query(new ZodValidationPipe(wasteOverviewQuerySchema)) query: WasteOverviewQuery,
  ): Promise<WasteOverviewResponse> {
    return this.waste.overview(actor, query);
  }

  // ---- Settings ------------------------------------------------------------

  @Get('policy')
  @RequirePermissions(Permission.WASTE_SETTINGS)
  @ApiOperation({ summary: 'Daily threshold and single-entry limit' })
  @ApiOkResponse({ schema: zodOpenApiSchema(wastePolicySchema) })
  policy(@CurrentActor() actor: Actor): Promise<WastePolicy> {
    return this.settings.policy(actor);
  }

  @Patch('policy')
  @RequirePermissions(Permission.WASTE_SETTINGS)
  @ApiOperation({ summary: 'Change the daily threshold and single-entry limit' })
  @ApiBody({ schema: zodOpenApiSchema(updateWastePolicyRequestSchema) })
  @ApiOkResponse({ schema: zodOpenApiSchema(wastePolicySchema) })
  updatePolicy(
    @CurrentActor() actor: Actor,
    @Body(new ZodValidationPipe(updateWastePolicyRequestSchema)) input: UpdateWastePolicyRequest,
  ): Promise<WastePolicy> {
    return this.settings.updatePolicy(actor, input);
  }

  @Get('reasons')
  @RequirePermissions(Permission.WASTE_SETTINGS)
  @ApiOperation({ summary: 'Waste reasons, including disabled ones' })
  @ApiZodQuery(wasteReasonListQuerySchema)
  @ApiOkResponse({ schema: zodOpenApiSchema(wasteReasonListResponseSchema) })
  reasons(
    @CurrentActor() actor: Actor,
    @Query(new ZodValidationPipe(wasteReasonListQuerySchema)) query: WasteReasonListQuery,
  ): Promise<WasteReason[]> {
    return this.settings.reasons(actor, query);
  }

  @Post('reasons')
  @RequirePermissions(Permission.WASTE_SETTINGS)
  @ApiOperation({ summary: 'Add a waste reason' })
  @ApiBody({ schema: zodOpenApiSchema(createWasteReasonRequestSchema) })
  @ApiOkResponse({ schema: zodOpenApiSchema(wasteReasonSchema) })
  createReason(
    @CurrentActor() actor: Actor,
    @Body(new ZodValidationPipe(createWasteReasonRequestSchema)) input: CreateWasteReasonRequest,
  ): Promise<WasteReason> {
    return this.settings.createReason(actor, input);
  }

  @Patch('reasons/:id')
  @RequirePermissions(Permission.WASTE_SETTINGS)
  @ApiOperation({ summary: 'Rename, enable/disable, or change buffer cover of a waste reason' })
  @ApiBody({ schema: zodOpenApiSchema(updateWasteReasonRequestSchema) })
  @ApiOkResponse({ schema: zodOpenApiSchema(wasteReasonSchema) })
  updateReason(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(updateWasteReasonRequestSchema)) input: UpdateWasteReasonRequest,
  ): Promise<WasteReason> {
    return this.settings.updateReason(actor, id, input);
  }
}
