import {
  Body,
  Controller,
  Headers,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiBody,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiResponse,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import {
  type AcceptInviteRequest,
  acceptInviteRequestSchema,
  acceptInviteResponseSchema,
  type ForgotPasswordRequest,
  forgotPasswordRequestSchema,
  forgotPasswordResponseSchema,
  type LoginRequest,
  loginRequestSchema,
  type LoginResponse,
  loginResponseSchema,
  onboardingIncompleteErrorSchema,
  type RegisterRequest,
  registerRequestSchema,
  type RegisterResponse,
  registerResponseSchema,
  resendVerificationResponseSchema,
  type ResetPasswordRequest,
  resetPasswordRequestSchema,
  resetPasswordResponseSchema,
  type SendPhoneOtpRequest,
  sendPhoneOtpRequestSchema,
  type SendPhoneOtpResponse,
  sendPhoneOtpResponseSchema,
  type VerifyEmailRequest,
  verifyEmailRequestSchema,
  verifyEmailResponseSchema,
  type VerifyPhoneOtpRequest,
  verifyPhoneOtpRequestSchema,
  type VerifyPhoneOtpResponse,
  verifyPhoneOtpResponseSchema,
} from '@rms/api-contract';
import type { Request } from 'express';

import { AllowDuringLapse } from '../common/auth/allow-during-lapse.decorator';
import { AllowDuringSetup } from '../common/auth/allow-during-setup.decorator';
import { CurrentUserId } from '../common/auth/current-user-id.decorator';
import { JwtAuthGuard } from '../common/auth/jwt-auth.guard';
import { clientIp } from '../common/http/client-ip';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { apiError, zodOpenApiSchema } from '../common/swagger/zod-openapi';
import { AuthService } from './auth.service';

/** Carries the sign-up access key from the register page (REST-129). */
export const REGISTRATION_KEY_HEADER = 'x-registration-key';

@ApiTags('authentication')
@AllowDuringLapse()
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('register')
  @ApiOperation({ summary: 'Register a restaurant owner and send email verification' })
  @ApiBody({ schema: zodOpenApiSchema(registerRequestSchema) })
  @ApiCreatedResponse({ schema: zodOpenApiSchema(registerResponseSchema) })
  @ApiBadRequestResponse(
    apiError(
      'Missing or malformed details, or the phone is not verified (PHONE_VERIFICATION_REQUIRED)',
    ),
  )
  @ApiConflictResponse(apiError('Email is already registered'))
  @ApiServiceUnavailableResponse(
    apiError('Account created but verification delivery is unavailable'),
  )
  register(
    @Body(new ZodValidationPipe(registerRequestSchema)) body: RegisterRequest,
    @Headers(REGISTRATION_KEY_HEADER) registrationKey: string | undefined,
    @Req() request: Request,
  ): Promise<RegisterResponse> {
    return this.authService.register(body, {
      ip: clientIp(request),
      providedKey: registrationKey,
    });
  }

  @Post('phone-otp/send')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Send a sign-up code to the owner's phone on WhatsApp (same access gate as register)",
  })
  @ApiBody({ schema: zodOpenApiSchema(sendPhoneOtpRequestSchema) })
  @ApiOkResponse({ schema: zodOpenApiSchema(sendPhoneOtpResponseSchema) })
  @ApiBadRequestResponse(
    apiError('Invalid phone number, or the number cannot get WhatsApp messages'),
  )
  @ApiResponse({ status: 429, ...apiError('Resend cooldown or hourly limit reached') })
  @ApiServiceUnavailableResponse(
    apiError('WhatsApp delivery is unavailable (code OTP_DELIVERY_UNAVAILABLE)'),
  )
  sendPhoneOtp(
    @Body(new ZodValidationPipe(sendPhoneOtpRequestSchema)) body: SendPhoneOtpRequest,
    @Headers(REGISTRATION_KEY_HEADER) registrationKey: string | undefined,
    @Req() request: Request,
  ): Promise<SendPhoneOtpResponse> {
    return this.authService.sendSignupPhoneOtp(body, {
      ip: clientIp(request),
      providedKey: registrationKey,
    });
  }

  @Post('phone-otp/verify')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Check a sign-up code; returns the proof to send with register' })
  @ApiBody({ schema: zodOpenApiSchema(verifyPhoneOtpRequestSchema) })
  @ApiOkResponse({ schema: zodOpenApiSchema(verifyPhoneOtpResponseSchema) })
  @ApiBadRequestResponse(apiError('Wrong, expired or used code (code PHONE_OTP_INVALID)'))
  @ApiResponse({ status: 429, ...apiError('Too many wrong codes or checks') })
  verifyPhoneOtp(
    @Body(new ZodValidationPipe(verifyPhoneOtpRequestSchema)) body: VerifyPhoneOtpRequest,
    @Headers(REGISTRATION_KEY_HEADER) registrationKey: string | undefined,
    @Req() request: Request,
  ): Promise<VerifyPhoneOtpResponse> {
    return this.authService.verifySignupPhoneOtp(body, {
      ip: clientIp(request),
      providedKey: registrationKey,
    });
  }

  @Post('login')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Login an active user' })
  @ApiBody({ schema: zodOpenApiSchema(loginRequestSchema) })
  @ApiOkResponse({ schema: zodOpenApiSchema(loginResponseSchema) })
  @ApiBadRequestResponse(apiError('Missing or malformed email or password'))
  @ApiUnauthorizedResponse(apiError('Wrong credentials or account is not active'))
  @ApiForbiddenResponse({
    description: "The restaurant's setup is unfinished and only its owner can log in yet",
    schema: zodOpenApiSchema(onboardingIncompleteErrorSchema),
  })
  login(
    @Body(new ZodValidationPipe(loginRequestSchema)) body: LoginRequest,
  ): Promise<LoginResponse> {
    return this.authService.login(body);
  }

  @Post('verify-email')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Verify an email address using a single-use link token' })
  @ApiBody({ schema: zodOpenApiSchema(verifyEmailRequestSchema) })
  @ApiOkResponse({ schema: zodOpenApiSchema(verifyEmailResponseSchema) })
  @ApiBadRequestResponse(apiError('The verification link is invalid, expired, or used'))
  verifyEmail(@Body(new ZodValidationPipe(verifyEmailRequestSchema)) body: VerifyEmailRequest) {
    return this.authService.verifyEmail(body);
  }

  @Post('resend-verification')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @AllowDuringSetup()
  @ApiOperation({ summary: 'Resend verification email to the authenticated user' })
  @ApiOkResponse({ schema: zodOpenApiSchema(resendVerificationResponseSchema) })
  @ApiUnauthorizedResponse(apiError('Authentication failed or account is not active'))
  @ApiResponse({ status: 429, ...apiError('Verification email requested too frequently') })
  resendVerification(@CurrentUserId() userId: string) {
    return this.authService.resendVerification(userId);
  }

  @Post('forgot-password')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Request password recovery without revealing account existence' })
  @ApiBody({ schema: zodOpenApiSchema(forgotPasswordRequestSchema) })
  @ApiOkResponse({ schema: zodOpenApiSchema(forgotPasswordResponseSchema) })
  @ApiResponse({ status: 429, ...apiError('Password recovery requested too frequently') })
  forgotPassword(
    @Body(new ZodValidationPipe(forgotPasswordRequestSchema)) body: ForgotPasswordRequest,
    @Req() request: Request,
  ) {
    return this.authService.forgotPassword(body, clientIp(request));
  }

  @Post('reset-password')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Reset a password using a single-use recovery token' })
  @ApiBody({ schema: zodOpenApiSchema(resetPasswordRequestSchema) })
  @ApiOkResponse({ schema: zodOpenApiSchema(resetPasswordResponseSchema) })
  @ApiBadRequestResponse(apiError('The reset link or new password is invalid'))
  resetPassword(
    @Body(new ZodValidationPipe(resetPasswordRequestSchema)) body: ResetPasswordRequest,
  ) {
    return this.authService.resetPassword(body);
  }

  @Post('accept-invite')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Accept a staff invitation and choose a password' })
  @ApiBody({ schema: zodOpenApiSchema(acceptInviteRequestSchema) })
  @ApiOkResponse({ schema: zodOpenApiSchema(acceptInviteResponseSchema) })
  @ApiBadRequestResponse(apiError('The invitation link or password is invalid'))
  acceptInvite(@Body(new ZodValidationPipe(acceptInviteRequestSchema)) body: AcceptInviteRequest) {
    return this.authService.acceptInvite(body);
  }
}
