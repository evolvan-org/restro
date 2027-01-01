import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiBody,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import {
  type CreateServicePeriodRequest,
  createServicePeriodRequestSchema,
  type LossSettings,
  lossSettingsSchema,
  type ServicePeriod,
  servicePeriodListResponseSchema,
  servicePeriodSchema,
  type UpdateLossSettingsRequest,
  updateLossSettingsRequestSchema,
  type UpdateServicePeriodRequest,
  updateServicePeriodRequestSchema,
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
import { apiError, zodOpenApiSchema } from '../common/swagger/zod-openapi';
import { LossSettingsService } from './loss-settings.service';

@ApiTags('restaurant')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PermissionsGuard, FeatureGuard)
@ApiUnauthorizedResponse(apiError('Authentication failed or the account is inactive'))
@ApiForbiddenResponse(apiError('Missing the permission required by this route'))
@RequireFeature(Feature.LOSS_DETECTIVE)
@Controller('restaurant')
export class LossSettingsController {
  constructor(private readonly service: LossSettingsService) {}

  @Get('settings/loss')
  @Header('Cache-Control', 'no-store')
  @RequirePermissions(Permission.LOSS_READ)
  @ApiOperation({ summary: 'Loss Detective thresholds, blind-count default and flag limits' })
  @ApiOkResponse({ schema: zodOpenApiSchema(lossSettingsSchema) })
  settings(@CurrentActor() actor: Actor): Promise<LossSettings> {
    return this.service.settings(actor);
  }

  @Put('settings/loss')
  @RequirePermissions(Permission.LOSS_MANAGE)
  @ApiOperation({ summary: 'Change Loss Detective settings' })
  @ApiBody({ schema: zodOpenApiSchema(updateLossSettingsRequestSchema) })
  @ApiOkResponse({ schema: zodOpenApiSchema(lossSettingsSchema) })
  @ApiBadRequestResponse(apiError('Out of range, or critical not above the tolerance'))
  updateSettings(
    @CurrentActor() actor: Actor,
    @Body(new ZodValidationPipe(updateLossSettingsRequestSchema)) input: UpdateLossSettingsRequest,
  ): Promise<LossSettings> {
    return this.service.updateSettings(actor, input);
  }

  @Get('service-periods')
  @Header('Cache-Control', 'no-store')
  @RequirePermissions(Permission.SETTINGS_READ)
  @ApiOperation({ summary: 'Service periods (Lunch, Evening) in restaurant time' })
  @ApiOkResponse({ schema: zodOpenApiSchema(servicePeriodListResponseSchema) })
  periods(@CurrentActor() actor: Actor): Promise<ServicePeriod[]> {
    return this.service.periods(actor);
  }

  @Post('service-periods')
  @RequirePermissions(Permission.RESTAURANT_WRITE)
  @ApiOperation({ summary: 'Add a service period' })
  @ApiBody({ schema: zodOpenApiSchema(createServicePeriodRequestSchema) })
  @ApiOkResponse({ schema: zodOpenApiSchema(servicePeriodSchema) })
  @ApiConflictResponse(apiError('A service period with this name already exists'))
  createPeriod(
    @CurrentActor() actor: Actor,
    @Body(new ZodValidationPipe(createServicePeriodRequestSchema))
    input: CreateServicePeriodRequest,
  ): Promise<ServicePeriod> {
    return this.service.createPeriod(actor, input);
  }

  @Patch('service-periods/:id')
  @RequirePermissions(Permission.RESTAURANT_WRITE)
  @ApiOperation({ summary: 'Rename or retime a service period' })
  @ApiBody({ schema: zodOpenApiSchema(updateServicePeriodRequestSchema) })
  @ApiOkResponse({ schema: zodOpenApiSchema(servicePeriodSchema) })
  @ApiNotFoundResponse(apiError('Service period not found'))
  updatePeriod(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(updateServicePeriodRequestSchema))
    input: UpdateServicePeriodRequest,
  ): Promise<ServicePeriod> {
    return this.service.updatePeriod(actor, id, input);
  }

  @Delete('service-periods/:id')
  @HttpCode(204)
  @RequirePermissions(Permission.RESTAURANT_WRITE)
  @ApiOperation({ summary: 'Remove a service period' })
  @ApiNoContentResponse()
  @ApiNotFoundResponse(apiError('Service period not found'))
  deletePeriod(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    return this.service.deletePeriod(actor, id);
  }
}
