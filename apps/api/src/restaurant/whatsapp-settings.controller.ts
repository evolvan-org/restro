import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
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
  type ChooseWhatsAppNumberRequest,
  chooseWhatsAppNumberRequestSchema,
  type ConnectWhatsAppRequest,
  connectWhatsAppRequestSchema,
  type ConnectWhatsAppResponse,
  connectWhatsAppResponseSchema,
  type DisconnectWhatsAppResponse,
  disconnectWhatsAppResponseSchema,
  type ResubmitTemplateResponse,
  resubmitTemplateResponseSchema,
  type SendTestWhatsAppRequest,
  sendTestWhatsAppRequestSchema,
  type SendTestWhatsAppResponse,
  sendTestWhatsAppResponseSchema,
  type UpdateWhatsAppSettingsRequest,
  updateWhatsAppSettingsSchema,
  type WhatsAppSettings,
  whatsAppSettingsSchema,
} from '@rms/api-contract';
import { Permission } from '@rms/permissions';

import type { Actor } from '../common/auth/authenticated-request';
import { CurrentActor } from '../common/auth/current-actor.decorator';
import { JwtAuthGuard } from '../common/auth/jwt-auth.guard';
import { PermissionsGuard } from '../common/auth/permissions.guard';
import { RequirePermissions } from '../common/auth/require-permissions.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { apiError, zodOpenApiSchema } from '../common/swagger/zod-openapi';
import { WhatsAppSettingsService } from './whatsapp-settings.service';

@ApiTags('whatsapp')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PermissionsGuard)
@ApiUnauthorizedResponse(apiError('Authentication failed or the account is inactive'))
@ApiForbiddenResponse(apiError('Missing the required permission'))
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
  @ApiOperation({ summary: 'Update WhatsApp master toggle and sender preference' })
  @ApiBody({ schema: zodOpenApiSchema(updateWhatsAppSettingsSchema) })
  @ApiOkResponse({ schema: zodOpenApiSchema(whatsAppSettingsSchema) })
  @ApiBadRequestResponse(apiError('Validation error'))
  updateSettings(
    @CurrentActor() actor: Actor,
    @Body(new ZodValidationPipe(updateWhatsAppSettingsSchema)) input: UpdateWhatsAppSettingsRequest,
  ): Promise<WhatsAppSettings> {
    return this.service.updateSettings(actor, input);
  }

  // POST /restaurant/whatsapp/connect
  @Post('connect')
  @RequirePermissions(Permission.RESTAURANT_WRITE)
  @ApiOperation({ summary: 'Complete Meta Embedded Signup and register WABA' })
  @ApiBody({ schema: zodOpenApiSchema(connectWhatsAppRequestSchema) })
  @ApiOkResponse({ schema: zodOpenApiSchema(connectWhatsAppResponseSchema) })
  @ApiBadRequestResponse(apiError('Meta auth failed or no WABA found'))
  connect(
    @CurrentActor() actor: Actor,
    @Body(new ZodValidationPipe(connectWhatsAppRequestSchema)) input: ConnectWhatsAppRequest,
  ): Promise<ConnectWhatsAppResponse> {
    return this.service.connect(actor, input);
  }

  // POST /restaurant/whatsapp/connect/number
  @Post('connect/number')
  @RequirePermissions(Permission.RESTAURANT_WRITE)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Finish Embedded Signup with the number the owner picked' })
  @ApiBody({ schema: zodOpenApiSchema(chooseWhatsAppNumberRequestSchema) })
  @ApiOkResponse({ schema: zodOpenApiSchema(whatsAppSettingsSchema) })
  @ApiBadRequestResponse(apiError('Sign-in expired or the number was not shared'))
  chooseNumber(
    @CurrentActor() actor: Actor,
    @Body(new ZodValidationPipe(chooseWhatsAppNumberRequestSchema))
    input: ChooseWhatsAppNumberRequest,
  ): Promise<WhatsAppSettings> {
    return this.service.chooseNumber(actor, input);
  }

  // DELETE /restaurant/whatsapp/connect
  @Delete('connect')
  @RequirePermissions(Permission.RESTAURANT_WRITE)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Disconnect the restaurant WhatsApp number' })
  @ApiOkResponse({ schema: zodOpenApiSchema(disconnectWhatsAppResponseSchema) })
  disconnect(@CurrentActor() actor: Actor): Promise<DisconnectWhatsAppResponse> {
    return this.service.disconnect(actor);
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

  // POST /restaurant/whatsapp/template/resubmit
  @Post('template/resubmit')
  @RequirePermissions(Permission.RESTAURANT_WRITE)
  @ApiOperation({ summary: 'Resubmit a rejected WhatsApp template' })
  @ApiOkResponse({ schema: zodOpenApiSchema(resubmitTemplateResponseSchema) })
  resubmitTemplate(@CurrentActor() actor: Actor): Promise<ResubmitTemplateResponse> {
    return this.service.resubmitTemplate(actor);
  }
}
