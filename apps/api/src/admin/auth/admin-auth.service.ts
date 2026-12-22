import { randomUUID } from 'node:crypto';

import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AdminLoginRequest, AdminLoginResponse } from '@rms/api-contract';
import { compare, hash } from 'bcrypt';

import { BCRYPT_ROUNDS } from '../../common/auth/password';
import { RateLimitService } from '../../common/rate-limit/rate-limit.service';
import { signAdminToken } from './admin-access-token';
import { AdminAuthRepository } from './admin-auth.repository';

const LOGIN_WINDOW_MS = 15 * 60_000;
const LOGIN_LIMIT_PER_IP = 20;
const LOGIN_LIMIT_PER_EMAIL = 10;

@Injectable()
export class AdminAuthService {
  /** Compared against when the email is unknown, so response time doesn't reveal which exist. */
  private decoyHash: Promise<string> | undefined;

  constructor(
    private readonly repository: AdminAuthRepository,
    private readonly rateLimit: RateLimitService,
    private readonly config: ConfigService,
  ) {}

  async login(input: AdminLoginRequest, clientIp: string): Promise<AdminLoginResponse> {
    await this.rateLimit.consume('ADMIN_LOGIN_IP', clientIp, LOGIN_LIMIT_PER_IP, LOGIN_WINDOW_MS);
    await this.rateLimit.consume(
      'ADMIN_LOGIN_EMAIL',
      input.email,
      LOGIN_LIMIT_PER_EMAIL,
      LOGIN_WINDOW_MS,
    );

    const admin = await this.repository.findForLogin(input.email);
    const matches = await compare(input.password, admin?.passwordHash ?? (await this.decoy()));
    if (!admin || !matches || admin.status !== 'ACTIVE') {
      throw new UnauthorizedException('Invalid email or password');
    }

    await this.repository.recordLogin(admin.id, new Date());
    return {
      accessToken: signAdminToken(
        { adminId: admin.id, authVersion: admin.authVersion },
        this.config.getOrThrow<string>('ADMIN_JWT_SECRET'),
      ),
      admin: { id: admin.id, name: admin.name, email: admin.email, role: admin.role },
    };
  }

  private decoy(): Promise<string> {
    this.decoyHash ??= hash(randomUUID(), BCRYPT_ROUNDS);
    return this.decoyHash;
  }
}
