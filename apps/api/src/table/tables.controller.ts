import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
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
  type AssignTableCaptainRequest,
  assignTableCaptainRequestSchema,
  type AssignTableCaptainResponse,
  assignTableCaptainResponseSchema,
  type AssignTablesCaptainRequest,
  assignTablesCaptainRequestSchema,
  type AssignTablesCaptainResponse,
  assignTablesCaptainResponseSchema,
  type CaptainOptionsResponse,
  captainOptionsResponseSchema,
  type CreateTableRequest,
  createTableRequestSchema,
  type CreateTableResponse,
  createTableResponseSchema,
  type MergeTablesRequest,
  mergeTablesRequestSchema,
  type MergeTablesResponse,
  mergeTablesResponseSchema,
  type RestaurantTable,
  restaurantTableSchema,
  type TableBoardQuery,
  tableBoardQuerySchema,
  type TableBoardResponse,
  tableBoardResponseSchema,
  type TableLifecycleStatusListResponse,
  tableLifecycleStatusListResponseSchema,
  type TableListQuery,
  tableListQuerySchema,
  type TableListResponse,
  tableListResponseSchema,
  type TableOptionsResponse,
  tableOptionsResponseSchema,
  type TransitionTableStatusRequest,
  transitionTableStatusRequestSchema,
  type TransitionTableStatusResponse,
  transitionTableStatusResponseSchema,
  type UnmergeTablesResponse,
  unmergeTablesResponseSchema,
  type UpdateTableActiveRequest,
  updateTableActiveRequestSchema,
  type UpdateTableActiveResponse,
  updateTableActiveResponseSchema,
  type UpdateTableRequest,
  updateTableRequestSchema,
  type UpdateTableResponse,
  updateTableResponseSchema,
} from '@rms/api-contract';
import { Permission } from '@rms/permissions';

import type { Actor } from '../common/auth/authenticated-request';
import { CurrentActor } from '../common/auth/current-actor.decorator';
import { JwtAuthGuard } from '../common/auth/jwt-auth.guard';
import { PermissionsGuard } from '../common/auth/permissions.guard';
import { RequirePermissions } from '../common/auth/require-permissions.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { apiError, ApiZodQuery, zodOpenApiSchema } from '../common/swagger/zod-openapi';
import { TablesService } from './tables.service';

@ApiTags('tables')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PermissionsGuard)
@ApiUnauthorizedResponse(apiError('Authentication failed or the account is inactive'))
@ApiForbiddenResponse(apiError('Missing permission'))
@Controller()
export class TablesController {
  constructor(private readonly tablesService: TablesService) {}

  @Get('tables/board')
  @Header('Cache-Control', 'no-store')
  @RequirePermissions(Permission.FLOOR_READ)
  @ApiOperation({
    summary: "Get every active table on the caller's floor board",
    description:
      'Captains receive their assigned tables and may opt in to unassigned members of their active merged groups.',
  })
  @ApiZodQuery(tableBoardQuerySchema)
  @ApiOkResponse({ schema: zodOpenApiSchema(tableBoardResponseSchema) })
  @ApiBadRequestResponse(apiError('Invalid board query'))
  board(
    @CurrentActor() actor: Actor,
    @Query(new ZodValidationPipe(tableBoardQuerySchema)) query: TableBoardQuery,
  ): Promise<TableBoardResponse> {
    return this.tablesService.board(actor, query.includeUnassignedMergeMembers === 'true');
  }

  @Get('tables')
  @RequirePermissions(Permission.FLOOR_READ)
  @ApiOperation({
    summary: 'List restaurant tables',
    description:
      'Tables in the restaurant, searchable by table number and filterable by section, status and active state. Requires `floor:read`.',
  })
  @ApiZodQuery(tableListQuerySchema)
  @ApiOkResponse({
    description: 'A page of restaurant tables',
    schema: zodOpenApiSchema(tableListResponseSchema),
  })
  @ApiBadRequestResponse(apiError('Invalid query parameters'))
  list(
    @CurrentActor() actor: Actor,
    @Query(new ZodValidationPipe(tableListQuerySchema)) query: TableListQuery,
  ): Promise<TableListResponse> {
    return this.tablesService.list(actor, query);
  }

  @Get('tables/options')
  @RequirePermissions(Permission.FLOOR_READ)
  @ApiOperation({
    summary: 'List table form options',
    description:
      'Active dining sections and table statuses for the restaurant. Requires `floor:read`.',
  })
  @ApiOkResponse({
    description: 'Table form options',
    schema: zodOpenApiSchema(tableOptionsResponseSchema),
  })
  options(@CurrentActor() actor: Actor): Promise<TableOptionsResponse> {
    return this.tablesService.options(actor);
  }

  @Get('tables/captains')
  @RequirePermissions(Permission.TABLE_ASSIGN_CAPTAIN)
  @ApiOperation({
    summary: 'List eligible captains',
    description:
      "Active users in the caller's restaurant whose role holds `table:be-captain`. Requires `table:assign-captain`.",
  })
  @ApiOkResponse({
    description: 'Eligible captains',
    schema: zodOpenApiSchema(captainOptionsResponseSchema),
  })
  listCaptains(@CurrentActor() actor: Actor): Promise<CaptainOptionsResponse> {
    return this.tablesService.listCaptains(actor);
  }

  @Get('table-statuses')
  @RequirePermissions(Permission.FLOOR_READ)
  @ApiOperation({
    summary: 'List selectable table statuses',
    description:
      "Lists all active default and custom statuses for the caller's restaurant in display order. Requires `floor:read`.",
  })
  @ApiOkResponse({
    description: 'Active default and custom table statuses',
    schema: zodOpenApiSchema(tableLifecycleStatusListResponseSchema),
  })
  listLifecycleStatuses(@CurrentActor() actor: Actor): Promise<TableLifecycleStatusListResponse> {
    return this.tablesService.listLifecycleStatuses(actor);
  }

  @Get('table/:id')
  @RequirePermissions(Permission.FLOOR_READ)
  @ApiOperation({
    summary: 'Get a restaurant table',
    description: 'Returns a single table in the restaurant. Requires `floor:read`.',
  })
  @ApiOkResponse({
    description: 'The requested table',
    schema: zodOpenApiSchema(restaurantTableSchema),
  })
  @ApiBadRequestResponse(apiError('Invalid table id'))
  @ApiNotFoundResponse(apiError('No table with this id in your restaurant'))
  get(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<RestaurantTable> {
    return this.tablesService.get(actor, id);
  }

  @Post('tables')
  @RequirePermissions(Permission.RESTAURANT_WRITE)
  @ApiOperation({
    summary: 'Create a restaurant table',
    description:
      'Creates a table in the restaurant with a unique table number, capacity, section and status. Requires `restaurant:write`.',
  })
  @ApiBody({ schema: zodOpenApiSchema(createTableRequestSchema) })
  @ApiCreatedResponse({
    description: 'The created table',
    schema: zodOpenApiSchema(createTableResponseSchema),
  })
  @ApiBadRequestResponse(apiError('Invalid data, section or status'))
  @ApiConflictResponse(
    apiError(
      'The table number is already in use in this section, or the destination section is inactive',
    ),
  )
  create(
    @CurrentActor() actor: Actor,
    @Body(new ZodValidationPipe(createTableRequestSchema)) input: CreateTableRequest,
  ): Promise<CreateTableResponse> {
    return this.tablesService.create(actor, input);
  }

  @Patch('table/:id')
  @RequirePermissions(Permission.RESTAURANT_WRITE)
  @ApiOperation({
    summary: 'Update a restaurant table',
    description: 'Updates table number, capacity or section. Requires `restaurant:write`.',
  })
  @ApiBody({ schema: zodOpenApiSchema(updateTableRequestSchema) })
  @ApiOkResponse({
    description: 'The updated table',
    schema: zodOpenApiSchema(updateTableResponseSchema),
  })
  @ApiBadRequestResponse(apiError('Invalid data or section'))
  @ApiNotFoundResponse(apiError('No table with this id in your restaurant'))
  @ApiConflictResponse(
    apiError(
      'The table number is already in use in this section, or the destination section is inactive',
    ),
  )
  update(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(updateTableRequestSchema)) input: UpdateTableRequest,
  ): Promise<UpdateTableResponse> {
    return this.tablesService.update(actor, id, input);
  }

  @Patch('table/:id/active')
  @RequirePermissions(Permission.RESTAURANT_WRITE)
  @ApiOperation({
    summary: 'Activate or deactivate a restaurant table',
    description:
      'Soft-deletes or restores a table: tables are never hard-deleted, so deactivating keeps it (and its reservation and order history) while hiding it from future use. Requires `restaurant:write`.',
  })
  @ApiBody({ schema: zodOpenApiSchema(updateTableActiveRequestSchema) })
  @ApiOkResponse({
    description: 'The updated table',
    schema: zodOpenApiSchema(updateTableActiveResponseSchema),
  })
  @ApiBadRequestResponse(apiError('Invalid active state'))
  @ApiNotFoundResponse(apiError('No table with this id in your restaurant'))
  @ApiConflictResponse(
    apiError(
      'Active service or assigned bookings prevent deactivation; activation requires an active section',
    ),
  )
  updateActiveState(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(updateTableActiveRequestSchema)) input: UpdateTableActiveRequest,
  ): Promise<UpdateTableActiveResponse> {
    return this.tablesService.updateActiveState(actor, id, input);
  }

  @Patch('tables/captain')
  @RequirePermissions(Permission.TABLE_ASSIGN_CAPTAIN)
  @ApiOperation({
    summary: 'Assign, change or clear captains on many tables',
    description:
      "Each table changes only if its current captain still equals expectedCaptainUserId; others are skipped and returned as conflicts. Applied tables (and their upcoming BOOKED reservations) change in one transaction. Every captain must be an active user of the same restaurant whose role holds `table:be-captain`, and every table must belong to the caller's restaurant. Requires `table:assign-captain`.",
  })
  @ApiBody({ schema: zodOpenApiSchema(assignTablesCaptainRequestSchema) })
  @ApiOkResponse({
    description: 'Updated tables and skipped (conflicting) tables, with embedded captains',
    schema: zodOpenApiSchema(assignTablesCaptainResponseSchema),
  })
  @ApiBadRequestResponse(
    apiError('Invalid body, duplicate tables, inactive, other-restaurant or ineligible user'),
  )
  @ApiNotFoundResponse(apiError('A table or captain does not exist in your restaurant'))
  assignCaptains(
    @CurrentActor() actor: Actor,
    @Body(new ZodValidationPipe(assignTablesCaptainRequestSchema))
    input: AssignTablesCaptainRequest,
  ): Promise<AssignTablesCaptainResponse> {
    return this.tablesService.assignCaptains(actor, input);
  }

  @Patch('tables/:id/captain')
  @RequirePermissions(Permission.TABLE_ASSIGN_CAPTAIN)
  @ApiOperation({
    summary: 'Assign, change or clear a table captain',
    description:
      'Sets captainUserId on a table; null clears it. The captain must be an active user of the same restaurant whose role holds `table:be-captain`. Requires `table:assign-captain`.',
  })
  @ApiBody({ schema: zodOpenApiSchema(assignTableCaptainRequestSchema) })
  @ApiOkResponse({
    description: 'The updated table with its embedded captain (null when unassigned)',
    schema: zodOpenApiSchema(assignTableCaptainResponseSchema),
  })
  @ApiBadRequestResponse(
    apiError('Invalid id or body, inactive, other-restaurant or ineligible user'),
  )
  @ApiNotFoundResponse(apiError('The table or captain does not exist'))
  assignCaptain(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(assignTableCaptainRequestSchema))
    input: AssignTableCaptainRequest,
  ): Promise<AssignTableCaptainResponse> {
    return this.tablesService.assignCaptain(actor, id, input);
  }

  @Patch('tables/:id/status')
  @RequirePermissions(Permission.TABLE_UPDATE_STATUS)
  @ApiOperation({
    summary: 'Change a table status',
    description:
      'Assigns any active default or custom status in the restaurant and audits the transition. Cleaning to available needs no reason. Use guest intake to reserve or occupy an available table. Requires `table:update-status`. Captains can only change assigned tables.',
  })
  @ApiBody({ schema: zodOpenApiSchema(transitionTableStatusRequestSchema) })
  @ApiOkResponse({
    description: 'The table with its updated status',
    schema: zodOpenApiSchema(transitionTableStatusResponseSchema),
  })
  @ApiBadRequestResponse(apiError('Invalid table id, status code, or status change reason'))
  @ApiForbiddenResponse(
    apiError('Missing permission or the table is assigned outside the captain’s scope'),
  )
  @ApiNotFoundResponse(apiError('The table or target status does not exist'))
  @ApiConflictResponse(apiError('The table status changed concurrently'))
  transitionStatus(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(transitionTableStatusRequestSchema))
    input: TransitionTableStatusRequest,
  ): Promise<TransitionTableStatusResponse> {
    return this.tablesService.transitionStatus(actor, id, input);
  }

  @Post('tables/:id/merge')
  @RequirePermissions(Permission.TABLE_UPDATE_STATUS)
  @ApiOperation({
    summary: 'Merge tables into a group',
    description:
      'Links Available tables from the same section to the primary table in the path, with no booking within 90 minutes. An Available primary keeps the group Available ("Merge only"); an Occupied primary shares its order and bill with the added tables, which become Occupied ("Add table"). Requires `table:update-status`.',
  })
  @ApiBody({ schema: zodOpenApiSchema(mergeTablesRequestSchema) })
  @ApiCreatedResponse({
    description: 'Every table of the merged group, primary first',
    schema: zodOpenApiSchema(mergeTablesResponseSchema),
  })
  @ApiBadRequestResponse(apiError('Invalid ids, inactive tables or tables in another section'))
  @ApiNotFoundResponse(apiError('The primary table does not exist'))
  @ApiConflictResponse(
    apiError('A table is not Available, already merged, or reserved within 90 minutes'),
  )
  merge(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(mergeTablesRequestSchema))
    input: MergeTablesRequest,
  ): Promise<MergeTablesResponse> {
    return this.tablesService.merge(actor, id, input);
  }

  @Delete('tables/:id/merge')
  @RequirePermissions(Permission.TABLE_UPDATE_STATUS)
  @ApiOperation({
    summary: 'Unmerge tables',
    description:
      'With the primary table id, dissolves the whole group; with a linked table id, detaches only that table. The party stays on the primary. Refused while the group has an open order. Requires `table:update-status`.',
  })
  @ApiOkResponse({
    description: 'Every table that was in the group, as it is now',
    schema: zodOpenApiSchema(unmergeTablesResponseSchema),
  })
  @ApiNotFoundResponse(apiError('The table does not exist'))
  @ApiConflictResponse(apiError('The table is not merged, or an order is open on the group'))
  unmerge(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<UnmergeTablesResponse> {
    return this.tablesService.unmerge(actor, id);
  }
}
