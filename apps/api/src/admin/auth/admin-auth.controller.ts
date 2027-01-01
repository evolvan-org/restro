import { Body, Controller, Get, HttpCode, HttpStatus, Post, Req, UseGuards } from '@nestjs/common';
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
  type AdminLoginRequest,
  adminLoginRequestSchema,
  type AdminLoginResponse,
  adminLoginResponseSchema,
  type AdminProfile,
  adminProfileSchema,
} from '@rms/api-contract';
import type { Request } from 'express';

import { clientIp } from '../../common/http/client-ip';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { apiError, zodOpenApiSchema } from '../../common/swagger/zod-openapi';
import { AdminAuthService } from './admin-auth.service';
import { AdminJwtGuard } from './admin-jwt.guard';
import type { AdminActor } from './admin-request';
import { CurrentAdmin } from './current-admin.decorator';

@ApiTags('admin')
@Controller('admin/auth')
export class AdminAuthController {
  constructor(private readonly service: AdminAuthService) {}

  @Post('login')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Sign in to the Master Admin',
    description: 'Returns an admin token (12 hours). Restaurant routes reject it.',
  })
  @ApiBody({ schema: zodOpenApiSchema(adminLoginRequestSchema) })
  @ApiOkResponse({ description: 'Signed in', schema: zodOpenApiSchema(adminLoginResponseSchema) })
  @ApiBadRequestResponse(apiError('Invalid request'))
  @ApiUnauthorizedResponse(apiError('Invalid email or password'))
  @ApiTooManyRequestsResponse(apiError('Too many attempts'))
  login(
    @Body(new ZodValidationPipe(adminLoginRequestSchema)) body: AdminLoginRequest,
    @Req() request: Request,
  ): Promise<AdminLoginResponse> {
    return this.service.login(body, clientIp(request));
  }

  @Get('me')
  @UseGuards(AdminJwtGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'The signed-in admin' })
  @ApiOkResponse({ description: 'The admin', schema: zodOpenApiSchema(adminProfileSchema) })
  @ApiUnauthorizedResponse(apiError('Authentication failed or the account is disabled'))
  me(@CurrentAdmin() admin: AdminActor): AdminProfile {
    return admin;
  }
}
