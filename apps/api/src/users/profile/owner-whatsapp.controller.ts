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
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import {
  type OwnerWhatsApp,
  ownerWhatsAppSchema,
  type SendOwnerWhatsAppCodeRequest,
  sendOwnerWhatsAppCodeRequestSchema,
  type UpdateOwnerWhatsAppRequest,
  updateOwnerWhatsAppRequestSchema,
  type VerifyOwnerWhatsAppCodeRequest,
  verifyOwnerWhatsAppCodeRequestSchema,
} from '@rms/api-contract';
import { Feature } from '@rms/entitlements';

import { AllowDuringSetup } from '../../common/auth/allow-during-setup.decorator';
import { CurrentUserId } from '../../common/auth/current-user-id.decorator';
import { FeatureGuard } from '../../common/auth/feature.guard';
import { JwtAuthGuard } from '../../common/auth/jwt-auth.guard';
import { RequireFeature } from '../../common/auth/require-feature.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { apiError, zodOpenApiSchema } from '../../common/swagger/zod-openapi';
import { OwnerWhatsAppService } from './owner-whatsapp.service';

const okResponse = {
  description: "The user's WhatsApp number state",
  schema: zodOpenApiSchema(ownerWhatsAppSchema),
};

@ApiTags('profile')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, FeatureGuard)
@AllowDuringSetup()
@ApiUnauthorizedResponse(apiError('Authentication failed or the account is inactive'))
@RequireFeature(Feature.WHATSAPP)
@Controller('users/profile/whatsapp')
export class OwnerWhatsAppController {
  constructor(private readonly service: OwnerWhatsAppService) {}

  @Get()
  @ApiOperation({ summary: "View the user's WhatsApp number and any pending code" })
  @ApiOkResponse(okResponse)
  get(@CurrentUserId() userId: string): Promise<OwnerWhatsApp> {
    return this.service.get(userId);
  }

  @Post('code')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Send a one-time code to a number over WhatsApp' })
  @ApiBody({ schema: zodOpenApiSchema(sendOwnerWhatsAppCodeRequestSchema) })
  @ApiOkResponse(okResponse)
  @ApiBadRequestResponse(apiError('The number is invalid or WhatsApp refused it'))
  @ApiTooManyRequestsResponse(apiError('A code was sent moments ago, or too many codes this hour'))
  sendCode(
    @CurrentUserId() userId: string,
    @Body(new ZodValidationPipe(sendOwnerWhatsAppCodeRequestSchema))
    input: SendOwnerWhatsAppCodeRequest,
  ): Promise<OwnerWhatsApp> {
    return this.service.sendCode(userId, input);
  }

  @Post('verify')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Confirm the number with the code that was sent' })
  @ApiBody({ schema: zodOpenApiSchema(verifyOwnerWhatsAppCodeRequestSchema) })
  @ApiOkResponse(okResponse)
  @ApiBadRequestResponse(apiError('The code is wrong, expired or out of attempts'))
  verify(
    @CurrentUserId() userId: string,
    @Body(new ZodValidationPipe(verifyOwnerWhatsAppCodeRequestSchema))
    input: VerifyOwnerWhatsAppCodeRequest,
  ): Promise<OwnerWhatsApp> {
    return this.service.verifyCode(userId, input);
  }

  @Patch()
  @ApiOperation({ summary: 'Turn WhatsApp account updates on or off' })
  @ApiBody({ schema: zodOpenApiSchema(updateOwnerWhatsAppRequestSchema) })
  @ApiOkResponse(okResponse)
  @ApiBadRequestResponse(apiError('The number is not verified'))
  update(
    @CurrentUserId() userId: string,
    @Body(new ZodValidationPipe(updateOwnerWhatsAppRequestSchema))
    input: UpdateOwnerWhatsAppRequest,
  ): Promise<OwnerWhatsApp> {
    return this.service.update(userId, input);
  }

  @Delete()
  @ApiOperation({ summary: 'Remove the WhatsApp number' })
  @ApiOkResponse(okResponse)
  remove(@CurrentUserId() userId: string): Promise<OwnerWhatsApp> {
    return this.service.remove(userId);
  }
}
