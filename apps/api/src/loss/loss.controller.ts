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
  type AddLossCaseNoteRequest,
  addLossCaseNoteRequestSchema,
  type AnalyseLossAnalysisResponse,
  analyseLossAnalysisResponseSchema,
  type AssignLossCaseRequest,
  assignLossCaseRequestSchema,
  type ExportLossCaseRequest,
  exportLossCaseRequestSchema,
  type LossAnalysisDetail,
  lossAnalysisDetailSchema,
  type LossAnalysisListQuery,
  lossAnalysisListQuerySchema,
  type LossAnalysisListResponse,
  lossAnalysisListResponseSchema,
  type LossCaseActionRequest,
  lossCaseActionRequestSchema,
  type LossCaseDetail,
  lossCaseDetailSchema,
  type LossCaseListQuery,
  lossCaseListQuerySchema,
  type LossCaseListResponse,
  lossCaseListResponseSchema,
  type LossEvidence,
  lossEvidenceSchema,
  type LossEvidenceType,
  lossEvidenceTypeSchema,
  type LossFlag,
  type LossFlagListQuery,
  lossFlagListQuerySchema,
  type LossFlagListResponse,
  lossFlagListResponseSchema,
  lossFlagSchema,
  type LossIngredientDetail,
  lossIngredientDetailSchema,
  type UpdateLossCaseStatusRequest,
  updateLossCaseStatusRequestSchema,
  type UpdateLossFlagStatusRequest,
  updateLossFlagStatusRequestSchema,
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
import { LossAnalysisService } from './loss-analysis.service';
import { LossCasesService } from './loss-cases.service';
import { LossDrawerService } from './loss-drawer.service';
import { LossFlagService } from './loss-flag.service';
import { LossReadService } from './loss-read.service';

/** Loss Detective (REST-94): `loss:read` reads everything, `loss:manage` changes cases. */
@ApiTags('loss')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PermissionsGuard, FeatureGuard)
@RequirePermissions(Permission.LOSS_READ)
@ApiUnauthorizedResponse(apiError('Authentication failed or the account is inactive'))
@ApiForbiddenResponse(apiError('Missing loss:read (or loss:manage for changes)'))
@RequireFeature(Feature.LOSS_DETECTIVE)
@Controller('loss')
export class LossController {
  constructor(
    private readonly read: LossReadService,
    private readonly cases: LossCasesService,
    private readonly drawer: LossDrawerService,
    private readonly flags: LossFlagService,
    private readonly analysisService: LossAnalysisService,
  ) {}

  @Get('analyses')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Analyses of submitted counts, newest first (window picker)' })
  @ApiZodQuery(lossAnalysisListQuerySchema)
  @ApiOkResponse({ schema: zodOpenApiSchema(lossAnalysisListResponseSchema) })
  analyses(
    @CurrentActor() actor: Actor,
    @Query(new ZodValidationPipe(lossAnalysisListQuerySchema)) query: LossAnalysisListQuery,
  ): Promise<LossAnalysisListResponse> {
    return this.read.analyses(actor, query);
  }

  @Get('analyses/:id')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'KPIs, variance table, 6-window trend and the top case' })
  @ApiOkResponse({ schema: zodOpenApiSchema(lossAnalysisDetailSchema) })
  @ApiNotFoundResponse(apiError('Analysis not found'))
  analysis(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<LossAnalysisDetail> {
    return this.read.analysis(actor, id);
  }

  @Post('analyses/:id/analyze')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RequirePermissions(Permission.LOSS_MANAGE)
  @ApiOperation({
    summary:
      'Analyze a submitted count: open cases and write AI summaries for critical ingredients',
  })
  @ApiOkResponse({ schema: zodOpenApiSchema(analyseLossAnalysisResponseSchema) })
  @ApiConflictResponse(apiError('Already analysed, and the count has not changed since'))
  async analyse(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<AnalyseLossAnalysisResponse> {
    const { queued, analysisId } = await this.analysisService.analyse(
      actor.restaurantId,
      actor.userId,
      id,
    );
    return { queued, analysis: await this.read.analysis(actor, analysisId) };
  }

  @Post('analyses/:id/retry-summary')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RequirePermissions(Permission.LOSS_MANAGE)
  @ApiOperation({ summary: 'Re-queue the combined AI summary for a failed analysis summary' })
  @ApiOkResponse({ schema: zodOpenApiSchema(lossAnalysisDetailSchema) })
  @ApiNotFoundResponse(apiError('Analysis not found'))
  @ApiConflictResponse(
    apiError('The combined AI summary is already ready, being written, or cases are not ready'),
  )
  retrySummary(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<LossAnalysisDetail> {
    return this.cases.retrySummary(actor, id);
  }

  @Get('analyses/:id/ingredients/:stockItemId')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'One ingredient: waterfall, day × shift heatmap, dishes, receipts' })
  @ApiOkResponse({ schema: zodOpenApiSchema(lossIngredientDetailSchema) })
  @ApiNotFoundResponse(apiError('The ingredient was not counted in this analysis'))
  ingredient(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('stockItemId', ParseUUIDPipe) stockItemId: string,
  ): Promise<LossIngredientDetail> {
    return this.read.ingredient(actor, id, stockItemId);
  }

  @Get('cases')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Cases, newest first' })
  @ApiZodQuery(lossCaseListQuerySchema)
  @ApiOkResponse({ schema: zodOpenApiSchema(lossCaseListResponseSchema) })
  caseList(
    @CurrentActor() actor: Actor,
    @Query(new ZodValidationPipe(lossCaseListQuerySchema)) query: LossCaseListQuery,
  ): Promise<LossCaseListResponse> {
    return this.read.caseList(actor, query);
  }

  @Get('cases/:id')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'The case file (records a view, at most once per person per hour)',
    description: 'Findings, evidence and narrative are null / empty until the narrative is READY.',
  })
  @ApiOkResponse({ schema: zodOpenApiSchema(lossCaseDetailSchema) })
  @ApiNotFoundResponse(apiError('Case not found'))
  caseFile(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<LossCaseDetail> {
    return this.read.caseFile(actor, id);
  }

  @Patch('cases/:id/status')
  @Header('Cache-Control', 'no-store')
  @RequirePermissions(Permission.LOSS_MANAGE)
  @ApiOperation({ summary: 'Move a case on (a note is required to resolve or dismiss)' })
  @ApiBody({ schema: zodOpenApiSchema(updateLossCaseStatusRequestSchema) })
  @ApiOkResponse({ schema: zodOpenApiSchema(lossCaseDetailSchema) })
  @ApiBadRequestResponse(apiError('Note missing'))
  @ApiConflictResponse(apiError('The case already has this status'))
  setStatus(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(updateLossCaseStatusRequestSchema))
    input: UpdateLossCaseStatusRequest,
  ): Promise<LossCaseDetail> {
    return this.cases.setStatus(actor, id, input);
  }

  @Patch('cases/:id/assignee')
  @Header('Cache-Control', 'no-store')
  @RequirePermissions(Permission.LOSS_MANAGE)
  @ApiOperation({ summary: 'Assign the case to a Loss Detective user, or clear it' })
  @ApiBody({ schema: zodOpenApiSchema(assignLossCaseRequestSchema) })
  @ApiOkResponse({ schema: zodOpenApiSchema(lossCaseDetailSchema) })
  @ApiBadRequestResponse(apiError('The person cannot see Loss Detective'))
  assign(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(assignLossCaseRequestSchema)) input: AssignLossCaseRequest,
  ): Promise<LossCaseDetail> {
    return this.cases.assign(actor, id, input);
  }

  @Post('cases/:id/notes')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RequirePermissions(Permission.LOSS_MANAGE)
  @ApiOperation({ summary: 'Add a note to the case trail' })
  @ApiBody({ schema: zodOpenApiSchema(addLossCaseNoteRequestSchema) })
  @ApiOkResponse({ schema: zodOpenApiSchema(lossCaseDetailSchema) })
  addNote(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(addLossCaseNoteRequestSchema)) input: AddLossCaseNoteRequest,
  ): Promise<LossCaseDetail> {
    return this.cases.addNote(actor, id, input.note);
  }

  @Post('cases/:id/actions')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RequirePermissions(Permission.LOSS_MANAGE)
  @ApiOperation({
    summary: 'Request a recount, set a daily spot count, or tick the CCTV / talk checklist',
    description:
      'recount adds the ingredient to the open count (or starts a spot count) and notifies stock-count:write holders.',
  })
  @ApiBody({ schema: zodOpenApiSchema(lossCaseActionRequestSchema) })
  @ApiOkResponse({ schema: zodOpenApiSchema(lossCaseDetailSchema) })
  @ApiConflictResponse(apiError('The ingredient can no longer be counted'))
  act(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(lossCaseActionRequestSchema)) input: LossCaseActionRequest,
  ): Promise<LossCaseDetail> {
    return this.cases.act(actor, id, input);
  }

  @Post('cases/:id/retry-narrative')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RequirePermissions(Permission.LOSS_MANAGE)
  @ApiOperation({ summary: 'Re-queue AI narrative generation for a failed case' })
  @ApiOkResponse({ schema: zodOpenApiSchema(lossCaseDetailSchema) })
  @ApiConflictResponse(apiError('The AI summary is already ready or being written'))
  retryNarrative(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<LossCaseDetail> {
    return this.cases.retryNarrative(actor, id);
  }

  @Post('cases/:id/export')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Record a PDF export in the audit trail (the PDF is built client-side)',
  })
  @ApiBody({ schema: zodOpenApiSchema(exportLossCaseRequestSchema) })
  @ApiOkResponse({ schema: zodOpenApiSchema(lossCaseDetailSchema) })
  recordExport(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(exportLossCaseRequestSchema)) input: ExportLossCaseRequest,
  ): Promise<LossCaseDetail> {
    return this.cases.recordExport(actor, id, input);
  }

  @Get('evidence/:type/:id')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Evidence drawer: the lifecycle of a KOT, bill, count, receipt, waste or void',
  })
  @ApiOkResponse({ schema: zodOpenApiSchema(lossEvidenceSchema) })
  @ApiNotFoundResponse(apiError('Record not found'))
  evidence(
    @CurrentActor() actor: Actor,
    @Param('type', new ZodValidationPipe(lossEvidenceTypeSchema)) type: LossEvidenceType,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<LossEvidence> {
    return this.drawer.evidence(actor, type, id);
  }

  @Get('flags')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Live Loss Detective flags, newest first' })
  @ApiZodQuery(lossFlagListQuerySchema)
  @ApiOkResponse({ schema: zodOpenApiSchema(lossFlagListResponseSchema) })
  flagsList(
    @CurrentActor() actor: Actor,
    @Query(new ZodValidationPipe(lossFlagListQuerySchema)) query: LossFlagListQuery,
  ): Promise<LossFlagListResponse> {
    return this.flags.list(actor, query);
  }

  @Patch('flags/:id')
  @Header('Cache-Control', 'no-store')
  @RequirePermissions(Permission.LOSS_MANAGE)
  @ApiOperation({ summary: 'Mark a live flag as SEEN or DISMISSED' })
  @ApiBody({ schema: zodOpenApiSchema(updateLossFlagStatusRequestSchema) })
  @ApiOkResponse({ schema: zodOpenApiSchema(lossFlagSchema) })
  @ApiNotFoundResponse(apiError('Flag not found'))
  updateFlagStatus(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(updateLossFlagStatusRequestSchema))
    input: UpdateLossFlagStatusRequest,
  ): Promise<LossFlag> {
    return this.flags.updateStatus(actor, id, input);
  }
}
