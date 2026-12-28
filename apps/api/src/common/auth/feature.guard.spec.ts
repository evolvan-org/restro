import { type ExecutionContext, ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { API_ERROR_CODES } from '@rms/api-contract';
import { Feature } from '@rms/entitlements';

import type { Actor } from './authenticated-request';
import { FeatureGuard } from './feature.guard';
import { RequireFeature } from './require-feature.decorator';

class Ungated {
  handler(): void {}
}

@RequireFeature(Feature.INVENTORY)
class Inventory {
  handler(): void {}

  @RequireFeature(Feature.WASTE, Feature.MARGINS)
  anyOf(): void {}
}

function actor(features: Feature[], overrides: Partial<Actor> = {}): Actor {
  return {
    userId: 'u1',
    restaurantId: 'r1',
    roleId: 'role1',
    role: 'Manager',
    isOwner: false,
    permissions: [],
    emailVerifiedAt: null,
    features,
    subscription: null,
    ...overrides,
  };
}

function contextFor(
  target: { prototype: object },
  method: string,
  caller: Actor | undefined,
): ExecutionContext {
  return {
    getHandler: () => (target.prototype as Record<string, unknown>)[method],
    getClass: () => target,
    switchToHttp: () => ({ getRequest: () => ({ actor: caller }) }),
  } as unknown as ExecutionContext;
}

const guard = new FeatureGuard(new Reflector());

function caught(run: () => unknown): unknown {
  try {
    run();
  } catch (error) {
    return error;
  }
  throw new Error('expected the guard to throw');
}

describe('FeatureGuard', () => {
  it('allows routes without @RequireFeature, even with no features', () => {
    expect(guard.canActivate(contextFor(Ungated, 'handler', actor([])))).toBe(true);
  });

  it('allows a restaurant whose package includes the feature', () => {
    expect(guard.canActivate(contextFor(Inventory, 'handler', actor([Feature.INVENTORY])))).toBe(
      true,
    );
  });

  it('rejects a missing feature with 403 FEATURE_NOT_IN_PLAN', () => {
    const error = caught(() =>
      guard.canActivate(contextFor(Inventory, 'handler', actor([Feature.QR_ORDERING]))),
    );
    expect(error).toBeInstanceOf(ForbiddenException);
    expect((error as ForbiddenException).getResponse()).toMatchObject({
      code: API_ERROR_CODES.FEATURE_NOT_IN_PLAN,
      feature: Feature.INVENTORY,
      message: "Stock and inventory isn't in your plan.",
    });
  });

  it('names the plan in the message when the restaurant has one', () => {
    const silver = actor([], {
      subscription: {
        package: { id: 'p1', key: 'silver', name: 'Silver' },
        status: 'ACTIVE',
        state: 'ACTIVE',
        interval: 'MONTHLY',
        trialEndsAt: null,
        currentPeriodEnd: null,
        complimentary: false,
        pendingPackage: null,
        pendingChangeAt: null,
        autoRenew: false,
        paymentRetrying: false,
        paymentDueBy: null,
        lock: 'NONE',
        locksAt: null,
        fullLockAt: null,
      },
    });
    const error = caught(() => guard.canActivate(contextFor(Inventory, 'handler', silver)));
    expect((error as ForbiddenException).message).toBe(
      "Stock and inventory isn't in your Silver plan.",
    );
  });

  it('uses any-of semantics, with the method decorator overriding the class one', () => {
    expect(guard.canActivate(contextFor(Inventory, 'anyOf', actor([Feature.MARGINS])))).toBe(true);
    // The class-level INVENTORY no longer applies to this handler.
    expect(() =>
      guard.canActivate(contextFor(Inventory, 'anyOf', actor([Feature.INVENTORY]))),
    ).toThrow(ForbiddenException);
  });

  it('rejects a missing actor with 401', () => {
    expect(() => guard.canActivate(contextFor(Inventory, 'handler', undefined))).toThrow(
      UnauthorizedException,
    );
  });

  it('gives the Owner no bypass', () => {
    expect(() =>
      guard.canActivate(contextFor(Inventory, 'handler', actor([], { isOwner: true }))),
    ).toThrow(ForbiddenException);
  });
});
