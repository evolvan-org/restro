import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import {
  type LinkRazorpayRouteAccount,
  linkRazorpayRouteAccountSchema,
  type OnboardRazorpayRouteAccount,
  onboardRazorpayRouteAccountSchema,
  type RestaurantRazorpaySettings,
  restaurantRazorpaySettingsSchema,
  type UpdateRazorpayPaymentMode,
  updateRazorpayPaymentModeSchema,
  type UpdateRazorpayRoute,
  updateRazorpayRouteSchema,
  type UpdateRestaurantRazorpaySettings,
  updateRestaurantRazorpaySettingsSchema,
} from '@rms/api-contract';
import { Permission } from '@rms/permissions';

import type { Actor } from '../common/auth/authenticated-request';
import { CurrentActor } from '../common/auth/current-actor.decorator';
import { JwtAuthGuard } from '../common/auth/jwt-auth.guard';
import { PermissionsGuard } from '../common/auth/permissions.guard';
import { RequirePermissions } from '../common/auth/require-permissions.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { zodOpenApiSchema } from '../common/swagger/zod-openapi';
import { RazorpaySettingsService } from './razorpay-settings.service';

@ApiTags('restaurant settings')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PermissionsGuard)
@RequirePermissions(Permission.SETTINGS_READ)
@Controller('restaurant/settings/razorpay')
export class RazorpaySettingsController {
  constructor(private readonly settings: RazorpaySettingsService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  @ApiOkResponse({ schema: zodOpenApiSchema(restaurantRazorpaySettingsSchema) })
  read(@CurrentActor() actor: Actor): Promise<RestaurantRazorpaySettings> {
    return this.settings.read(actor);
  }

  @Put()
  @Header('Cache-Control', 'private, no-store')
  @ApiBody({ schema: zodOpenApiSchema(updateRestaurantRazorpaySettingsSchema) })
  @ApiOkResponse({ schema: zodOpenApiSchema(restaurantRazorpaySettingsSchema) })
  update(
    @CurrentActor() actor: Actor,
    @Body(new ZodValidationPipe(updateRestaurantRazorpaySettingsSchema))
    input: UpdateRestaurantRazorpaySettings,
  ): Promise<RestaurantRazorpaySettings> {
    return this.settings.update(actor, input);
  }

  /** Own Razorpay keys or Restro's Route. Account Owner only. */
  @Put('mode')
  @Header('Cache-Control', 'private, no-store')
  @ApiBody({ schema: zodOpenApiSchema(updateRazorpayPaymentModeSchema) })
  @ApiOkResponse({ schema: zodOpenApiSchema(restaurantRazorpaySettingsSchema) })
  setMode(
    @CurrentActor() actor: Actor,
    @Body(new ZodValidationPipe(updateRazorpayPaymentModeSchema)) input: UpdateRazorpayPaymentMode,
  ): Promise<RestaurantRazorpaySettings> {
    return this.settings.setMode(actor, input.mode);
  }

  /** Route: use a linked account created in the Razorpay Dashboard. */
  @Post('route/link')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  @ApiBody({ schema: zodOpenApiSchema(linkRazorpayRouteAccountSchema) })
  @ApiOkResponse({ schema: zodOpenApiSchema(restaurantRazorpaySettingsSchema) })
  linkRoute(
    @CurrentActor() actor: Actor,
    @Body(new ZodValidationPipe(linkRazorpayRouteAccountSchema)) input: LinkRazorpayRouteAccount,
  ): Promise<RestaurantRazorpaySettings> {
    return this.settings.linkRouteAccount(actor, input.accountId);
  }

  /** Route: create the linked account in-app (business, stakeholder, bank). */
  @Post('route/onboard')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  @ApiBody({ schema: zodOpenApiSchema(onboardRazorpayRouteAccountSchema) })
  @ApiOkResponse({ schema: zodOpenApiSchema(restaurantRazorpaySettingsSchema) })
  onboardRoute(
    @CurrentActor() actor: Actor,
    @Body(new ZodValidationPipe(onboardRazorpayRouteAccountSchema))
    input: OnboardRazorpayRouteAccount,
  ): Promise<RestaurantRazorpaySettings> {
    return this.settings.onboardRouteAccount(actor, input);
  }

  @Post('route/refresh')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  @ApiOkResponse({ schema: zodOpenApiSchema(restaurantRazorpaySettingsSchema) })
  refreshRoute(@CurrentActor() actor: Actor): Promise<RestaurantRazorpaySettings> {
    return this.settings.refreshRoute(actor);
  }

  @Put('route')
  @Header('Cache-Control', 'private, no-store')
  @ApiBody({ schema: zodOpenApiSchema(updateRazorpayRouteSchema) })
  @ApiOkResponse({ schema: zodOpenApiSchema(restaurantRazorpaySettingsSchema) })
  setRoute(
    @CurrentActor() actor: Actor,
    @Body(new ZodValidationPipe(updateRazorpayRouteSchema)) input: UpdateRazorpayRoute,
  ): Promise<RestaurantRazorpaySettings> {
    return this.settings.setRouteEnabled(actor, input.enabled);
  }

  @Delete('route')
  @Header('Cache-Control', 'private, no-store')
  @ApiOkResponse({ schema: zodOpenApiSchema(restaurantRazorpaySettingsSchema) })
  disconnectRoute(@CurrentActor() actor: Actor): Promise<RestaurantRazorpaySettings> {
    return this.settings.disconnectRoute(actor);
  }
}
