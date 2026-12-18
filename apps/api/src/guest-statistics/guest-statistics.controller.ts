import { Controller, Get, Header, Param, ParseUUIDPipe, Query, UseGuards } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import {
  type GuestDetail,
  guestDetailSchema,
  guestRangeParamsSchema,
  type GuestRangeQuery,
  guestRangeQuerySchema,
  guestStatisticsParamsSchema,
  type GuestStatisticsQuery,
  guestStatisticsQuerySchema,
  type GuestStatisticsResponse,
  guestStatisticsResponseSchema,
  type GuestSummary,
  guestSummarySchema,
} from '@rms/api-contract';
import { Permission } from '@rms/permissions';

import type { Actor } from '../common/auth/authenticated-request';
import { CurrentActor } from '../common/auth/current-actor.decorator';
import { JwtAuthGuard } from '../common/auth/jwt-auth.guard';
import { PermissionsGuard } from '../common/auth/permissions.guard';
import { RequirePermissions } from '../common/auth/require-permissions.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { apiError, ApiZodQuery, zodOpenApiSchema } from '../common/swagger/zod-openapi';
import { GuestStatisticsService } from './guest-statistics.service';

const rangeDescription =
  'Range is a preset, or from and to (restaurant-local dates), or omitted for all time.';

@ApiTags('guests')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PermissionsGuard)
@RequirePermissions(Permission.GUEST_READ)
@ApiUnauthorizedResponse(apiError('Authentication failed or the account is inactive'))
@ApiForbiddenResponse(apiError('Missing guest:read permission'))
@ApiBadRequestResponse(apiError('Invalid query'))
@Controller('guests')
export class GuestStatisticsController {
  constructor(private readonly guests: GuestStatisticsService) {}

  @Get('summary')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Get guest counts, new vs returning and sales not linked to a guest',
    description: rangeDescription,
  })
  @ApiZodQuery(guestRangeParamsSchema)
  @ApiOkResponse({ schema: zodOpenApiSchema(guestSummarySchema) })
  summary(
    @CurrentActor() actor: Actor,
    @Query(new ZodValidationPipe(guestRangeQuerySchema)) query: GuestRangeQuery,
  ): Promise<GuestSummary> {
    return this.guests.summary(actor, query);
  }

  @Get('statistics')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'List guests ranked by top spenders, most frequent, lapsed regulars or no-shows',
    description: rangeDescription,
  })
  @ApiZodQuery(guestStatisticsParamsSchema)
  @ApiOkResponse({ schema: zodOpenApiSchema(guestStatisticsResponseSchema) })
  statistics(
    @CurrentActor() actor: Actor,
    @Query(new ZodValidationPipe(guestStatisticsQuerySchema)) query: GuestStatisticsQuery,
  ): Promise<GuestStatisticsResponse> {
    return this.guests.list(actor, query);
  }

  @Get(':id/statistics')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: "Get one guest's lifetime statistics" })
  @ApiOkResponse({ schema: zodOpenApiSchema(guestDetailSchema) })
  @ApiNotFoundResponse(apiError('Guest not found in this restaurant'))
  detail(
    @CurrentActor() actor: Actor,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<GuestDetail> {
    return this.guests.detail(actor, id);
  }
}
