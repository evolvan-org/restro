import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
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
  type AddOrderItemRequest,
  addOrderItemRequestSchema,
  type ArrangeServingGroupsRequest,
  arrangeServingGroupsRequestSchema,
  type CaptainOrderListQuery,
  captainOrderListQuerySchema,
  type CaptainOrderListResponse,
  captainOrderListResponseSchema,
  type CompleteOrderResponse,
  completeOrderResponseSchema,
  type CreateOrderRequest,
  createOrderRequestSchema,
  type CurrentOrderQuery,
  currentOrderQuerySchema,
  errorResponseSchema,
  type FireOrderRequest,
  fireOrderRequestSchema,
  type FireOrderResponse,
  fireOrderResponseSchema,
  type Order,
  orderAlreadyOpenErrorSchema,
  type OrderItem,
  type OrderItemMutationResponse,
  orderItemMutationResponseSchema,
  orderItemSchema,
  type OrderListQuery,
  orderListQueryParamsSchema,
  orderListQuerySchema,
  type OrderListResponse,
  orderListResponseSchema,
  orderSchema,
  type StartNextGroupRequest,
  startNextGroupRequestSchema,
  type UpdateOrderItemInstructionsRequest,
  updateOrderItemInstructionsRequestSchema,
  type UpdateOrderItemQuantityRequest,
  updateOrderItemQuantityRequestSchema,
} from '@rms/api-contract';
import { Permission } from '@rms/permissions';

import type { Actor } from '../common/auth/authenticated-request';
import { CurrentActor } from '../common/auth/current-actor.decorator';
import { JwtAuthGuard } from '../common/auth/jwt-auth.guard';
import { PermissionsGuard } from '../common/auth/permissions.guard';
import { RequirePermissions } from '../common/auth/require-permissions.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { apiError, ApiZodQuery, zodOpenApiSchema } from '../common/swagger/zod-openapi';
import { OrderItemsService } from './order-items.service';
import { OrdersService } from './orders.service';

@ApiTags('orders')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PermissionsGuard)
@ApiUnauthorizedResponse(apiError('Authentication failed or the account is inactive'))
@ApiForbiddenResponse(apiError('Missing order permission'))
@Controller('orders')
export class OrdersController {
  constructor(
    private readonly service: OrdersService,
    private readonly items: OrderItemsService,
  ) {}

  @Patch(':orderId/complete')
  @Header('Cache-Control', 'no-store')
  @RequirePermissions(Permission.ORDER_UPDATE)
  @ApiOperation({
    summary: 'Return an already-completed, successfully paid order without changing service state',
  })
  @ApiOkResponse({ schema: zodOpenApiSchema(completeOrderResponseSchema) })
  @ApiNotFoundResponse(apiError('Order not found in the caller restaurant'))
  @ApiConflictResponse(apiError('Record a successful bill payment to complete this order'))
  complete(
    @CurrentActor() actor: Actor,
    @Param('orderId', ParseUUIDPipe) orderId: string,
  ): Promise<CompleteOrderResponse> {
    return this.service.complete(actor, orderId);
  }

  @Post()
  @Header('Cache-Control', 'no-store')
  @RequirePermissions(Permission.ORDER_WRITE)
  @ApiOperation({
    summary: 'Open an order for an active reservation and mark its table occupied',
  })
  @ApiBody({ schema: zodOpenApiSchema(createOrderRequestSchema) })
  @ApiCreatedResponse({ schema: zodOpenApiSchema(orderSchema) })
  @ApiConflictResponse({
    description: 'The table needs cleaning or an open order exists',
    schema: zodOpenApiSchema(orderAlreadyOpenErrorSchema.or(errorResponseSchema)),
  })
  @ApiBadRequestResponse(apiError('Invalid input, inactive table, or unsuitable reservation'))
  @ApiNotFoundResponse(apiError('Table or reservation not found in the caller restaurant'))
  create(
    @CurrentActor() actor: Actor,
    @Body(new ZodValidationPipe(createOrderRequestSchema)) input: CreateOrderRequest,
  ): Promise<Order> {
    return this.service.create(actor, input);
  }

  @Get()
  @Header('Cache-Control', 'no-store')
  @RequirePermissions(Permission.ORDER_READ)
  @ApiOperation({
    summary: 'List orders, newest first, with filters',
    description:
      'The owner and roles with `table:assign-captain` see every order and may filter by captain. Roles with `table:be-captain` only see orders on tables they captain (`captainId` is ignored). Any other role gets 403. `from` / `to` are inclusive restaurant-local days on `openedAt`.',
  })
  @ApiZodQuery(orderListQueryParamsSchema)
  @ApiOkResponse({ schema: zodOpenApiSchema(orderListResponseSchema) })
  @ApiBadRequestResponse(apiError('Invalid filters, or the start date is after the end date'))
  @ApiForbiddenResponse(apiError('Not allowed to view the order list'))
  @ApiNotFoundResponse(apiError('The restaurant no longer exists'))
  list(
    @CurrentActor() actor: Actor,
    @Query(new ZodValidationPipe(orderListQuerySchema)) query: OrderListQuery,
  ): Promise<OrderListResponse> {
    return this.service.list(actor, query);
  }

  @Get('mine')
  @Header('Cache-Control', 'no-store')
  @RequirePermissions(Permission.ORDER_READ, Permission.TABLE_BE_CAPTAIN)
  @ApiOperation({
    summary: 'List orders on the tables the caller is the assigned captain of',
    description:
      'Open (OPEN/SUBMITTED) or closed (COMPLETED today, restaurant-local) orders, limited on the server to tables whose captain is the caller. Requires `order:read` and the `table:be-captain` eligibility marker.',
  })
  @ApiZodQuery(captainOrderListQuerySchema)
  @ApiOkResponse({ schema: zodOpenApiSchema(captainOrderListResponseSchema) })
  @ApiBadRequestResponse(apiError('Invalid view'))
  @ApiNotFoundResponse(apiError('The restaurant no longer exists'))
  mine(
    @CurrentActor() actor: Actor,
    @Query(new ZodValidationPipe(captainOrderListQuerySchema)) query: CaptainOrderListQuery,
  ): Promise<CaptainOrderListResponse> {
    return this.service.captainOrders(actor, query);
  }

  @Get('current')
  @Header('Cache-Control', 'no-store')
  @RequirePermissions(Permission.ORDER_READ)
  @ApiOperation({ summary: 'Get the current active order for a table, including its items' })
  @ApiZodQuery(currentOrderQuerySchema)
  @ApiOkResponse({ schema: zodOpenApiSchema(orderSchema) })
  @ApiBadRequestResponse(apiError('Invalid table id'))
  @ApiNotFoundResponse(apiError('No active order for this table in the caller restaurant'))
  current(
    @CurrentActor() actor: Actor,
    @Query(new ZodValidationPipe(currentOrderQuerySchema)) query: CurrentOrderQuery,
  ): Promise<Order> {
    return this.service.current(actor, query.tableId);
  }

  @Post(':orderId/kots')
  @Header('Cache-Control', 'no-store')
  @RequirePermissions(Permission.ORDER_UPDATE)
  @ApiOperation({ summary: "Send an order's unsent items to the kitchen and bar" })
  @ApiBody({ schema: zodOpenApiSchema(fireOrderRequestSchema) })
  @ApiCreatedResponse({ schema: zodOpenApiSchema(fireOrderResponseSchema) })
  @ApiNotFoundResponse(apiError('Order not found in the caller restaurant'))
  @ApiConflictResponse(apiError('Order cannot be sent or has no unsent items'))
  fire(
    @CurrentActor() actor: Actor,
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Body(new ZodValidationPipe(fireOrderRequestSchema)) _input: FireOrderRequest,
  ): Promise<FireOrderResponse> {
    return this.service.fire(actor, orderId);
  }

  @Put(':orderId/serving-groups')
  @Header('Cache-Control', 'no-store')
  @RequirePermissions(Permission.ORDER_UPDATE)
  @ApiOperation({ summary: 'Move dishes between Serve 1st, 2nd and 3rd until they are started' })
  @ApiBody({ schema: zodOpenApiSchema(arrangeServingGroupsRequestSchema) })
  @ApiOkResponse({ schema: zodOpenApiSchema(orderSchema) })
  @ApiBadRequestResponse(apiError('Invalid dishes or groups'))
  @ApiNotFoundResponse(apiError('Order or dish not found in the caller restaurant'))
  @ApiConflictResponse(apiError('Order cannot be changed, or a dish has already been started'))
  arrangeServingGroups(
    @CurrentActor() actor: Actor,
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Body(new ZodValidationPipe(arrangeServingGroupsRequestSchema))
    input: ArrangeServingGroupsRequest,
  ): Promise<Order> {
    return this.service.arrangeServingGroups(actor, orderId, input);
  }

  @Post(':orderId/serving-groups/next')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RequirePermissions(Permission.ORDER_UPDATE)
  @ApiOperation({ summary: 'Start the next waiting serving group' })
  @ApiBody({ schema: zodOpenApiSchema(startNextGroupRequestSchema) })
  @ApiOkResponse({ schema: zodOpenApiSchema(orderSchema) })
  @ApiBadRequestResponse(apiError('Invalid group'))
  @ApiNotFoundResponse(apiError('Order not found in the caller restaurant'))
  @ApiConflictResponse(apiError('The group was already started, or none is waiting'))
  startNextGroup(
    @CurrentActor() actor: Actor,
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Body(new ZodValidationPipe(startNextGroupRequestSchema)) input: StartNextGroupRequest,
  ): Promise<Order> {
    return this.service.startNextGroup(actor, orderId, input);
  }

  @Post(':orderId/items')
  @Header('Cache-Control', 'no-store')
  @RequirePermissions(Permission.ORDER_UPDATE)
  @ApiOperation({ summary: 'Add a separate order line with the current menu price snapshot' })
  @ApiBody({ schema: zodOpenApiSchema(addOrderItemRequestSchema) })
  @ApiCreatedResponse({ schema: zodOpenApiSchema(orderItemMutationResponseSchema) })
  @ApiBadRequestResponse(apiError('Invalid input or unavailable menu item'))
  @ApiNotFoundResponse(apiError('Order or menu item not found in the caller restaurant'))
  @ApiConflictResponse(apiError('Order cannot be changed'))
  addItem(
    @CurrentActor() actor: Actor,
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Body(new ZodValidationPipe(addOrderItemRequestSchema)) input: AddOrderItemRequest,
  ): Promise<OrderItemMutationResponse> {
    return this.items.add(actor, orderId, input);
  }

  @Delete(':orderId/items/:itemId')
  @Header('Cache-Control', 'no-store')
  @RequirePermissions(Permission.ORDER_UPDATE)
  @ApiOperation({ summary: 'Soft-cancel an unsent order line; repeated removal is a no-op' })
  @ApiOkResponse({ schema: zodOpenApiSchema(orderItemMutationResponseSchema) })
  @ApiBadRequestResponse(apiError('Invalid order or item id'))
  @ApiNotFoundResponse(apiError('Order or line not found in the caller restaurant'))
  @ApiConflictResponse(apiError('Order cannot be changed or item has been sent to the kitchen'))
  removeItem(
    @CurrentActor() actor: Actor,
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Param('itemId', ParseUUIDPipe) itemId: string,
  ): Promise<OrderItemMutationResponse> {
    return this.items.remove(actor, orderId, itemId);
  }
  @Patch(':orderId/items/:itemId/quantity')
  @Header('Cache-Control', 'no-store')
  @RequirePermissions(Permission.ORDER_UPDATE)
  @ApiOperation({ summary: 'Set the target quantity of an active, unsent order line' })
  @ApiBody({ schema: zodOpenApiSchema(updateOrderItemQuantityRequestSchema) })
  @ApiOkResponse({ schema: zodOpenApiSchema(orderItemSchema) })
  @ApiBadRequestResponse(apiError('Quantity must be a positive integer'))
  @ApiNotFoundResponse(apiError('Order or item not found in the caller restaurant'))
  @ApiConflictResponse(
    apiError('Order cannot be changed, item is cancelled, or item has been sent'),
  )
  updateQuantity(
    @CurrentActor() actor: Actor,
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Param('itemId', ParseUUIDPipe) itemId: string,
    @Body(new ZodValidationPipe(updateOrderItemQuantityRequestSchema))
    input: UpdateOrderItemQuantityRequest,
  ): Promise<OrderItem> {
    return this.items.updateQuantity(actor, orderId, itemId, input);
  }

  @Patch(':orderId/items/:itemId/instructions')
  @Header('Cache-Control', 'no-store')
  @RequirePermissions(Permission.ORDER_UPDATE)
  @ApiOperation({ summary: 'Set or clear instructions on an active, unsent order line' })
  @ApiBody({ schema: zodOpenApiSchema(updateOrderItemInstructionsRequestSchema) })
  @ApiOkResponse({ schema: zodOpenApiSchema(orderItemSchema) })
  @ApiBadRequestResponse(
    apiError('Instructions must be null or a string of at most 255 characters'),
  )
  @ApiNotFoundResponse(apiError('Order or item not found in the caller restaurant'))
  @ApiConflictResponse(
    apiError('Order cannot be changed, item is cancelled, or item has been sent'),
  )
  updateInstructions(
    @CurrentActor() actor: Actor,
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Param('itemId', ParseUUIDPipe) itemId: string,
    @Body(new ZodValidationPipe(updateOrderItemInstructionsRequestSchema))
    input: UpdateOrderItemInstructionsRequest,
  ): Promise<OrderItem> {
    return this.items.updateInstructions(actor, orderId, itemId, input);
  }
}
