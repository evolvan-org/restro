import { Reflector } from '@nestjs/core';
import { Permission } from '@rms/permissions';

import type { Actor } from '../common/auth/authenticated-request';
import { REQUIRED_PERMISSIONS_KEY } from '../common/auth/require-permissions.decorator';
import { OnboardingController } from './onboarding.controller';
import type { OnboardingRepository, SetupProgressRecord } from './onboarding.repository';
import { OnboardingService } from './onboarding.service';

const actor = { userId: 'u1', restaurantId: 'r1' } as Actor;

function progress(overrides: Partial<SetupProgressRecord> = {}): SetupProgressRecord {
  return {
    hasDetails: false,
    tables: 0,
    menuItems: 0,
    stockItems: 0,
    teamMembers: 0,
    missingRecipes: 0,
    reservations: 0,
    orders: 0,
    kots: 0,
    paidBills: 0,
    ...overrides,
  };
}

function setup(record: SetupProgressRecord) {
  const repository = { setupProgress: jest.fn().mockResolvedValue(record) };
  const unused = {} as never;
  const service = new OnboardingService(
    repository as unknown as OnboardingRepository,
    unused,
    unused,
    unused,
    unused,
    unused,
    unused,
  );
  return { service, repository };
}

describe('OnboardingService.checklist', () => {
  it('reports nothing done for a fresh restaurant', async () => {
    const { service, repository } = setup(progress());

    await expect(service.checklist(actor)).resolves.toEqual({
      details: false,
      floor: false,
      menu: false,
      inventory: false,
      team: false,
      missingRecipeCount: 0,
      firstReservation: false,
      firstOrder: false,
      firstKot: false,
      firstPaidBill: false,
    });
    expect(repository.setupProgress).toHaveBeenCalledWith('r1');
  });

  it('ticks off each first-service milestone once it has happened', async () => {
    const { service } = setup(progress({ reservations: 3, orders: 1, kots: 2, paidBills: 1 }));

    await expect(service.checklist(actor)).resolves.toMatchObject({
      firstReservation: true,
      firstOrder: true,
      firstKot: true,
      firstPaidBill: true,
    });
  });

  it('keeps the first-service milestones independent of each other', async () => {
    const { service } = setup(progress({ orders: 1 }));

    await expect(service.checklist(actor)).resolves.toMatchObject({
      firstReservation: false,
      firstOrder: true,
      firstKot: false,
      firstPaidBill: false,
    });
  });
});

describe('GET /onboarding/checklist access', () => {
  it('needs no permission, overriding the controller-wide onboarding:manage', () => {
    const reflector = new Reflector();
    const proto = OnboardingController.prototype as unknown as Record<string, () => unknown>;
    const required = reflector.getAllAndOverride<Permission[] | undefined>(
      REQUIRED_PERMISSIONS_KEY,
      [proto.checklist as () => unknown, OnboardingController],
    );
    expect(required).toEqual([]);
    expect(reflector.get<Permission[]>(REQUIRED_PERMISSIONS_KEY, OnboardingController)).toEqual([
      Permission.ONBOARDING_MANAGE,
    ]);
  });
});
