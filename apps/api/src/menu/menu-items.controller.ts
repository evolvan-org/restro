import {
  Body,
  Controller,
  Get,
  Header,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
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
  type CreateMenuItemRequest,
  createMenuItemRequestSchema,
  type MenuCustomizations,
  menuCustomizationsSchema,
  type MenuItem,
  type MenuItemHistoryQuery,
  menuItemHistoryQuerySchema,
  type MenuItemHistoryResponse,
  menuItemHistoryResponseSchema,
  type MenuItemListQuery,
  menuItemListQuerySchema,
  type MenuItemListResponse,
  menuItemListResponseSchema,
  menuItemSchema,
  type MenuItemSearchQuery,
  menuItemSearchQuerySchema,
  type MenuItemSearchResponse,
  menuItemSearchResponseSchema,
  type MenuItemStock,
  menuItemStockSchema,
  type UpdateAddOnRecipesRequest,
  updateAddOnRecipesRequestSchema,
  type UpdateMenuItemAvailabilityRequest,
  updateMenuItemAvailabilityRequestSchema,
  type UpdateMenuItemClassificationRequest,
  updateMenuItemClassificationRequestSchema,
  type UpdateMenuItemPriceRequest,
  updateMenuItemPriceRequestSchema,
  type UpdateMenuItemRequest,
  updateMenuItemRequestSchema,
} from '@rms/api-contract';
import { Permission } from '@rms/permissions';

import type { Actor } from '../common/auth/authenticated-request';
import { CurrentActor } from '../common/auth/current-actor.decorator';
import { JwtAuthGuard } from '../common/auth/jwt-auth.guard';
import { PermissionsGuard } from '../common/auth/permissions.guard';
import { RequirePermissions } from '../common/auth/require-permissions.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { apiError, ApiZodQuery, zodOpenApiSchema } from '../common/swagger/zod-openapi';
import { MenuItemsService } from './menu-items.service';

@ApiTags('menu items')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PermissionsGuard)
@ApiUnauthorizedResponse(apiError('Authentication failed or the account is inactive'))
@ApiForbiddenResponse(apiError('The caller lacks the required menu permission'))
@Controller('menu-items')
export class MenuItemsController {
  constructor(private readonly service: MenuItemsService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @RequirePermissions(Permission.MENU_READ)
  @ApiOperation({
    summary: 'List menu items with their recipes, optionally by category or active only',
  })
  @ApiZodQuery(menuItemListQuerySchema)
  @ApiOkResponse({ schema: zodOpenApiSchema(menuItemListResponseSchema) })
  @ApiBadRequestResponse(apiError('Invalid query parameters'))
  list(
    @CurrentActor() actor: Actor,
    @Query(new ZodValidationPipe(menuItemListQuerySchema)) query: MenuItemListQuery,
  ): Promise<MenuItemListResponse> {
    return this.service.list(actor, query);
  }

  @Get('search')
  @Header('Cache-Control', 'no-store')
  @RequirePermissions(Permission.MENU_READ)
  @ApiOperation({
    summary:
      'Search menu items by name/description, filterable and paginated; activeOnly hides inactive',
  })
  @ApiZodQuery(menuItemSearchQuerySchema)
  @ApiOkResponse({ schema: zodOpenApiSchema(menuItemSearchResponseSchema) })
  @ApiBadRequestResponse(apiError('Invalid query parameters'))
  search(
    @CurrentActor() actor: Actor,
    @Query(new ZodValidationPipe(menuItemSearchQuerySchema)) query: MenuItemSearchQuery,
  ): Promise<MenuItemSearchResponse> {
    return this.service.search(actor, query);
  }

  @Put(':id/customizations')
  @RequirePermissions(Permission.MENU_WRITE)
  @ApiOperation({ summary: 'Configure modifier choices and combo components' })
  @ApiBody({ schema: zodOpenApiSchema(menuCustomizationsSchema) })
  @ApiOkResponse({ schema: zodOpenApiSchema(menuItemSchema) })
  @ApiBadRequestResponse(apiError('Invalid choices or cyclic combo components'))
  @ApiNotFoundResponse(apiError('Item or combo component not found in the caller restaurant'))
  configure(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(menuCustomizationsSchema)) config: MenuCustomizations,
  ): Promise<MenuItem> {
    return this.service.configure(actor, id, config);
  }

  @Put(':id/add-on-recipes')
  @RequirePermissions(Permission.MENU_WRITE)
  @ApiOperation({
    summary: 'Set the ingredients each add-on uses on top of the dish (REST-151)',
    description:
      'Replaces every add-on recipe of the dish. Each add-on is a modifier id from its customizations; one left out uses no ingredients.',
  })
  @ApiBody({ schema: zodOpenApiSchema(updateAddOnRecipesRequestSchema) })
  @ApiOkResponse({ schema: zodOpenApiSchema(menuItemSchema) })
  @ApiBadRequestResponse(apiError('Archived ingredient or a unit that does not fit it'))
  @ApiNotFoundResponse(apiError('Item not found in the caller restaurant'))
  updateAddOnRecipes(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(updateAddOnRecipesRequestSchema)) input: UpdateAddOnRecipesRequest,
  ): Promise<MenuItem> {
    return this.service.updateAddOnRecipes(actor, id, input);
  }

  @Get(':id/stock')
  @Header('Cache-Control', 'no-store')
  @RequirePermissions(Permission.MENU_READ)
  @ApiOperation({
    summary:
      'Recipe ingredients with stock on hand and the portions it can make; stock needs stock:read',
  })
  @ApiOkResponse({ schema: zodOpenApiSchema(menuItemStockSchema) })
  @ApiNotFoundResponse(apiError('Menu item not found in the caller restaurant'))
  @ApiBadRequestResponse(apiError('Invalid item id'))
  stock(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<MenuItemStock> {
    return this.service.stock(actor, id);
  }

  @Get(':id/history')
  @Header('Cache-Control', 'no-store')
  @RequirePermissions(Permission.MENU_WRITE)
  @ApiOperation({ summary: 'View immutable recipe and price revisions for a menu item' })
  @ApiZodQuery(menuItemHistoryQuerySchema)
  @ApiOkResponse({ schema: zodOpenApiSchema(menuItemHistoryResponseSchema) })
  @ApiNotFoundResponse(apiError('Menu item not found in the caller restaurant'))
  @ApiBadRequestResponse(apiError('Invalid item id or pagination'))
  history(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Query(new ZodValidationPipe(menuItemHistoryQuerySchema)) query: MenuItemHistoryQuery,
  ): Promise<MenuItemHistoryResponse> {
    return this.service.history(actor, id, query);
  }

  @Post()
  @RequirePermissions(Permission.MENU_WRITE)
  @ApiOperation({ summary: 'Create a menu item with its (mandatory) recipe' })
  @ApiBody({ schema: zodOpenApiSchema(createMenuItemRequestSchema) })
  @ApiCreatedResponse({ schema: zodOpenApiSchema(menuItemSchema) })
  @ApiBadRequestResponse(
    apiError('Invalid item data, empty/duplicate recipe or unknown ingredient'),
  )
  @ApiNotFoundResponse(apiError('Unknown category'))
  @ApiConflictResponse(apiError('An item with the same name already exists in the category'))
  create(
    @CurrentActor() actor: Actor,
    @Body(new ZodValidationPipe(createMenuItemRequestSchema)) input: CreateMenuItemRequest,
  ): Promise<MenuItem> {
    return this.service.create(actor, input);
  }

  @Patch(':id')
  @RequirePermissions(Permission.MENU_WRITE)
  @ApiOperation({ summary: 'Update item fields, active state and/or fully replace its recipe' })
  @ApiBody({ schema: zodOpenApiSchema(updateMenuItemRequestSchema) })
  @ApiOkResponse({ schema: zodOpenApiSchema(menuItemSchema) })
  @ApiBadRequestResponse(
    apiError('Invalid item data, empty/duplicate recipe or unknown ingredient'),
  )
  @ApiNotFoundResponse(apiError('Unknown item or category'))
  @ApiConflictResponse(apiError('An item with the same name already exists in the category'))
  update(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(updateMenuItemRequestSchema)) input: UpdateMenuItemRequest,
  ): Promise<MenuItem> {
    return this.service.update(actor, id, input);
  }

  @Patch(':id/availability')
  @Header('Cache-Control', 'no-store')
  @RequirePermissions(Permission.MENU_WRITE)
  @ApiOperation({
    summary: 'Set item availability; setting the current value is a successful no-op',
  })
  @ApiBody({ schema: zodOpenApiSchema(updateMenuItemAvailabilityRequestSchema) })
  @ApiOkResponse({ schema: zodOpenApiSchema(menuItemSchema) })
  @ApiBadRequestResponse(apiError('Invalid item id or availability; isAvailable must be a boolean'))
  @ApiNotFoundResponse(apiError('No active item with this id in the caller restaurant'))
  updateAvailability(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(updateMenuItemAvailabilityRequestSchema))
    input: UpdateMenuItemAvailabilityRequest,
  ): Promise<MenuItem> {
    return this.service.updateAvailability(actor, id, input);
  }

  @Patch(':id/price')
  @Header('Cache-Control', 'no-store')
  @RequirePermissions(Permission.MENU_WRITE)
  @ApiOperation({ summary: 'Update only the price of an active menu item' })
  @ApiBody({ schema: zodOpenApiSchema(updateMenuItemPriceRequestSchema) })
  @ApiOkResponse({ schema: zodOpenApiSchema(menuItemSchema) })
  @ApiBadRequestResponse(apiError('Invalid item id or price; see the shared price constraints'))
  @ApiNotFoundResponse(apiError('No active item with this id in the caller restaurant'))
  updatePrice(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(updateMenuItemPriceRequestSchema))
    input: UpdateMenuItemPriceRequest,
  ): Promise<MenuItem> {
    return this.service.updatePrice(actor, id, input);
  }

  @Patch(':id/classification')
  @Header('Cache-Control', 'no-store')
  @RequirePermissions(Permission.MENU_WRITE)
  @ApiOperation({ summary: 'Set FOOD/BAR classification, matching the item category' })
  @ApiBody({ schema: zodOpenApiSchema(updateMenuItemClassificationRequestSchema) })
  @ApiOkResponse({ schema: zodOpenApiSchema(menuItemSchema) })
  @ApiBadRequestResponse(
    apiError('Invalid classification/id or classification differs from the category'),
  )
  @ApiNotFoundResponse(apiError('No active item with this id in the caller restaurant'))
  @ApiConflictResponse(
    apiError('The item or category changed during the update; refresh and retry'),
  )
  updateClassification(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(updateMenuItemClassificationRequestSchema))
    input: UpdateMenuItemClassificationRequest,
  ): Promise<MenuItem> {
    return this.service.updateClassification(actor, id, input);
  }
}
