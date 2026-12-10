import { Body, Controller, Get, Header, Put, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import {
  type RestaurantRazorpaySettings,
  restaurantRazorpaySettingsSchema,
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
}
