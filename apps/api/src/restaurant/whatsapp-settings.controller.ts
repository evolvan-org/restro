import { Body, Controller, Get, Patch, Post, UseGuards } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiBody,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import {
  type SendTestWhatsAppRequest,
  sendTestWhatsAppRequestSchema,
  type SendTestWhatsAppResponse,
  sendTestWhatsAppResponseSchema,
  type UpdateWhatsAppSettingsRequest,
  updateWhatsAppSettingsSchema,
  type WhatsAppSettings,
  whatsAppSettingsSchema,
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
import { WhatsAppSettingsService } from './whatsapp-settings.service';

@ApiTags('whatsapp')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PermissionsGuard, FeatureGuard)
@ApiUnauthorizedResponse(apiError('Authentication failed or the account is inactive'))
@ApiForbiddenResponse(apiError('Missing the required permission'))
@RequireFeature(Feature.WHATSAPP)
@Controller('restaurant/whatsapp')
export class WhatsAppSettingsController {
  constructor(private readonly service: WhatsAppSettingsService) {}

  // GET /restaurant/whatsapp
  @Get()
  @RequirePermissions(Permission.SETTINGS_READ)
  @ApiOperation({ summary: 'Get WhatsApp settings for this restaurant' })
  @ApiOkResponse({ schema: zodOpenApiSchema(whatsAppSettingsSchema) })
  getSettings(@CurrentActor() actor: Actor): Promise<WhatsAppSettings> {
    return this.service.getSettings(actor);
  }

  // PATCH /restaurant/whatsapp
  @Patch()
  @RequirePermissions(Permission.RESTAURANT_WRITE)
  @ApiOperation({ summary: 'Turn guest WhatsApp receipts on or off' })
  @ApiBody({ schema: zodOpenApiSchema(updateWhatsAppSettingsSchema) })
  @ApiOkResponse({ schema: zodOpenApiSchema(whatsAppSettingsSchema) })
  @ApiBadRequestResponse(apiError('Validation error'))
  updateSettings(
    @CurrentActor() actor: Actor,
    @Body(new ZodValidationPipe(updateWhatsAppSettingsSchema)) input: UpdateWhatsAppSettingsRequest,
  ): Promise<WhatsAppSettings> {
    return this.service.updateSettings(actor, input);
  }

  // POST /restaurant/whatsapp/test
  @Post('test')
  @RequirePermissions(Permission.RESTAURANT_WRITE)
  @ApiOperation({ summary: 'Send a test bill-paid WhatsApp message' })
  @ApiBody({ schema: zodOpenApiSchema(sendTestWhatsAppRequestSchema) })
  @ApiOkResponse({ schema: zodOpenApiSchema(sendTestWhatsAppResponseSchema) })
  @ApiBadRequestResponse(apiError('Invalid phone number'))
  sendTestMessage(
    @CurrentActor() actor: Actor,
    @Body(new ZodValidationPipe(sendTestWhatsAppRequestSchema)) input: SendTestWhatsAppRequest,
  ): Promise<SendTestWhatsAppResponse> {
    return this.service.sendTestMessage(actor, input);
  }
}
