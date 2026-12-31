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
  type DayClosingSettingsResponse,
  dayClosingSettingsResponseSchema,
  type DispatchSettings,
  dispatchSettingsSchema,
  type FloorBoardSettingsResponse,
  floorBoardSettingsResponseSchema,
  type PegPresetsResponse,
  pegPresetsResponseSchema,
  type RestaurantLogoResponse,
  restaurantLogoResponseSchema,
  type RestaurantSettingsResponse,
  restaurantSettingsResponseSchema,
  type UpdateDayClosingSettingsRequest,
  updateDayClosingSettingsRequestSchema,
  type UpdateFloorBoardSettingsRequest,
  updateFloorBoardSettingsRequestSchema,
  type UpdatePegPresetsRequest,
  updatePegPresetsRequestSchema,
  type UpdateRestaurantSettingsRequest,
  updateRestaurantSettingsRequestSchema,
} from '@rms/api-contract';
import { Permission } from '@rms/permissions';

import type { Actor } from '../common/auth/authenticated-request';
import { CurrentActor } from '../common/auth/current-actor.decorator';
import { JwtAuthGuard } from '../common/auth/jwt-auth.guard';
import { PermissionsGuard } from '../common/auth/permissions.guard';
import {
  RequireAnyPermission,
  RequirePermissions,
} from '../common/auth/require-permissions.decorator';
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

  @Get('peg-presets')
  @RequirePermissions(Permission.SETTINGS_READ)
  @ApiOperation({
    summary: 'View liquor peg presets',
    description:
      'Returns the peg sizes in ml offered when setting a liquor up by the peg and bottle (default 30/60/90). Requires `settings:read`.',
  })
  @ApiOkResponse({
    description: 'The peg presets',
    schema: zodOpenApiSchema(pegPresetsResponseSchema),
  })
  @ApiNotFoundResponse(apiError('The restaurant no longer exists'))
  pegPresets(@CurrentActor() actor: Actor): Promise<PegPresetsResponse> {
    return this.restaurantSettingsService.pegPresets(actor);
  }

  @Put('peg-presets')
  @RequirePermissions(Permission.RESTAURANT_WRITE)
  @ApiOperation({
    summary: 'Update liquor peg presets',
    description:
      'Replaces the peg sizes (1-6 distinct values, 1-500 ml). Items already set up keep their portions. Requires `restaurant:write`.',
  })
  @ApiBody({ schema: zodOpenApiSchema(updatePegPresetsRequestSchema) })
  @ApiOkResponse({
    description: 'The updated peg presets',
    schema: zodOpenApiSchema(pegPresetsResponseSchema),
  })
  @ApiBadRequestResponse(apiError('A peg size is duplicated, out of range or there are too many'))
  @ApiNotFoundResponse(apiError('The restaurant no longer exists'))
  updatePegPresets(
    @CurrentActor() actor: Actor,
    @Body(new ZodValidationPipe(updatePegPresetsRequestSchema))
    input: UpdatePegPresetsRequest,
  ): Promise<PegPresetsResponse> {
    return this.restaurantSettingsService.updatePegPresets(actor, input);
  }

  @Get('day-closing')
  @RequirePermissions(Permission.SETTINGS_READ)
  @ApiOperation({
    summary: 'View day closing settings',
    description:
      'Returns the business-day cutoff (minutes after local midnight) and the cash-variance alert level. Requires `settings:read`.',
  })
  @ApiOkResponse({
    description: 'The day closing settings',
    schema: zodOpenApiSchema(dayClosingSettingsResponseSchema),
  })
  @ApiNotFoundResponse(apiError('The restaurant no longer exists'))
  dayClosing(@CurrentActor() actor: Actor): Promise<DayClosingSettingsResponse> {
    return this.restaurantSettingsService.dayClosing(actor);
  }

  @Put('day-closing')
  @RequirePermissions(Permission.RESTAURANT_WRITE)
  @ApiOperation({
    summary: 'Update day closing settings',
    description:
      'Sets the business-day cutoff (00:00 to 08:00) and the cash-variance alert level. Only new sales use the new cutoff; already-stamped rows keep their business date. Requires `restaurant:write`.',
  })
  @ApiBody({ schema: zodOpenApiSchema(updateDayClosingSettingsRequestSchema) })
  @ApiOkResponse({
    description: 'The updated day closing settings',
    schema: zodOpenApiSchema(dayClosingSettingsResponseSchema),
  })
  @ApiBadRequestResponse(apiError('The cutoff is out of range or the alert is not a money amount'))
  @ApiNotFoundResponse(apiError('The restaurant no longer exists'))
  updateDayClosing(
    @CurrentActor() actor: Actor,
    @Body(new ZodValidationPipe(updateDayClosingSettingsRequestSchema))
    input: UpdateDayClosingSettingsRequest,
  ): Promise<DayClosingSettingsResponse> {
    return this.restaurantSettingsService.updateDayClosing(actor, input);
  }

  @Get('dispatch')
  @RequireAnyPermission(Permission.KOT_READ, Permission.KOT_DISPATCH, Permission.SETTINGS_READ)
  @ApiOperation({
    summary: 'View order dispatch settings',
    description:
      'Returns whether ready kitchen and bar tickets go through the Dispatch screen. Requires any of `kot:read`, `kot:dispatch` or `settings:read`, because the station displays need it too.',
  })
  @ApiOkResponse({
    description: 'The order dispatch settings',
    schema: zodOpenApiSchema(dispatchSettingsSchema),
  })
  @ApiNotFoundResponse(apiError('The restaurant no longer exists'))
  dispatch(@CurrentActor() actor: Actor): Promise<DispatchSettings> {
    return this.restaurantSettingsService.dispatch(actor);
  }

  @Put('dispatch')
  @RequirePermissions(Permission.RESTAURANT_WRITE)
  @ApiOperation({
    summary: 'Update order dispatch settings',
    description:
      'Turns dispatch on or off for the kitchen and the bar separately. Tickets already waiting can be completed by the station again once it is off. Requires `restaurant:write`.',
  })
  @ApiBody({ schema: zodOpenApiSchema(dispatchSettingsSchema) })
  @ApiOkResponse({
    description: 'The updated order dispatch settings',
    schema: zodOpenApiSchema(dispatchSettingsSchema),
  })
  @ApiBadRequestResponse(apiError('A switch is missing or not true/false'))
  @ApiNotFoundResponse(apiError('The restaurant no longer exists'))
  updateDispatch(
    @CurrentActor() actor: Actor,
    @Body(new ZodValidationPipe(dispatchSettingsSchema)) input: DispatchSettings,
  ): Promise<DispatchSettings> {
    return this.restaurantSettingsService.updateDispatch(actor, input);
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
      "Replaces the name, GST number, tax rates and discount limit of the caller's own restaurant. An empty GST number clears it. The address changes only when `addressDetails` is sent; the printed `address` is rebuilt from it. Requires `restaurant:write`.",
  })
  @ApiBody({ schema: zodOpenApiSchema(updateRestaurantSettingsRequestSchema) })
  @ApiOkResponse({
    description: 'The updated restaurant settings',
    schema: zodOpenApiSchema(restaurantSettingsResponseSchema),
  })
  @ApiBadRequestResponse(apiError('Invalid address, GST rate or other settings data'))
  @ApiNotFoundResponse(apiError('The restaurant no longer exists'))
  update(
    @CurrentActor() actor: Actor,
    @Body(new ZodValidationPipe(updateRestaurantSettingsRequestSchema))
    input: UpdateRestaurantSettingsRequest,
  ): Promise<RestaurantSettingsResponse> {
    return this.restaurantSettingsService.update(actor, input);
  }
}
