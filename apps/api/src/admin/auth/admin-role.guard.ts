import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { PlatformAdminRoleValue } from '@rms/api-contract';

import type { AdminRequest } from './admin-request';
import { REQUIRED_ADMIN_ROLE_KEY } from './require-admin-role.decorator';

/** Runs after `AdminJwtGuard`. Routes without `@RequireAdminRole` are open to every admin. */
@Injectable()
export class AdminRoleGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<PlatformAdminRoleValue | undefined>(
      REQUIRED_ADMIN_ROLE_KEY,
      [context.getHandler(), context.getClass()],
    );
    const admin = context.switchToHttp().getRequest<Partial<AdminRequest>>().admin;
    if (!admin) throw new UnauthorizedException('Authentication is required');
    if (required === 'SUPER_ADMIN' && admin.role !== 'SUPER_ADMIN') {
      throw new ForbiddenException('Your admin account is read-only');
    }
    return true;
  }
}
