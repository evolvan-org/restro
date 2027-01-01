import { UnauthorizedException } from '@nestjs/common';

import { RateLimitService } from '../../common/rate-limit/rate-limit.service';
import type { ProfileRecord, ProfileRepository } from './profile.repository';
import { ProfileService } from './profile.service';

const GOLD_ID = '3c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e6f';

function record(overrides: Partial<ProfileRecord> = {}): ProfileRecord {
  return {
    id: '7b0c2f3e-1d4a-4e5b-9c6d-0a1b2c3d4e5f',
    restaurantId: 'r1',
    name: 'Asha',
    email: 'asha@example.com',
    phone: null,
    status: 'ACTIVE',
    emailVerifiedAt: null,
    mustChangePassword: false,
    approvalPinHash: null,
    tourCompletedAt: null,
    restaurant: {
      onboardingCompletedAt: new Date('2026-12-16T09:00:00.000Z'),
      subscription: {
        status: 'ACTIVE',
        interval: 'MONTHLY',
        trialEndsAt: null,
        currentPeriodEnd: new Date('2099-01-01T00:00:00.000Z'),
        graceUntil: null,
        fullLockAt: null,
        restaurant: { timezone: 'Asia/Kolkata', dayClosingCutoffMinute: 240 },
        pendingChangeAt: null,
        package: { id: GOLD_ID, key: 'gold', name: 'Gold', isAllAccess: false },
        pendingPackage: null,
      },
      entitlements: [{ featureKey: 'inventory' }, { featureKey: 'retired-module' }],
    },
    role: { name: 'Captain', isOwner: false, permissions: [{ permissionKey: 'order:read' }] },
    ...overrides,
  } as ProfileRecord;
}

function setup(...records: ProfileRecord[]) {
  const findById = jest.fn();
  for (const next of records) findById.mockResolvedValueOnce(next);
  const repository = { findById, markTourCompleted: jest.fn(), updateById: jest.fn() };
  const service = new ProfileService(
    repository as unknown as ProfileRepository,
    {} as unknown as RateLimitService,
  );
  return { service, repository };
}

describe('ProfileService.getProfile', () => {
  it("returns the restaurant's entitled features and subscription summary", async () => {
    const { service } = setup(record());
    await expect(service.getProfile('u1')).resolves.toMatchObject({
      features: ['inventory'],
      subscription: {
        package: { id: GOLD_ID, key: 'gold', name: 'Gold' },
        status: 'ACTIVE',
        state: 'ACTIVE',
        complimentary: false,
        currentPeriodEnd: '2099-01-01T00:00:00.000Z',
      },
    });
  });

  it('has no plan until one is picked in setup', async () => {
    const restaurant = { ...record().restaurant, subscription: null, entitlements: [] };
    const { service } = setup(
      record({ restaurant: { ...restaurant, onboardingCompletedAt: null } }),
      record({ restaurant: { ...restaurant, onboardingCompletedAt: new Date() } }),
    );
    await expect(service.getProfile('u1')).resolves.toMatchObject({
      onboarding: 'PENDING',
      features: [],
      subscription: null,
    });
    await expect(service.getProfile('u1')).rejects.toThrow('has no subscription');
  });

  it('gives an all-access package every catalog feature', async () => {
    const base = record();
    const sub = base.restaurant.subscription!;
    const { service } = setup(
      record({
        restaurant: {
          ...base.restaurant,
          subscription: {
            ...sub,
            status: 'COMPLIMENTARY',
            package: { ...sub.package, key: 'diamond', name: 'Diamond', isAllAccess: true },
          },
          entitlements: [],
        },
      }),
    );
    const profile = await service.getProfile('u1');
    expect(profile.features).toContain('loss-detective');
    expect(profile.subscription).toMatchObject({ complimentary: true, state: 'ACTIVE' });
  });

  it('reports a tour not yet taken as null', async () => {
    const { service } = setup(record());
    await expect(service.getProfile('u1')).resolves.toMatchObject({ tourCompletedAt: null });
  });

  it('reports when the tour was finished as an ISO time', async () => {
    const { service } = setup(record({ tourCompletedAt: new Date('2026-12-16T10:30:00.000Z') }));
    await expect(service.getProfile('u1')).resolves.toMatchObject({
      tourCompletedAt: '2026-12-16T10:30:00.000Z',
    });
  });
});

describe('ProfileService.completeTour', () => {
  it('marks the tour done and returns the refreshed profile', async () => {
    const done = new Date('2026-12-16T10:30:00.000Z');
    const { service, repository } = setup(record(), record({ tourCompletedAt: done }));

    await expect(service.completeTour('u1')).resolves.toMatchObject({
      tourCompletedAt: done.toISOString(),
    });
    expect(repository.markTourCompleted).toHaveBeenCalledWith('u1');
  });

  it('refuses an inactive account without touching the tour', async () => {
    const { service, repository } = setup(record({ status: 'INACTIVE' }));

    await expect(service.completeTour('u1')).rejects.toBeInstanceOf(UnauthorizedException);
    expect(repository.markTourCompleted).not.toHaveBeenCalled();
  });
});

describe('ProfileService.updateProfile phone verification (REST-185)', () => {
  const verified = '+919812345678';

  async function savedWith(phone: string | null) {
    const { service, repository } = setup(record({ phone: verified }));
    repository.updateById.mockResolvedValue(record({ phone }));
    await service.updateProfile('u1', { name: 'Asha', phone });
    return repository.updateById.mock.calls[0]?.[1];
  }

  it.each(['+919999999999', null])(
    'drops the verification when the phone becomes %s',
    async (p) => {
      expect(await savedWith(p)).toEqual({ name: 'Asha', phone: p, phoneVerifiedAt: null });
    },
  );

  it('keeps the verification when only the name changes', async () => {
    expect(await savedWith(verified)).toEqual({ name: 'Asha', phone: verified });
  });
});
