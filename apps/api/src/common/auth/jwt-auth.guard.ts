import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { type AccessLock, API_ERROR_CODES } from '@rms/api-contract';
import { ALL_FEATURES, resolveFeatures } from '@rms/entitlements';
import { Permission } from '@rms/permissions';
import jwt from 'jsonwebtoken';
import { z } from 'zod';

import { errorDiagnostics } from '../logging/error-diagnostics';
import {
  type ActorRecord,
  ActorRepository,
  LAST_ACTIVE_THROTTLE_MS,
  LAST_SEEN_THROTTLE_MS,
} from './actor.repository';
import { ALLOW_DURING_LAPSE_KEY } from './allow-during-lapse.decorator';
import { ALLOW_DURING_SETUP_KEY } from './allow-during-setup.decorator';
import type { AuthenticatedRequest } from './authenticated-request';
import { effectivePermissions, roleCan } from './role-access';
import { toSubscriptionSummary } from './subscription-summary';

const jwtClaimsSchema = z.object({
  userId: z.string().uuid(),
  authVersion: z.number().int().nonnegative().default(0),
});

const READ_METHODS: ReadonlySet<string> = new Set(['GET', 'HEAD', 'OPTIONS']);

@Injectable()
export class JwtAuthGuard implements CanActivate {
  private readonly logger = new Logger(JwtAuthGuard.name);

  constructor(
    private readonly config: ConfigService,
    private readonly actors: ActorRepository,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const authorization = request.headers.authorization;
    if (!authorization?.startsWith('Bearer ')) throw authenticationRequired();

    const token = authorization.slice('Bearer '.length).trim();
    if (!token) throw authenticationRequired();

    const claims = this.verifyClaims(token);
    // Outside the token try/catch on purpose: a database failure must surface as a 5xx through the
    // global filter, not as a 401 that makes the web client log every user out.
    const user = await this.actors.findById(claims.userId);
    if (!user || user.status !== 'ACTIVE' || user.authVersion !== claims.authVersion) {
      throw invalidToken();
    }
    this.assertSetUp(context, user);
    const { subscription, entitlements } = user.restaurant;
    const summary = subscription ? toSubscriptionSummary(subscription, new Date()) : null;
    const setupPending = user.restaurant.onboardingCompletedAt === null;
    // An unfinished setup can only reach setup routes, and has to be able to finish.
    if (!setupPending) this.assertUnlocked(context, request.method, summary?.lock);
    this.recordPresence(claims.userId, user.lastSeenAt);
    this.recordRestaurantActivity(user.restaurantId, user.restaurant.lastActiveAt);

    request.auth = { userId: claims.userId, authVersion: claims.authVersion };
    request.actor = {
      userId: claims.userId,
      restaurantId: user.restaurantId,
      roleId: user.roleId,
      role: user.role.name,
      isOwner: user.role.isOwner,
      permissions: effectivePermissions(user.role),
      emailVerifiedAt: user.emailVerifiedAt,
      // A lapsed subscription keeps its features here; the lock is enforced separately. Setup may
      // use every helper (e.g. scanning the menu) whatever plan was picked: it only reaches setup
      // routes.
      features: setupPending
        ? [...ALL_FEATURES]
        : subscription
          ? resolveFeatures({
              isAllAccess: subscription.package.isAllAccess,
              keys: entitlements.map((entitlement) => entitlement.featureKey),
            })
          : [],
      subscription: summary,
    };
    return true;
  }

  /**
   * Until the restaurant's setup is finished only its owner may hold a working token, and only for
   * setup routes: anything created elsewhere could collide with what finishing setup writes. An
   * account still on its one-time password may only change it.
   */
  private assertSetUp(context: ExecutionContext, user: ActorRecord): void {
    const setupPending = user.restaurant.onboardingCompletedAt === null;
    if (setupPending && !roleCan(user.role, Permission.ONBOARDING_MANAGE)) {
      throw invalidToken();
    }
    if (!setupPending && !user.mustChangePassword) return;

    const allowed = this.reflector.getAllAndOverride<boolean | undefined>(ALLOW_DURING_SETUP_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (allowed) return;

    throw setupPending
      ? new ForbiddenException({
          message: 'Finish setting up your restaurant first.',
          error: 'Forbidden',
          code: API_ERROR_CODES.ONBOARDING_REQUIRED,
        })
      : new ForbiddenException({
          message: 'Change your one-time password to continue.',
          error: 'Forbidden',
          code: API_ERROR_CODES.PASSWORD_CHANGE_REQUIRED,
        });
  }

  /** An ended plan answers 402 to everything, or only to changes during the notice period. */
  private assertUnlocked(
    context: ExecutionContext,
    method: string,
    lock: AccessLock = 'NONE',
  ): void {
    if (lock === 'NONE' || (lock === 'READ_ONLY' && READ_METHODS.has(method))) return;
    const allowed = this.reflector.getAllAndOverride<boolean | undefined>(ALLOW_DURING_LAPSE_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!allowed) throw subscriptionRequired();
  }

  /**
   * Captain availability for QR ordering is "seen recently": refreshed in the background, at most
   * once a minute, and never allowed to fail or slow down the request.
   */
  private recordPresence(userId: string, lastSeenAt: Date | null): void {
    const now = new Date();
    if (lastSeenAt && now.getTime() - lastSeenAt.getTime() < LAST_SEEN_THROTTLE_MS) return;
    this.actors.touchLastSeen(userId, now).catch((error: unknown) => {
      this.logger.warn('Unable to record staff presence', errorDiagnostics(error));
    });
  }

  /** Restaurant "last active" for the Master Admin; same fire-and-forget rules, every 5 minutes. */
  private recordRestaurantActivity(restaurantId: string, lastActiveAt: Date | null): void {
    const now = new Date();
    if (lastActiveAt && now.getTime() - lastActiveAt.getTime() < LAST_ACTIVE_THROTTLE_MS) return;
    this.actors.touchRestaurantActive(restaurantId, now).catch((error: unknown) => {
      this.logger.warn('Unable to record restaurant activity', errorDiagnostics(error));
    });
  }

  private verifyClaims(token: string): z.infer<typeof jwtClaimsSchema> {
    const secret = this.config.getOrThrow<string>('JWT_SECRET');
    try {
      return jwtClaimsSchema.parse(jwt.verify(token, secret, { algorithms: ['HS256'] }));
    } catch (error) {
      // Covers TokenExpiredError and NotBeforeError, which extend JsonWebTokenError.
      if (error instanceof jwt.JsonWebTokenError || error instanceof z.ZodError) {
        throw invalidToken();
      }
      throw error;
    }
  }
}

/** 402 for a restaurant whose plan has lapsed. */
export function subscriptionRequired(
  message = 'Your plan has expired. Renew to continue.',
): HttpException {
  return new HttpException(
    { message, error: 'Payment Required', code: API_ERROR_CODES.SUBSCRIPTION_REQUIRED },
    HttpStatus.PAYMENT_REQUIRED,
  );
}

function authenticationRequired(): UnauthorizedException {
  return new UnauthorizedException('Authentication is required');
}

function invalidToken(): UnauthorizedException {
  return new UnauthorizedException('Invalid or expired access token');
}
