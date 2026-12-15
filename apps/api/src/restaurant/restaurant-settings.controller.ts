import { Body, Controller, Get, Header, Patch, Put, UseGuards } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiBody,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import {
  type FloorBoardSettingsResponse,
  floorBoardSettingsResponseSchema,
  type RestaurantLogoResponse,
  restaurantLogoResponseSchema,
  type RestaurantSettingsResponse,
  restaurantSettingsResponseSchema,
  type UpdateFloorBoardSettingsRequest,
  updateFloorBoardSettingsRequestSchema,
  type UpdateRestaurantSettingsRequest,
  updateRestaurantSettingsRequestSchema,
} from '@rms/api-contract';
import { Permission } from '@rms/permissions';

import type { Actor } from '../common/auth/authenticated-request';
import { CurrentActor } from '../common/auth/current-actor.decorator';
import { JwtAuthGuard } from '../common/auth/jwt-auth.guard';
import { PermissionsGuard } from '../common/auth/permissions.guard';
import { RequirePermissions } from '../common/auth/require-permissions.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { apiError, zodOpenApiSchema } from '../common/swagger/zod-openapi';
import { RestaurantSettingsService } from './restaurant-settings.service';

@ApiTags('restaurant settings')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PermissionsGuard)
@ApiUnauthorizedResponse(apiError('Authentication failed or the account is inactive'))
@ApiForbiddenResponse(apiError('Missing the required restaurant permission'))
@Controller('restaurant/settings')
export class RestaurantSettingsController {
  constructor(private readonly restaurantSettingsService: RestaurantSettingsService) {}

  @Get('logo')
  @Header('Cache-Control', 'private, no-store')
  @ApiOkResponse({ schema: zodOpenApiSchema(restaurantLogoResponseSchema) })
  logo(@CurrentActor() actor: Actor): Promise<RestaurantLogoResponse> {
    return this.restaurantSettingsService.logo(actor);
  }

  @Put('logo')
  @RequirePermissions(Permission.RESTAURANT_WRITE)
  @ApiBody({ schema: zodOpenApiSchema(restaurantLogoResponseSchema) })
  @ApiOkResponse({ schema: zodOpenApiSchema(restaurantLogoResponseSchema) })
  setLogo(
    @CurrentActor() actor: Actor,
    @Body(new ZodValidationPipe(restaurantLogoResponseSchema)) input: RestaurantLogoResponse,
  ): Promise<RestaurantLogoResponse> {
    return this.restaurantSettingsService.setLogo(actor, input);
  }

  @Get('floor-board')
  @RequirePermissions(Permission.FLOOR_READ)
  @ApiOperation({
    summary: 'View floor board thresholds',
    description:
      'Returns the table-status timings behind the floor board attention flags (turn target, cleaning target, arriving-soon window, late-arrival grace). Requires `floor:read`, so everyone who sees the floor board gets the same flags; the settings page reads them from `GET /restaurant/settings`.',
  })
  @ApiOkResponse({
    description: 'The floor board thresholds',
    schema: zodOpenApiSchema(floorBoardSettingsResponseSchema),
  })
  @ApiNotFoundResponse(apiError('The restaurant no longer exists'))
  floorBoard(@CurrentActor() actor: Actor): Promise<FloorBoardSettingsResponse> {
    return this.restaurantSettingsService.floorBoard(actor);
  }

  @Put('floor-board')
  @RequirePermissions(Permission.RESTAURANT_WRITE)
  @ApiOperation({
    summary: 'Update floor board thresholds',
    description:
      "Replaces the turn target, cleaning target, arriving-soon window and late-arrival grace of the caller's own restaurant. The grace also controls when a booking becomes a no-show. Requires `restaurant:write`.",
  })
  @ApiBody({ schema: zodOpenApiSchema(updateFloorBoardSettingsRequestSchema) })
  @ApiOkResponse({
    description: 'The updated floor board thresholds',
    schema: zodOpenApiSchema(floorBoardSettingsResponseSchema),
  })
  @ApiBadRequestResponse(apiError('A threshold is missing, not a whole number or out of range'))
  @ApiNotFoundResponse(apiError('The restaurant no longer exists'))
  updateFloorBoard(
    @CurrentActor() actor: Actor,
    @Body(new ZodValidationPipe(updateFloorBoardSettingsRequestSchema))
    input: UpdateFloorBoardSettingsRequest,
  ): Promise<FloorBoardSettingsResponse> {
    return this.restaurantSettingsService.updateFloorBoard(actor, input);
  }

  @Get()
  @RequirePermissions(Permission.SETTINGS_READ)
  @ApiOperation({
    summary: 'View restaurant settings',
    description: "Returns the caller's own restaurant settings. Requires `settings:read`.",
  })
  @ApiOkResponse({
    description: 'The restaurant settings',
    schema: zodOpenApiSchema(restaurantSettingsResponseSchema),
  })
  @ApiNotFoundResponse(apiError('The restaurant no longer exists'))
  get(@CurrentActor() actor: Actor): Promise<RestaurantSettingsResponse> {
    return this.restaurantSettingsService.get(actor);
  }

  @Patch()
  @RequirePermissions(Permission.RESTAURANT_WRITE)
  @ApiOperation({
    summary: 'Update restaurant settings',
    description:
      "Replaces name, currency, timezone, GST number and default GST rate of the caller's own restaurant. An empty GST number clears it. Requires `restaurant:write`.",
  })
  @ApiBody({ schema: zodOpenApiSchema(updateRestaurantSettingsRequestSchema) })
  @ApiOkResponse({
    description: 'The updated restaurant settings',
    schema: zodOpenApiSchema(restaurantSettingsResponseSchema),
  })
  @ApiBadRequestResponse(apiError('Invalid currency, timezone, GST rate or other settings data'))
  @ApiNotFoundResponse(apiError('The restaurant no longer exists'))
  update(
    @CurrentActor() actor: Actor,
    @Body(new ZodValidationPipe(updateRestaurantSettingsRequestSchema))
    input: UpdateRestaurantSettingsRequest,
  ): Promise<RestaurantSettingsResponse> {
    return this.restaurantSettingsService.update(actor, input);
  }
}
