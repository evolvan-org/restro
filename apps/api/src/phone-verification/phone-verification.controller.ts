import { Controller, Get } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { type PhoneVerificationConfig, phoneVerificationConfigSchema } from '@rms/api-contract';

import { zodOpenApiSchema } from '../common/swagger/zod-openapi';
import { PhoneVerificationService } from './phone-verification.service';

/** Public: the register page and guest pages read this before showing a code step. */
@ApiTags('phone-verification')
@Controller('phone-verification')
export class PhoneVerificationController {
  constructor(private readonly service: PhoneVerificationService) {}

  // GET /phone-verification/config
  @Get('config')
  @ApiOperation({ summary: 'Whether phone numbers must be verified with a WhatsApp code' })
  @ApiOkResponse({ schema: zodOpenApiSchema(phoneVerificationConfigSchema) })
  getConfig(): PhoneVerificationConfig {
    return this.service.publicConfig();
  }
}
