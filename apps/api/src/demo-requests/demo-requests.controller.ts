import { Body, Controller, Post, Req } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiCreatedResponse,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import {
  type DemoRequest,
  type DemoRequestResponse,
  demoRequestResponseSchema,
  demoRequestSchema,
} from '@rms/api-contract';
import type { Request } from 'express';

import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { apiError, zodOpenApiSchema } from '../common/swagger/zod-openapi';
import { DemoRequestsService } from './demo-requests.service';

/** Public: no guards. Abuse is bounded by a per-IP rate limit and a honeypot field. */
@ApiTags('demo requests')
@Controller('demo-requests')
export class DemoRequestsController {
  constructor(private readonly service: DemoRequestsService) {}

  @Post()
  @ApiOperation({ summary: 'Submit a "Book a demo" request from the public site' })
  @ApiBody({ schema: zodOpenApiSchema(demoRequestSchema) })
  @ApiCreatedResponse({ schema: zodOpenApiSchema(demoRequestResponseSchema) })
  @ApiBadRequestResponse(apiError('Missing or malformed demo request details'))
  @ApiResponse({ status: 429, ...apiError('Too many demo requests from this address') })
  submit(
    @Body(new ZodValidationPipe(demoRequestSchema)) body: DemoRequest,
    @Req() request: Request,
  ): Promise<DemoRequestResponse> {
    return this.service.submit(body, request.ip ?? request.socket.remoteAddress ?? 'unknown');
  }
}
