import { Controller, Get, UseGuards } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { type PublicPackagesResponse, publicPackagesResponseSchema } from '@rms/api-contract';

import { AllowDuringLapse } from '../common/auth/allow-during-lapse.decorator';
import { AllowDuringSetup } from '../common/auth/allow-during-setup.decorator';
import { JwtAuthGuard } from '../common/auth/jwt-auth.guard';
import { apiError, zodOpenApiSchema } from '../common/swagger/zod-openapi';
import { EntitlementsService } from './entitlements.service';

@ApiTags('packages')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@AllowDuringSetup()
@AllowDuringLapse()
@ApiUnauthorizedResponse(apiError('Authentication failed or the account is inactive'))
@Controller('packages')
export class EntitlementsController {
  constructor(private readonly entitlementsService: EntitlementsService) {}

  @Get()
  @ApiOperation({
    summary: 'List packages',
    description:
      'Active packages ordered by `sortOrder` (cheapest first), with their resolved features. Used by upgrade prompts and the Plans page. Any signed-in user.',
  })
  @ApiOkResponse({
    description: 'Packages',
    schema: zodOpenApiSchema(publicPackagesResponseSchema),
  })
  list(): Promise<PublicPackagesResponse> {
    return this.entitlementsService.listPackages();
  }
}
