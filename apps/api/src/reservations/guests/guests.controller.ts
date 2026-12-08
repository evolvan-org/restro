import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiBody,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiResponse,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import {
  type GuestLookupQuery,
  guestLookupQuerySchema,
  type GuestLookupResponse,
  guestLookupResponseSchema,
  type SendPhoneOtpRequest,
  sendPhoneOtpRequestSchema,
  type SendPhoneOtpResponse,
  sendPhoneOtpResponseSchema,
  type VerifyPhoneOtpRequest,
  verifyPhoneOtpRequestSchema,
  type VerifyPhoneOtpResponse,
  verifyPhoneOtpResponseSchema,
} from '@rms/api-contract';
import { Permission } from '@rms/permissions';
import type { Request, Response } from 'express';

import type { Actor } from '../../common/auth/authenticated-request';
import { CurrentActor } from '../../common/auth/current-actor.decorator';
import { JwtAuthGuard } from '../../common/auth/jwt-auth.guard';
import { PermissionsGuard } from '../../common/auth/permissions.guard';
import { RequirePermissions } from '../../common/auth/require-permissions.decorator';
import { clientIp } from '../../common/http/client-ip';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { apiError, ApiZodQuery, zodOpenApiSchema } from '../../common/swagger/zod-openapi';
import { GuestsService } from './guests.service';

@ApiTags('guests')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PermissionsGuard)
@ApiUnauthorizedResponse(apiError('Authentication failed or the account is inactive'))
@ApiForbiddenResponse(apiError('Missing the required reservation permission'))
@Controller('reservations/guests')
export class GuestsController {
  constructor(private readonly service: GuestsService) {}

  @Get('lookup')
  @Header('Cache-Control', 'no-store')
  @RequirePermissions(Permission.RESERVATION_WRITE)
  @ApiOperation({
    summary: 'Look up a guest by phone number',
    description:
      "Finds an existing guest in the caller's restaurant for walk-in intake. Requires `reservation:write`.",
  })
  @ApiZodQuery(guestLookupQuerySchema)
  @ApiOkResponse({
    description: 'The matching guest, or null when no guest exists for this phone number',
    schema: zodOpenApiSchema(guestLookupResponseSchema),
  })
  @ApiBadRequestResponse(apiError('Invalid lookup query parameters'))
  async lookup(
    @CurrentActor() actor: Actor,
    @Query(new ZodValidationPipe(guestLookupQuerySchema)) query: GuestLookupQuery,
    @Res() response: Response<GuestLookupResponse>,
  ): Promise<void> {
    const guest = await this.service.lookup(actor, query);
    // Nest sends an empty body for a null return; the shared nullable schema requires JSON null.
    response.json(guest);
  }

  @Post('phone-otp/send')
  @HttpCode(200)
  @RequirePermissions(Permission.RESERVATION_WRITE)
  @ApiOperation({
    summary: "Send a WhatsApp verification code to a guest's phone",
    description:
      'Needed before a walk-in or reservation for a new or unverified guest, or when an edit ' +
      'changes the guest phone. Requires `reservation:write`.',
  })
  @ApiBody({ schema: zodOpenApiSchema(sendPhoneOtpRequestSchema) })
  @ApiOkResponse({ schema: zodOpenApiSchema(sendPhoneOtpResponseSchema) })
  @ApiResponse({ status: 429, ...apiError('Resend cooldown or hourly limit reached') })
  @ApiServiceUnavailableResponse(
    apiError('WhatsApp delivery is unavailable (code OTP_DELIVERY_UNAVAILABLE)'),
  )
  sendPhoneOtp(
    @CurrentActor() actor: Actor,
    @Body(new ZodValidationPipe(sendPhoneOtpRequestSchema)) input: SendPhoneOtpRequest,
    @Req() request: Request,
  ): Promise<SendPhoneOtpResponse> {
    return this.service.sendPhoneOtp(actor, input, clientIp(request));
  }

  @Post('phone-otp/verify')
  @HttpCode(200)
  @RequirePermissions(Permission.RESERVATION_WRITE)
  @ApiOperation({ summary: "Check the guest's code; returns the proof to send with the booking" })
  @ApiBody({ schema: zodOpenApiSchema(verifyPhoneOtpRequestSchema) })
  @ApiOkResponse({ schema: zodOpenApiSchema(verifyPhoneOtpResponseSchema) })
  @ApiBadRequestResponse(apiError('Wrong, expired or used code (code PHONE_OTP_INVALID)'))
  verifyPhoneOtp(
    @CurrentActor() actor: Actor,
    @Body(new ZodValidationPipe(verifyPhoneOtpRequestSchema)) input: VerifyPhoneOtpRequest,
    @Req() request: Request,
  ): Promise<VerifyPhoneOtpResponse> {
    return this.service.verifyPhoneOtp(actor, input, clientIp(request));
  }
}
