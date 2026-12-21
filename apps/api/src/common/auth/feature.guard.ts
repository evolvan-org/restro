import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { API_ERROR_CODES } from '@rms/api-contract';
import { type Feature, FEATURE_META } from '@rms/entitlements';

import type { AuthorizedRequest } from './authenticated-request';
import { REQUIRED_FEATURE_KEY } from './require-feature.decorator';

/**
 * Rejects calls to modules outside the restaurant's package (`@RequireFeature(...)`, any-of).
 * Owners get no bypass: a role doesn't buy a plan.
 * Must run after `JwtAuthGuard`: `@UseGuards(JwtAuthGuard, PermissionsGuard, FeatureGuard)`.
 */
@Injectable()
export class FeatureGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const required =
      this.reflector.getAllAndOverride<Feature[] | undefined>(REQUIRED_FEATURE_KEY, [
        context.getHandler(),
        context.getClass(),
      ]) ?? [];
    if (!required.length) return true;

    const actor = context.switchToHttp().getRequest<AuthorizedRequest>().actor;
    if (!actor) {
      throw new UnauthorizedException('Authentication is required');
    }

    if (required.some((feature) => actor.features.includes(feature))) return true;
    throw featureNotInPlan(required[0] as Feature, actor.subscription?.package.name ?? null);
  }
}

/** 403 `FEATURE_NOT_IN_PLAN`, worded as in the design ("{Module} isn't in your {Plan} plan"). */
export function featureNotInPlan(feature: Feature, planName: string | null): ForbiddenException {
  const plan = planName ? `your ${planName} plan` : 'your plan';
  return new ForbiddenException({
    message: `${FEATURE_META[feature].label} isn't in ${plan}.`,
    error: 'Forbidden',
    code: API_ERROR_CODES.FEATURE_NOT_IN_PLAN,
    feature,
  });
}
