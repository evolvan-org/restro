import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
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
  type MoveTableRequest,
  moveTableRequestSchema,
  type MoveTableResponse,
  moveTableResponseSchema,
  type TableMoveOptionsQuery,
  tableMoveOptionsQuerySchema,
  type TableMoveOptionsResponse,
  tableMoveOptionsResponseSchema,
} from '@rms/api-contract';
import { Permission } from '@rms/permissions';
import { RESERVATION_DURATION_MINUTES } from '@rms/shared';

import type { Actor } from '../common/auth/authenticated-request';
import { CurrentActor } from '../common/auth/current-actor.decorator';
import { JwtAuthGuard } from '../common/auth/jwt-auth.guard';
import { PermissionsGuard } from '../common/auth/permissions.guard';
import { RequirePermissions } from '../common/auth/require-permissions.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { apiError, ApiZodQuery, zodOpenApiSchema } from '../common/swagger/zod-openapi';
import { TableMovesService } from './table-moves.service';

const MOVE_RULES =
  'A seated party needs an AVAILABLE table; a booked one only a free window at its time. ' +
  `Both need capacity for the party and no booked/seated reservation within ${RESERVATION_DURATION_MINUTES} minutes. ` +
  'Seated moves carry the reservation, active order (KOTs, bill) and open QR session; the old ' +
  'table becomes NEEDS_CLEANING if an order had items or a guest phone joined, else AVAILABLE, and ' +
  "the new one OCCUPIED. The destination's captain takes over; when it has none the current " +
  "captain stays (and, for a seated party, becomes that table's captain). Requires `reservation:move-table`.";

@ApiTags('table-moves')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PermissionsGuard)
@ApiUnauthorizedResponse(apiError('Authentication failed or the account is inactive'))
@ApiForbiddenResponse(apiError('Missing the `reservation:move-table` permission'))
@Controller()
export class TableMovesController {
  constructor(private readonly service: TableMovesService) {}

  @Get('tables/move-options')
  @Header('Cache-Control', 'no-store')
  @RequirePermissions(Permission.RESERVATION_MOVE_TABLE)
  @ApiOperation({
    summary: 'Tables a party could move to',
    description:
      'Every other active table with section, status, captain and whether it can take the party ' +
      '(with the reason when not). Give the seated table (`fromTableId`) or a reservation. ' +
      MOVE_RULES,
  })
  @ApiZodQuery(tableMoveOptionsQuerySchema)
  @ApiOkResponse({ schema: zodOpenApiSchema(tableMoveOptionsResponseSchema) })
  @ApiBadRequestResponse(apiError('Invalid query'))
  @ApiNotFoundResponse(apiError('No such table or reservation in your restaurant'))
  @ApiConflictResponse(apiError('Nobody is seated there, or the reservation is not active'))
  options(
    @CurrentActor() actor: Actor,
    @Query(new ZodValidationPipe(tableMoveOptionsQuerySchema)) query: TableMoveOptionsQuery,
  ): Promise<TableMoveOptionsResponse> {
    return this.service.options(actor, query);
  }

  @Post('tables/:id/move')
  @HttpCode(200)
  @RequirePermissions(Permission.RESERVATION_MOVE_TABLE)
  @ApiOperation({
    summary: 'Move the party seated at a table to another table',
    description: 'Works with or without a reservation (e.g. a QR-only visit). ' + MOVE_RULES,
  })
  @ApiBody({ schema: zodOpenApiSchema(moveTableRequestSchema) })
  @ApiOkResponse({ schema: zodOpenApiSchema(moveTableResponseSchema) })
  @ApiBadRequestResponse(apiError('Invalid body, same table, inactive or too small a table'))
  @ApiNotFoundResponse(apiError('No such table in your restaurant'))
  @ApiConflictResponse(
    apiError('Nobody is seated there, the table is busy or booked, or it changed meanwhile'),
  )
  moveSeated(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(moveTableRequestSchema)) input: MoveTableRequest,
  ): Promise<MoveTableResponse> {
    return this.service.moveSeated(actor, id, input);
  }

  @Post('reservations/:id/move')
  @HttpCode(200)
  @RequirePermissions(Permission.RESERVATION_MOVE_TABLE)
  @ApiOperation({
    summary: 'Move a booked or seated reservation to another table',
    description: MOVE_RULES,
  })
  @ApiBody({ schema: zodOpenApiSchema(moveTableRequestSchema) })
  @ApiOkResponse({ schema: zodOpenApiSchema(moveTableResponseSchema) })
  @ApiBadRequestResponse(apiError('Invalid body, same table, inactive or too small a table'))
  @ApiNotFoundResponse(apiError('No such reservation or table in your restaurant'))
  @ApiConflictResponse(
    apiError('Not booked/seated, no table yet, the table is busy or booked, or it changed'),
  )
  moveReservation(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(moveTableRequestSchema)) input: MoveTableRequest,
  ): Promise<MoveTableResponse> {
    return this.service.moveReservation(actor, id, input);
  }
}
