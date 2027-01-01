import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Patch,
  Post,
  Put,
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
  type ChangePasswordRequest,
  changePasswordRequestSchema,
  type ChangePasswordResponse,
  changePasswordResponseSchema,
  type ProfileResponse,
  profileResponseSchema,
  type SetApprovalPinRequest,
  setApprovalPinRequestSchema,
  type UpdateProfileRequest,
  updateProfileRequestSchema,
} from '@rms/api-contract';
import { Permission } from '@rms/permissions';

import { AllowDuringLapse } from '../../common/auth/allow-during-lapse.decorator';
import { AllowDuringSetup } from '../../common/auth/allow-during-setup.decorator';
import type { Actor } from '../../common/auth/authenticated-request';
import { CurrentActor } from '../../common/auth/current-actor.decorator';
import { CurrentUserId } from '../../common/auth/current-user-id.decorator';
import { JwtAuthGuard } from '../../common/auth/jwt-auth.guard';
import { PermissionsGuard } from '../../common/auth/permissions.guard';
import { RequireAnyPermission } from '../../common/auth/require-permissions.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { apiError, zodOpenApiSchema } from '../../common/swagger/zod-openapi';
import { ProfileService } from './profile.service';

@ApiTags('profile')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@AllowDuringSetup()
@AllowDuringLapse()
@Controller('users/profile')
export class ProfileController {
  constructor(private readonly profileService: ProfileService) {}

  @Get()
  @ApiOperation({ summary: 'View the authenticated user profile' })
  @ApiOkResponse({
    description: 'The authenticated user profile',
    schema: zodOpenApiSchema(profileResponseSchema),
  })
  @ApiUnauthorizedResponse(apiError('Authentication failed or the account is inactive'))
  getProfile(@CurrentUserId() userId: string): Promise<ProfileResponse> {
    return this.profileService.getProfile(userId);
  }

  @Patch()
  @ApiOperation({ summary: 'Update the authenticated user profile' })
  @ApiBody({ schema: zodOpenApiSchema(updateProfileRequestSchema) })
  @ApiOkResponse({
    description: 'The updated user profile',
    schema: zodOpenApiSchema(profileResponseSchema),
  })
  @ApiBadRequestResponse(apiError('The profile data is invalid'))
  @ApiUnauthorizedResponse(apiError('Authentication failed or the account is inactive'))
  updateProfile(
    @CurrentUserId() userId: string,
    @Body(new ZodValidationPipe(updateProfileRequestSchema)) input: UpdateProfileRequest,
  ): Promise<ProfileResponse> {
    return this.profileService.updateProfile(userId, input);
  }

  @Post('tour')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Mark the welcome tour finished or skipped for the authenticated user' })
  @ApiOkResponse({
    description: 'The updated user profile',
    schema: zodOpenApiSchema(profileResponseSchema),
  })
  @ApiUnauthorizedResponse(apiError('Authentication failed or the account is inactive'))
  completeTour(@CurrentUserId() userId: string): Promise<ProfileResponse> {
    return this.profileService.completeTour(userId);
  }

  @Patch('password')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Change the authenticated user password' })
  @ApiBody({ schema: zodOpenApiSchema(changePasswordRequestSchema) })
  @ApiOkResponse({
    description: 'The password was changed',
    schema: zodOpenApiSchema(changePasswordResponseSchema),
  })
  @ApiBadRequestResponse(apiError('The password data or current password is invalid'))
  @ApiUnauthorizedResponse(apiError('Authentication failed or the account is inactive'))
  changePassword(
    @CurrentUserId() userId: string,
    @Body(new ZodValidationPipe(changePasswordRequestSchema)) input: ChangePasswordRequest,
  ): Promise<ChangePasswordResponse> {
    return this.profileService.changePassword(userId, input);
  }

  @Put('approval-pin')
  @HttpCode(HttpStatus.OK)
  @UseGuards(PermissionsGuard)
  @RequireAnyPermission(
    Permission.BILL_APPROVE_DISCOUNT,
    Permission.BILL_REPRINT,
    Permission.RESERVATION_APPROVE_UNVERIFIED,
  )
  @ApiOperation({
    summary:
      "Set or change the caller's manager approval PIN (needs bill:approve-discount, bill:reprint or reservation:approve-unverified)",
  })
  @ApiBody({ schema: zodOpenApiSchema(setApprovalPinRequestSchema) })
  @ApiOkResponse({
    description: 'The approval PIN was saved',
    schema: zodOpenApiSchema(changePasswordResponseSchema),
  })
  @ApiBadRequestResponse(apiError('The PIN is invalid or the current password is incorrect'))
  @ApiForbiddenResponse(
    apiError('Missing bill:approve-discount, bill:reprint and reservation:approve-unverified'),
  )
  @ApiUnauthorizedResponse(apiError('Authentication failed or the account is inactive'))
  setApprovalPin(
    @CurrentActor() actor: Actor,
    @Body(new ZodValidationPipe(setApprovalPinRequestSchema)) input: SetApprovalPinRequest,
  ): Promise<ChangePasswordResponse> {
    return this.profileService.setApprovalPin(actor, input);
  }
}
