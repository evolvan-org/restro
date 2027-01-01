import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiBody,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import {
  type AdminEntitlementChange,
  adminEntitlementChangeSchema,
  type AdminRestaurantDetail,
  adminRestaurantDetailSchema,
  type AdminSubscriptionChange,
  adminSubscriptionChangeSchema,
} from '@rms/api-contract';

import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { apiError, zodOpenApiSchema } from '../../common/swagger/zod-openapi';
import { AdminJwtGuard } from '../auth/admin-jwt.guard';
import type { AdminActor } from '../auth/admin-request';
import { AdminRoleGuard } from '../auth/admin-role.guard';
import { CurrentAdmin } from '../auth/current-admin.decorator';
import { RequireAdminRole } from '../auth/require-admin-role.decorator';
import { AdminSubscriptionsService } from './admin-subscriptions.service';

@ApiTags('admin')
@ApiBearerAuth()
@UseGuards(AdminJwtGuard, AdminRoleGuard)
@RequireAdminRole('SUPER_ADMIN')
@ApiUnauthorizedResponse(apiError('Admin authentication failed'))
@ApiForbiddenResponse(apiError('The admin account is read-only'))
@ApiNotFoundResponse(apiError('Restaurant or package not found'))
@Controller('admin/restaurants/:id')
export class AdminSubscriptionsController {
  constructor(private readonly service: AdminSubscriptionsService) {}

  @Patch('subscription')
  @ApiOperation({
    summary: "Change a restaurant's package, or extend its trial or term",
    description:
      'Send `packageId` with `interval`, or `extendTrialDays`. A change at TERM_END is only ' +
      'recorded as pending. Nothing is billed. Requires SUPER_ADMIN and a reason.',
  })
  @ApiBody({ schema: zodOpenApiSchema(adminSubscriptionChangeSchema) })
  @ApiOkResponse({
    description: 'The restaurant after the change',
    schema: zodOpenApiSchema(adminRestaurantDetailSchema),
  })
  @ApiBadRequestResponse(apiError('Invalid change'))
  @ApiConflictResponse(apiError('The plan has no end date to extend or wait for'))
  changeSubscription(
    @CurrentAdmin() admin: AdminActor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(adminSubscriptionChangeSchema)) body: AdminSubscriptionChange,
  ): Promise<AdminRestaurantDetail> {
    return this.service.changeSubscription(admin, id, body);
  }

  @Post('entitlements')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Grant or revoke one module',
    description:
      'A grant survives package changes. A revoked module comes back if a later package includes ' +
      'it. Requires SUPER_ADMIN and a reason.',
  })
  @ApiBody({ schema: zodOpenApiSchema(adminEntitlementChangeSchema) })
  @ApiOkResponse({
    description: 'The restaurant after the change',
    schema: zodOpenApiSchema(adminRestaurantDetailSchema),
  })
  @ApiBadRequestResponse(apiError('Invalid change'))
  @ApiConflictResponse(
    apiError(
      "Already granted, not there to revoke, or the package is all-access and can't lose it",
    ),
  )
  changeEntitlement(
    @CurrentAdmin() admin: AdminActor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(adminEntitlementChangeSchema)) body: AdminEntitlementChange,
  ): Promise<AdminRestaurantDetail> {
    return this.service.changeEntitlement(admin, id, body);
  }
}
