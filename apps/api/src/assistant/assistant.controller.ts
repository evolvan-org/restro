import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Res,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiBody,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import {
  type AssistantBoard,
  assistantBoardSchema,
  type AssistantChatRequest,
  assistantChatRequestSchema,
  type AssistantThread,
  type AssistantThreadList,
  assistantThreadListSchema,
  assistantThreadSchema,
  type AssistantUsage,
  assistantUsageSchema,
} from '@rms/api-contract';
import { Feature } from '@rms/entitlements';
import { Permission } from '@rms/permissions';
import type { Response } from 'express';

import type { Actor } from '../common/auth/authenticated-request';
import { CurrentActor } from '../common/auth/current-actor.decorator';
import { FeatureGuard } from '../common/auth/feature.guard';
import { JwtAuthGuard } from '../common/auth/jwt-auth.guard';
import { PermissionsGuard } from '../common/auth/permissions.guard';
import { RequireFeature } from '../common/auth/require-feature.decorator';
import { RequirePermissions } from '../common/auth/require-permissions.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { apiError, zodOpenApiSchema } from '../common/swagger/zod-openapi';
import { AssistantService } from './assistant.service';

@ApiTags('assistant')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PermissionsGuard, FeatureGuard)
@RequirePermissions(Permission.ASSISTANT_USE)
@ApiUnauthorizedResponse(apiError('Authentication failed or the account is inactive'))
@ApiForbiddenResponse(apiError('Missing assistant:use'))
@RequireFeature(Feature.AI_ASSISTANT)
@Controller('assistant')
export class AssistantController {
  constructor(private readonly assistant: AssistantService) {}

  @Post('chat')
  @ApiOperation({
    summary: 'Ask Chotu a question',
    description:
      'Responds with an AI SDK UI message stream (SSE). Read-only: Chotu only calls tools the caller has permission for.',
  })
  @ApiBody({ schema: zodOpenApiSchema(assistantChatRequestSchema) })
  @ApiOkResponse({ description: 'UI message stream' })
  @ApiBadRequestResponse(apiError('Invalid question'))
  @ApiNotFoundResponse(apiError("The thread isn't the caller's"))
  @ApiTooManyRequestsResponse(apiError("Today's question limit is used up (AI_QUOTA_EXCEEDED)"))
  @ApiServiceUnavailableResponse(apiError('Chotu is not configured (AI_UNAVAILABLE)'))
  async chat(
    @CurrentActor() actor: Actor,
    @Body(new ZodValidationPipe(assistantChatRequestSchema)) body: AssistantChatRequest,
    @Res() res: Response,
  ): Promise<void> {
    await this.assistant.chat(actor, body, res);
  }

  @Get('threads')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: "The caller's newest 50 chats" })
  @ApiOkResponse({ schema: zodOpenApiSchema(assistantThreadListSchema) })
  threads(@CurrentActor() actor: Actor): Promise<AssistantThreadList> {
    return this.assistant.listThreads(actor);
  }

  @Get('threads/:id')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'One of the caller’s chats with its messages and canvas board' })
  @ApiOkResponse({ schema: zodOpenApiSchema(assistantThreadSchema) })
  @ApiNotFoundResponse(apiError("The thread isn't the caller's"))
  thread(
    @CurrentActor() actor: Actor,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<AssistantThread> {
    return this.assistant.getThread(actor, id);
  }

  @Put('threads/:id/board')
  @HttpCode(204)
  @ApiOperation({ summary: 'Save the canvas board (card order and pins)' })
  @ApiBody({ schema: zodOpenApiSchema(assistantBoardSchema) })
  @ApiNoContentResponse({ description: 'Saved' })
  @ApiBadRequestResponse(apiError('A board item is not an answer in this chat'))
  @ApiNotFoundResponse(apiError("The thread isn't the caller's"))
  async board(
    @CurrentActor() actor: Actor,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body(new ZodValidationPipe(assistantBoardSchema)) board: AssistantBoard,
  ): Promise<void> {
    await this.assistant.saveBoard(actor, id, board);
  }

  @Get('usage')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: "Today's question count, the limit and whether Chotu is available" })
  @ApiOkResponse({ schema: zodOpenApiSchema(assistantUsageSchema) })
  usage(@CurrentActor() actor: Actor): Promise<AssistantUsage> {
    return this.assistant.usageSummary(actor);
  }
}
