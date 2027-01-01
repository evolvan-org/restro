import 'reflect-metadata';

import { type ExecutionContext, ForbiddenException, UnauthorizedException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { hash } from 'bcrypt';
import jwt from 'jsonwebtoken';

import { signAccessToken } from '../../auth/access-token';
import type { ActorRepository } from '../../common/auth/actor.repository';
import { JwtAuthGuard } from '../../common/auth/jwt-auth.guard';
import type { RateLimitService } from '../../common/rate-limit/rate-limit.service';
import { AdminPackagesController } from '../packages/admin-packages.controller';
import { AdminRestaurantsController } from '../restaurants/admin-restaurants.controller';
import { AdminSubscriptionsController } from '../subscriptions/admin-subscriptions.controller';
import { signAdminToken } from './admin-access-token';
import type { AdminAuthRepository, AdminLoginRecord } from './admin-auth.repository';
import { AdminAuthService } from './admin-auth.service';
import { AdminJwtGuard } from './admin-jwt.guard';
import { AdminRoleGuard } from './admin-role.guard';

const ADMIN_ID = '11111111-1111-4111-8111-111111111111';
const USER_ID = '22222222-2222-4222-8222-222222222222';
const SECRETS = { JWT_SECRET: 'restaurant-secret', ADMIN_JWT_SECRET: 'admin-secret-'.repeat(3) };
const PASSWORD = 'correct horse battery';

function config(secrets: Record<string, string> = SECRETS): ConfigService {
  return { getOrThrow: (key: string) => secrets[key] } as unknown as ConfigService;
}

function context(request: object, controller: object = class {}, handler = (): void => undefined) {
  return {
    switchToHttp: () => ({ getRequest: () => request }),
    getHandler: () => handler,
    getClass: () => controller,
  } as unknown as ExecutionContext;
}

const bearer = (token: string) => ({ headers: { authorization: `Bearer ${token}` } });

let passwordHash: string;
beforeAll(async () => {
  passwordHash = await hash(PASSWORD, 4);
});

function adminRecord(overrides: Partial<AdminLoginRecord> = {}): AdminLoginRecord {
  return {
    id: ADMIN_ID,
    name: 'Asha K',
    email: 'asha@restro.test',
    role: 'SUPER_ADMIN',
    status: 'ACTIVE',
    authVersion: 0,
    passwordHash,
    ...overrides,
  };
}

function loginSetup(found: AdminLoginRecord | null) {
  const repository = {
    findForLogin: jest.fn().mockResolvedValue(found),
    recordLogin: jest.fn().mockResolvedValue(undefined),
  };
  const rateLimit = { consume: jest.fn().mockResolvedValue(undefined) };
  const service = new AdminAuthService(
    repository as unknown as AdminAuthRepository,
    rateLimit as unknown as RateLimitService,
    config(),
  );
  return { repository, rateLimit, service };
}

function adminGuard(found: AdminLoginRecord | null, secrets = SECRETS): AdminJwtGuard {
  return new AdminJwtGuard(config(secrets), {
    findById: jest.fn().mockResolvedValue(found),
  } as unknown as AdminAuthRepository);
}

describe('AdminAuthService', () => {
  const credentials = { email: 'asha@restro.test', password: PASSWORD };

  it('signs in and records the login', async () => {
    const { service, repository } = loginSetup(adminRecord());
    const result = await service.login(credentials, '1.2.3.4');
    expect(result.admin).toEqual({
      id: ADMIN_ID,
      name: 'Asha K',
      email: 'asha@restro.test',
      role: 'SUPER_ADMIN',
    });
    expect(repository.recordLogin).toHaveBeenCalledWith(ADMIN_ID, expect.any(Date));
    await expect(
      adminGuard(adminRecord()).canActivate(context(bearer(result.accessToken))),
    ).resolves.toBe(true);
  });

  it('gives the same error for a wrong password, an unknown email and a disabled admin', async () => {
    const attempts = [
      () => loginSetup(adminRecord()).service.login({ ...credentials, password: 'wrong' }, 'ip'),
      () => loginSetup(null).service.login(credentials, 'ip'),
      () => loginSetup(adminRecord({ status: 'DISABLED' })).service.login(credentials, 'ip'),
    ];
    for (const attempt of attempts) {
      await expect(attempt()).rejects.toEqual(
        new UnauthorizedException('Invalid email or password'),
      );
    }
  });

  it('is rate limited before the password is checked', async () => {
    const { service, rateLimit, repository } = loginSetup(adminRecord());
    rateLimit.consume.mockRejectedValue(new Error('Too many requests'));
    await expect(service.login(credentials, 'ip')).rejects.toThrow('Too many requests');
    expect(repository.findForLogin).not.toHaveBeenCalled();
  });
});

describe('admin and restaurant tokens', () => {
  const restaurantClaims = {
    userId: USER_ID,
    restaurantId: USER_ID,
    roleId: USER_ID,
    authVersion: 0,
  };

  it('refuses a restaurant token on admin routes, even if the secrets were the same', async () => {
    const token = signAccessToken(restaurantClaims, SECRETS.JWT_SECRET);
    for (const secrets of [SECRETS, { ...SECRETS, ADMIN_JWT_SECRET: SECRETS.JWT_SECRET }]) {
      await expect(
        adminGuard(adminRecord(), secrets).canActivate(context(bearer(token))),
      ).rejects.toBeInstanceOf(UnauthorizedException);
    }
  });

  it('refuses an admin token on restaurant routes, even if the secrets were the same', async () => {
    const actors = { findById: jest.fn() };
    const token = signAdminToken({ adminId: ADMIN_ID, authVersion: 0 }, SECRETS.ADMIN_JWT_SECRET);
    for (const secrets of [SECRETS, { JWT_SECRET: SECRETS.ADMIN_JWT_SECRET }]) {
      const guard = new JwtAuthGuard(
        config(secrets),
        actors as unknown as ActorRepository,
        new Reflector(),
      );
      await expect(guard.canActivate(context(bearer(token)))).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
    }
    expect(actors.findById).not.toHaveBeenCalled();
  });

  it('refuses a missing, wrong-audience or outdated token, and a disabled admin', async () => {
    const claims = { adminId: ADMIN_ID, authVersion: 0 };
    const valid = signAdminToken(claims, SECRETS.ADMIN_JWT_SECRET);
    const otherAudience = jwt.sign(claims, SECRETS.ADMIN_JWT_SECRET, { audience: 'web' });
    const cases: [AdminLoginRecord | null, object][] = [
      [adminRecord(), { headers: {} }],
      [adminRecord(), bearer(otherAudience)],
      [adminRecord({ authVersion: 1 }), bearer(valid)],
      [adminRecord({ status: 'DISABLED' }), bearer(valid)],
      [null, bearer(valid)],
    ];
    for (const [found, request] of cases) {
      await expect(adminGuard(found).canActivate(context(request))).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
    }
  });
});

describe('AdminRoleGuard', () => {
  const guard = new AdminRoleGuard(new Reflector());
  const routes = [
    AdminRestaurantsController,
    AdminPackagesController,
    AdminSubscriptionsController,
  ].flatMap((controller) =>
    Object.getOwnPropertyNames(controller.prototype)
      .filter((name) => name !== 'constructor')
      .map((name) => {
        const handler = (controller.prototype as unknown as Record<string, () => void>)[name]!;
        // Nest's RequestMethod.GET is 0.
        const isRead = Reflect.getMetadata('method', handler) === 0;
        return { route: `${controller.name}.${name}`, controller, handler, isRead };
      }),
  );

  it.each(routes)('$route: SUPPORT can only read', ({ controller, handler, isRead }) => {
    expect(Reflect.getMetadata('__guards__', controller)).toEqual([AdminJwtGuard, AdminRoleGuard]);
    const as = (role: string) => () =>
      guard.canActivate(context({ admin: { role } }, controller, handler));

    expect(as('SUPER_ADMIN')()).toBe(true);
    if (isRead) expect(as('SUPPORT')()).toBe(true);
    else expect(as('SUPPORT')).toThrow(ForbiddenException);
  });
});
