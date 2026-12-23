import type { ExecutionContext } from '@nestjs/common';
import { HttpException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { API_ERROR_CODES } from '@rms/api-contract';
import jwt from 'jsonwebtoken';

import type { ActorRecord, ActorRepository } from './actor.repository';
import { LAST_ACTIVE_THROTTLE_MS } from './actor.repository';
import { AllowDuringLapse } from './allow-during-lapse.decorator';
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

describe('JwtAuthGuard plan lock', () => {
  const PAST = new Date('2026-01-01T00:00:00Z');
  const FUTURE = new Date('2099-01-01T00:00:00Z');

  @AllowDuringLapse()
  class Allowed {}
  class Regular {}

  async function call(
    method: string,
    terms: {
      status: string;
      trialEndsAt?: Date;
      currentPeriodEnd?: Date;
      graceUntil?: Date;
      fullLockAt?: Date;
    },
    { controller = Regular, setUp = true }: { controller?: object; setUp?: boolean } = {},
  ): Promise<unknown> {
    const record = actor(new Date());
    Object.assign(record.restaurant, {
      ...(!setUp && { onboardingCompletedAt: null }),
      entitlements: [],
      subscription: {
        interval: null,
        trialEndsAt: null,
        currentPeriodEnd: null,
        graceUntil: null,
        fullLockAt: null,
        restaurant: { timezone: 'Asia/Kolkata', dayClosingCutoffMinute: 240 },
        pendingChangeAt: null,
        pendingPackage: null,
        package: { id: 'p', key: 'gold', name: 'Gold', isAllAccess: false },
        ...terms,
      },
    });
    const actors = { findById: () => Promise.resolve(record) } as unknown as ActorRepository;
    const config = { getOrThrow: () => SECRET } as unknown as ConfigService;
    const reflector = setUp
      ? new Reflector()
      : ({
          getAllAndOverride: (key: string) => key === 'allowDuringSetup',
        } as unknown as Reflector);
    const token = jwt.sign({ userId: USER_ID, authVersion: 0 }, SECRET, { algorithm: 'HS256' });
    const request = { method, headers: { authorization: `Bearer ${token}` } };
    const context = {
      switchToHttp: () => ({ getRequest: () => request }),
      getHandler: () => () => undefined,
      getClass: () => controller,
    } as unknown as ExecutionContext;
    return new JwtAuthGuard(config, actors, reflector)
      .canActivate(context)
      .catch((error: unknown) => error);
  }

  const lapsed = { status: 'ACTIVE', currentPeriodEnd: PAST };

  it.each(['GET', 'POST', 'PUT', 'PATCH', 'DELETE'])(
    'answers a lapsed %s with 402',
    async (method) => {
      const error = (await call(method, lapsed)) as HttpException;
      expect(error).toBeInstanceOf(HttpException);
      expect(error.getStatus()).toBe(402);
      expect(error.getResponse()).toMatchObject({ code: API_ERROR_CODES.SUBSCRIPTION_REQUIRED });
    },
  );

  it('still refuses changes in the notice period', async () => {
    const error = await call('POST', { ...lapsed, fullLockAt: FUTURE });
    expect(error).toBeInstanceOf(HttpException);
  });

  it('locks an ended trial too', async () => {
    const error = await call('POST', { status: 'TRIALING', trialEndsAt: PAST });
    expect(error).toBeInstanceOf(HttpException);
  });

  it.each([
    ['a read in the notice period', 'GET', { ...lapsed, fullLockAt: FUTURE }, {}],
    ['a lapsed read on an allowed route', 'GET', lapsed, { controller: Allowed }],
    ['a lapsed write on an allowed route', 'POST', lapsed, { controller: Allowed }],
    ['a lapsed write while setup is unfinished', 'POST', lapsed, { setUp: false }],
    ['a trial write', 'POST', { status: 'TRIALING', trialEndsAt: FUTURE }, {}],
    ['a paid write', 'POST', { status: 'ACTIVE', currentPeriodEnd: FUTURE }, {}],
    ['a write while auto-debit retries', 'POST', { ...lapsed, graceUntil: FUTURE }, {}],
    ['a complimentary write', 'POST', { status: 'COMPLIMENTARY' }, {}],
  ])('allows %s', async (_name, method, terms, options) => {
    await expect(call(method, terms, options)).resolves.toBe(true);
  });
});
