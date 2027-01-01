import {
  Body,
  Controller,
  Get,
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
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import {
  type AdminPackage,
  type AdminPackageCreate,
  adminPackageCreateSchema,
  type AdminPackageListResponse,
  adminPackageListResponseSchema,
  adminPackageSchema,
  type AdminPackageWrite,
  adminPackageWriteSchema,
} from '@rms/api-contract';

import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { apiError, zodOpenApiSchema } from '../../common/swagger/zod-openapi';
import { AdminJwtGuard } from '../auth/admin-jwt.guard';
import type { AdminActor } from '../auth/admin-request';
import { AdminRoleGuard } from '../auth/admin-role.guard';
import { CurrentAdmin } from '../auth/current-admin.decorator';
import { RequireAdminRole } from '../auth/require-admin-role.decorator';
import { AdminPackagesService } from './admin-packages.service';

@ApiTags('admin')
@ApiBearerAuth()
@UseGuards(AdminJwtGuard, AdminRoleGuard)
@ApiUnauthorizedResponse(apiError('Admin authentication failed'))
@Controller('admin/packages')
export class AdminPackagesController {
  constructor(private readonly service: AdminPackagesService) {}

  @Get()
  @ApiOperation({ summary: 'List packages, including inactive ones' })
  @ApiOkResponse({
    description: 'Packages',
    schema: zodOpenApiSchema(adminPackageListResponseSchema),
  })
  list(): Promise<AdminPackageListResponse> {
    return this.service.list();
  }

  @Post()
  @RequireAdminRole('SUPER_ADMIN')
  @ApiOperation({
    summary: 'Create a package',
    description: 'Core modules are always included. Requires SUPER_ADMIN.',
  })
  @ApiBody({ schema: zodOpenApiSchema(adminPackageCreateSchema) })
  @ApiCreatedResponse({ description: 'Created', schema: zodOpenApiSchema(adminPackageSchema) })
  @ApiBadRequestResponse(apiError('Invalid package'))
  @ApiForbiddenResponse(apiError('The admin account is read-only'))
  @ApiConflictResponse(apiError('The key is taken'))
  create(
    @CurrentAdmin() admin: AdminActor,
    @Body(new ZodValidationPipe(adminPackageCreateSchema)) body: AdminPackageCreate,
  ): Promise<AdminPackage> {
    return this.service.create(admin, body);
  }

  @Patch(':id')
  @RequireAdminRole('SUPER_ADMIN')
  @ApiOperation({
    summary: 'Edit a package',
    description:
      'Applies to new subscribers only: restaurants on the package keep the modules and price ' +
      "they bought. An all-access package's modules can't be edited. Requires SUPER_ADMIN.",
  })
  @ApiBody({ schema: zodOpenApiSchema(adminPackageWriteSchema) })
  @ApiOkResponse({ description: 'Updated', schema: zodOpenApiSchema(adminPackageSchema) })
  @ApiBadRequestResponse(apiError('Invalid package'))
  @ApiForbiddenResponse(apiError('The admin account is read-only'))
  @ApiNotFoundResponse(apiError('Package not found'))
  @ApiConflictResponse(apiError("An all-access package's modules can't be edited"))
  update(
    @CurrentAdmin() admin: AdminActor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(adminPackageWriteSchema)) body: AdminPackageWrite,
  ): Promise<AdminPackage> {
    return this.service.update(admin, id, body);
  }
}
