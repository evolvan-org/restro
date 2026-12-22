import { Controller, Get, Param, ParseUUIDPipe, Query, UseGuards } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import {
  type AdminRestaurantDetail,
  adminRestaurantDetailSchema,
  type AdminRestaurantListQuery,
  adminRestaurantListQuerySchema,
  type AdminRestaurantListResponse,
  adminRestaurantListResponseSchema,
} from '@rms/api-contract';

import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { apiError, ApiZodQuery, zodOpenApiSchema } from '../../common/swagger/zod-openapi';
import { AdminJwtGuard } from '../auth/admin-jwt.guard';
import { AdminRoleGuard } from '../auth/admin-role.guard';
import { AdminRestaurantsService } from './admin-restaurants.service';

@ApiTags('admin')
@ApiBearerAuth()
@UseGuards(AdminJwtGuard, AdminRoleGuard)
@ApiUnauthorizedResponse(apiError('Admin authentication failed'))
@Controller('admin/restaurants')
export class AdminRestaurantsController {
  constructor(private readonly service: AdminRestaurantsService) {}

  @Get()
  @ApiOperation({
    summary: 'List restaurants',
    description: 'Owner contact, plan, staff count and last activity. Most recently active first.',
  })
  @ApiZodQuery(adminRestaurantListQuerySchema)
  @ApiOkResponse({
    description: 'A page of restaurants',
    schema: zodOpenApiSchema(adminRestaurantListResponseSchema),
  })
  @ApiBadRequestResponse(apiError('Invalid filter'))
  list(
    @Query(new ZodValidationPipe(adminRestaurantListQuerySchema)) query: AdminRestaurantListQuery,
  ): Promise<AdminRestaurantListResponse> {
    return this.service.list(query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'A restaurant with its plan, modules and audit trail' })
  @ApiOkResponse({
    description: 'The restaurant',
    schema: zodOpenApiSchema(adminRestaurantDetailSchema),
  })
  @ApiNotFoundResponse(apiError('Restaurant not found'))
  get(@Param('id', ParseUUIDPipe) id: string): Promise<AdminRestaurantDetail> {
    return this.service.get(id);
  }
}
