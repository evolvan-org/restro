import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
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
  ApiParam,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import {
  type CloseDayRequest,
  closeDayRequestSchema,
  dateOnlySchema,
  type DayClosingList,
  dayClosingListSchema,
  type DayClosingPreview,
  type DayClosingPreviewQuery,
  dayClosingPreviewQuerySchema,
  dayClosingPreviewSchema,
  type DayClosingRecord,
  dayClosingRecordSchema,
  type ReopenDayRequest,
  reopenDayRequestSchema,
} from '@rms/api-contract';
import { Permission } from '@rms/permissions';

import type { Actor } from '../common/auth/authenticated-request';
import { CurrentActor } from '../common/auth/current-actor.decorator';
import { JwtAuthGuard } from '../common/auth/jwt-auth.guard';
import { PermissionsGuard } from '../common/auth/permissions.guard';
import { RequirePermissions } from '../common/auth/require-permissions.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { apiError, ApiZodQuery, zodOpenApiSchema } from '../common/swagger/zod-openapi';
import { DayClosingService } from './day-closing.service';

@ApiTags('day-closing')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PermissionsGuard)
@RequirePermissions(Permission.DAY_CLOSING_MANAGE)
@ApiUnauthorizedResponse(apiError('Authentication failed or the account is inactive'))
@ApiForbiddenResponse(apiError('Missing the day-closing:manage permission'))
@Controller('day-closing')
export class DayClosingController {
  constructor(private readonly dayClosing: DayClosingService) {}

  @Get('preview')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Preview closing a business day',
    description:
      'Returns the reconciliation for a business day (default: the current one): open orders and unpaid bills that block closing, expected Cash, Card and UPI (split tenders counted per leg), tips, discounts, taxable value, GST and the Needs attention counts. A closed day returns its stored snapshot. `canOverride` is true only for the Owner. Requires `day-closing:manage`.',
  })
  @ApiZodQuery(dayClosingPreviewQuerySchema)
  @ApiOkResponse({ schema: zodOpenApiSchema(dayClosingPreviewSchema) })
  @ApiBadRequestResponse(apiError('The date is invalid or later than the current business day'))
  preview(
    @CurrentActor() actor: Actor,
    @Query(new ZodValidationPipe(dayClosingPreviewQuerySchema)) query: DayClosingPreviewQuery,
  ): Promise<DayClosingPreview> {
    return this.dayClosing.preview(actor, query);
  }

  @Post('close')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Close a business day',
    description:
      'Recomputes the reconciliation under the payments lock, stores it with the counted cash and variance, and locks the day: bills dated on it can no longer be changed (409 `BUSINESS_DAY_CLOSED`). Open orders or unpaid bills return 409 unless the Owner sends an `override` reason, in which case they carry to the next business day. A cash variance above the restaurant alert needs `notes`. Notifies everyone with `day-closing:manage` and, when switched on, sends the WhatsApp summary. Requires `day-closing:manage`.',
  })
  @ApiBody({ schema: zodOpenApiSchema(closeDayRequestSchema) })
  @ApiOkResponse({ schema: zodOpenApiSchema(dayClosingRecordSchema) })
  @ApiBadRequestResponse(apiError('Invalid input, or a variance above the alert has no note'))
  @ApiConflictResponse(apiError('The day is already closed, or open orders or bills remain'))
  close(
    @CurrentActor() actor: Actor,
    @Body(new ZodValidationPipe(closeDayRequestSchema)) input: CloseDayRequest,
  ): Promise<DayClosingRecord> {
    return this.dayClosing.close(actor, input);
  }

  @Post(':date/reopen')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Reopen the most recent closed business day',
    description:
      'Owner only. Unlocks the day so it can be corrected and closed again; the reason is recorded in the audit log. Only the most recent closed day can be reopened. Requires `day-closing:manage`.',
  })
  @ApiParam({ name: 'date', description: 'Business date, YYYY-MM-DD' })
  @ApiBody({ schema: zodOpenApiSchema(reopenDayRequestSchema) })
  @ApiOkResponse({ schema: zodOpenApiSchema(dayClosingRecordSchema) })
  @ApiBadRequestResponse(apiError('Invalid date or missing reason'))
  @ApiConflictResponse(apiError('The day is not closed or is not the most recent closed day'))
  reopen(
    @CurrentActor() actor: Actor,
    @Param('date', new ZodValidationPipe(dateOnlySchema)) date: string,
    @Body(new ZodValidationPipe(reopenDayRequestSchema)) input: ReopenDayRequest,
  ): Promise<DayClosingRecord> {
    return this.dayClosing.reopen(actor, date, input);
  }

  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'List recent closings',
    description: 'The latest 31 business days that have a closing, newest first.',
  })
  @ApiOkResponse({ schema: zodOpenApiSchema(dayClosingListSchema) })
  list(@CurrentActor() actor: Actor): Promise<DayClosingList> {
    return this.dayClosing.list(actor);
  }

  @Get(':date')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Get the stored closing for a business day',
    description: 'The signed-off snapshot, not a recomputation. 404 when the day has no closing.',
  })
  @ApiParam({ name: 'date', description: 'Business date, YYYY-MM-DD' })
  @ApiOkResponse({ schema: zodOpenApiSchema(dayClosingRecordSchema) })
  @ApiBadRequestResponse(apiError('Invalid date'))
  @ApiNotFoundResponse(apiError('No closing for this business day'))
  get(
    @CurrentActor() actor: Actor,
    @Param('date', new ZodValidationPipe(dateOnlySchema)) date: string,
  ): Promise<DayClosingRecord> {
    return this.dayClosing.get(actor, date);
  }
}
