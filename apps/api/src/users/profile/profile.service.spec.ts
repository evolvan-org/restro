import { UnauthorizedException } from '@nestjs/common';

import { RateLimitService } from '../../common/rate-limit/rate-limit.service';
import type { ProfileRecord, ProfileRepository } from './profile.repository';
import { ProfileService } from './profile.service';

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
    restaurant: { onboardingCompletedAt: new Date('2026-12-16T09:00:00.000Z') },
    role: { name: 'Captain', isOwner: false, permissions: [{ permissionKey: 'order:read' }] },
    ...overrides,
  } as ProfileRecord;
}

function setup(...records: ProfileRecord[]) {
  const findById = jest.fn();
  for (const next of records) findById.mockResolvedValueOnce(next);
  const repository = { findById, markTourCompleted: jest.fn() };
  const service = new ProfileService(
    repository as unknown as ProfileRepository,
    {} as unknown as RateLimitService,
  );
  return { service, repository };
}

describe('ProfileService.getProfile', () => {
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
