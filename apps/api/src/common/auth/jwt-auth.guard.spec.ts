import type { ExecutionContext } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { Reflector } from '@nestjs/core';
import jwt from 'jsonwebtoken';

import type { ActorRecord, ActorRepository } from './actor.repository';
import { LAST_ACTIVE_THROTTLE_MS } from './actor.repository';
import { JwtAuthGuard } from './jwt-auth.guard';

const SECRET = 'test-secret';
const USER_ID = '7f8c1a52-3a2b-4c1d-9e0f-1a2b3c4d5e6f';
const RESTAURANT_ID = '0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d';

function actor(lastActiveAt: Date | null): ActorRecord {
  return {
    restaurantId: RESTAURANT_ID,
    roleId: 'role-id',
    status: 'ACTIVE',
    authVersion: 0,
    emailVerifiedAt: null,
    mustChangePassword: false,
    lastSeenAt: new Date(),
    restaurant: { onboardingCompletedAt: new Date('2026-01-01T00:00:00Z'), lastActiveAt },
    role: { name: 'Owner', isOwner: true, permissions: [] },
  } as unknown as ActorRecord;
}

async function authenticate(record: ActorRecord): Promise<jest.Mock> {
  const touchRestaurantActive = jest.fn().mockResolvedValue(undefined);
  const actors = {
    findById: jest.fn().mockResolvedValue(record),
    touchLastSeen: jest.fn().mockResolvedValue(undefined),
    touchRestaurantActive,
  } as unknown as ActorRepository;
  const config = { getOrThrow: () => SECRET } as unknown as ConfigService;
  const reflector = { getAllAndOverride: () => undefined } as unknown as Reflector;
  const token = jwt.sign({ userId: USER_ID, authVersion: 0 }, SECRET, { algorithm: 'HS256' });
  const request = { headers: { authorization: `Bearer ${token}` } };
  const context = {
    switchToHttp: () => ({ getRequest: () => request }),
    getHandler: () => undefined,
    getClass: () => undefined,
  } as unknown as ExecutionContext;

  await new JwtAuthGuard(config, actors, reflector).canActivate(context);
  return touchRestaurantActive;
}

describe('JwtAuthGuard restaurant activity', () => {
  it('records activity when the restaurant has never been active', async () => {
    const touch = await authenticate(actor(null));
    expect(touch).toHaveBeenCalledWith(RESTAURANT_ID, expect.any(Date));
  });

  it('records activity once the throttle window has passed', async () => {
    const touch = await authenticate(actor(new Date(Date.now() - LAST_ACTIVE_THROTTLE_MS - 1)));
    expect(touch).toHaveBeenCalledTimes(1);
  });

  it('skips the write inside the throttle window', async () => {
    const touch = await authenticate(actor(new Date(Date.now() - 60_000)));
    expect(touch).not.toHaveBeenCalled();
  });
});
