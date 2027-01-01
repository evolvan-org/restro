import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { verifyAdminToken } from './admin-access-token';
import { AdminAuthRepository } from './admin-auth.repository';
import type { AdminRequest } from './admin-request';

/**
 * Authenticates `/admin` routes. Admin tokens have their own secret and audience, so a restaurant
 * token never passes here and an admin token never passes `JwtAuthGuard`.
 */
@Injectable()
export class AdminJwtGuard implements CanActivate {
  constructor(
    private readonly config: ConfigService,
    private readonly repository: AdminAuthRepository,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AdminRequest>();
    const authorization = request.headers.authorization;
    const token = authorization?.startsWith('Bearer ')
      ? authorization.slice('Bearer '.length).trim()
      : '';
    if (!token) throw new UnauthorizedException('Authentication is required');

    const claims = verifyAdminToken(token, this.config.getOrThrow<string>('ADMIN_JWT_SECRET'));
    if (!claims) throw invalidToken();

    const admin = await this.repository.findById(claims.adminId);
    if (!admin || admin.status !== 'ACTIVE' || admin.authVersion !== claims.authVersion) {
      throw invalidToken();
    }
    request.admin = { id: admin.id, name: admin.name, email: admin.email, role: admin.role };
    return true;
  }
}

function invalidToken(): UnauthorizedException {
  return new UnauthorizedException('Invalid or expired access token');
}
