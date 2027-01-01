import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { type AdminRefundListResponse, adminRefundListResponseSchema } from '@rms/api-contract';

import { apiError, zodOpenApiSchema } from '../../common/swagger/zod-openapi';
import { AdminJwtGuard } from '../auth/admin-jwt.guard';
import type { AdminActor } from '../auth/admin-request';
import { AdminRoleGuard } from '../auth/admin-role.guard';
import { CurrentAdmin } from '../auth/current-admin.decorator';
import { RequireAdminRole } from '../auth/require-admin-role.decorator';
import { AdminRefundsService } from './admin-refunds.service';

@ApiTags('admin')
@ApiBearerAuth()
@UseGuards(AdminJwtGuard, AdminRoleGuard)
@ApiUnauthorizedResponse(apiError('Admin authentication failed'))
@Controller('admin/refunds')
export class AdminRefundsController {
  constructor(private readonly service: AdminRefundsService) {}

  @Get()
  @ApiOperation({ summary: 'List plan payments that are due a refund, oldest first' })
  @ApiOkResponse({
    description: 'Refunds',
    schema: zodOpenApiSchema(adminRefundListResponseSchema),
  })
  list(): Promise<AdminRefundListResponse> {
    return this.service.list();
  }

  @Post(':id/refunded')
  @HttpCode(HttpStatus.OK)
  @RequireAdminRole('SUPER_ADMIN')
  @ApiOperation({
    summary: 'Mark a payment as refunded',
    description:
      'Only records it: send the money from the Razorpay dashboard first. Returns what is still due. Requires SUPER_ADMIN.',
  })
  @ApiOkResponse({
    description: 'Remaining refunds',
    schema: zodOpenApiSchema(adminRefundListResponseSchema),
  })
  @ApiForbiddenResponse(apiError('The admin account is read-only'))
  @ApiNotFoundResponse(apiError('Payment not found'))
  @ApiConflictResponse(apiError('Not due a refund, or already marked'))
  markRefunded(
    @CurrentAdmin() admin: AdminActor,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<AdminRefundListResponse> {
    return this.service.markRefunded(admin, id);
  }
}
