import { restaurantSettingsResponseSchema, updatePegPresetsRequestSchema } from '@rms/api-contract';
import { Prisma } from '@rms/db';

import type { Actor } from '../common/auth/authenticated-request';
import type {
  DispatchSettingsRecord,
  RestaurantSettingsRepository,
} from './restaurant-settings.repository';
import { RestaurantSettingsService } from './restaurant-settings.service';

const actor = { restaurantId: 'r1', userId: 'u1' } as Actor;

const record = {
  name: 'Spice Route',
  currency: 'INR',
  timezone: 'Asia/Kolkata',
  gstNumber: null,
  defaultGstRate: new Prisma.Decimal(5),
  liquorVatRate: new Prisma.Decimal(20),
  maxDiscountPercent: new Prisma.Decimal(20),
  serviceChargeEnabled: false,
  serviceChargePercent: new Prisma.Decimal(0),
  address: 'Old free-text address' as string | null,
  addressLine1: null as string | null,
  addressLine2: null as string | null,
  addressDistrict: null as string | null,
  addressStateCode: null as string | null,
  addressPincode: null as string | null,
  targetFoodCostMin: new Prisma.Decimal(30),
  targetFoodCostMax: new Prisma.Decimal(35),
  reservationGraceMinutes: 15,
  turnTargetMinutes: 90,
  cleaningTargetMinutes: 10,
  arrivingSoonMinutes: 15,
  pegPresets: null as Prisma.JsonValue,
};

const floorBoardRecord = {
  turnTargetMinutes: 90,
  cleaningTargetMinutes: 10,
  arrivingSoonMinutes: 15,
  reservationGraceMinutes: 15,
};

const dayClosingRecord = {
  dayClosingCutoffMinute: 240,
  dayClosingVarianceAlert: new Prisma.Decimal(100),
};

function setup() {
  const repository = {
    findById: jest.fn().mockResolvedValue(record),
    findFloorBoardSettings: jest.fn().mockResolvedValue(floorBoardRecord),
    updateFloorBoardSettings: jest.fn((_id: string, settings: typeof floorBoardRecord) =>
      Promise.resolve(settings),
    ),
    findPegPresets: jest
      .fn<Promise<{ pegPresets: Prisma.JsonValue } | null>, [string]>()
      .mockResolvedValue({ pegPresets: null }),
    updatePegPresets: jest.fn((_id: string, pegPresets: number[]) =>
      Promise.resolve({ pegPresets }),
    ),
    findDayClosingSettings: jest.fn().mockResolvedValue(dayClosingRecord),
    updateDayClosingSettings: jest.fn(
      (
        _id: string,
        settings: { dayClosingCutoffMinute: number; dayClosingVarianceAlert: string },
      ): Promise<typeof dayClosingRecord | null> =>
        Promise.resolve({
          dayClosingCutoffMinute: settings.dayClosingCutoffMinute,
          dayClosingVarianceAlert: new Prisma.Decimal(settings.dayClosingVarianceAlert),
        }),
    ),
    findDispatchSettings: jest
      .fn<Promise<DispatchSettingsRecord | null>, [string]>()
      .mockResolvedValue({ dispatchKitchenEnabled: true, dispatchBarEnabled: false }),
    updateDispatchSettings: jest.fn(
      (_id: string, settings: DispatchSettingsRecord): Promise<DispatchSettingsRecord | null> =>
        Promise.resolve(settings),
    ),
    // Like the database: the stored row comes back, with the new grace when one was sent.
    update: jest.fn(
      (
        _id: string,
        details: {
          reservationGraceMinutes?: number;
          liquorVatRate: number;
          serviceChargeEnabled: boolean;
          serviceChargePercent: number;
        },
      ) =>
        Promise.resolve({
          ...record,
          liquorVatRate: new Prisma.Decimal(details.liquorVatRate),
          serviceChargeEnabled: details.serviceChargeEnabled,
          serviceChargePercent: new Prisma.Decimal(details.serviceChargePercent),
          reservationGraceMinutes:
            details.reservationGraceMinutes ?? record.reservationGraceMinutes,
        }),
    ),
  };
  const service = new RestaurantSettingsService(
    repository as unknown as RestaurantSettingsRepository,
  );
  return { service, repository };
}

const input = {
  name: 'Spice Route',
  gstNumber: null,
  defaultGstRate: 5,
  liquorVatRate: 20,
  maxDiscountPercent: 20,
  serviceChargeEnabled: false,
  serviceChargePercent: 0,
};

describe('RestaurantSettingsService address (REST-183)', () => {
  const addressDetails = {
    line1: '14 Linking Road',
    line2: 'Bandra West',
    district: 'Mumbai Suburban',
    stateCode: '27',
    pincode: '400050',
  };
  const columns = {
    address: '14 Linking Road, Bandra West, Mumbai Suburban, Maharashtra 400050',
    addressLine1: '14 Linking Road',
    addressLine2: 'Bandra West',
    addressDistrict: 'Mumbai Suburban',
    addressStateCode: '27',
    addressPincode: '400050',
  };

  it('leaves the address untouched when an update omits it', async () => {
    const { service, repository } = setup();
    const result = await service.update(actor, input);
    const written = Object.keys(repository.update.mock.calls[0]?.[1] ?? {});
    expect(written.filter((key) => key.startsWith('address'))).toEqual([]);
    expect(result).toMatchObject({ address: 'Old free-text address', addressDetails: null });
  });

  it('writes the printed line and every column when the address is sent', async () => {
    const { service, repository } = setup();
    await service.update(actor, { ...input, addressDetails });
    expect(repository.update).toHaveBeenCalledWith('r1', { ...input, ...columns });
  });

  it('returns the structured address without the raw columns', async () => {
    const { service, repository } = setup();
    repository.findById.mockResolvedValueOnce({ ...record, ...columns });
    const result = await service.get(actor);
    expect(result).toMatchObject({ address: columns.address, addressDetails });
    expect(restaurantSettingsResponseSchema.safeParse(result).success).toBe(true);
  });
});

describe('RestaurantSettingsService tax and service charge (REST-133)', () => {
  it('returns the liquor VAT and service charge settings as numbers', async () => {
    const { service } = setup();
    await expect(service.get(actor)).resolves.toMatchObject({
      liquorVatRate: 20,
      serviceChargeEnabled: false,
      serviceChargePercent: 0,
    });
  });

  it('round-trips new liquor VAT and service charge values', async () => {
    const { service, repository } = setup();
    const result = await service.update(actor, {
      ...input,
      liquorVatRate: 18.5,
      serviceChargeEnabled: true,
      serviceChargePercent: 10,
    });
    expect(repository.update).toHaveBeenCalledWith(
      'r1',
      expect.objectContaining({
        liquorVatRate: 18.5,
        serviceChargeEnabled: true,
        serviceChargePercent: 10,
      }),
    );
    expect(result).toMatchObject({
      liquorVatRate: 18.5,
      serviceChargeEnabled: true,
      serviceChargePercent: 10,
    });
  });
});

describe('RestaurantSettingsService late-arrival grace (REST-143)', () => {
  it('returns the grace with the settings', async () => {
    const { service } = setup();
    await expect(service.get(actor)).resolves.toMatchObject({ reservationGraceMinutes: 15 });
  });

  it('saves a new grace for the caller’s restaurant', async () => {
    const { service, repository } = setup();
    const result = await service.update(actor, { ...input, reservationGraceMinutes: 5 });
    expect(repository.update).toHaveBeenCalledWith(
      'r1',
      expect.objectContaining({ reservationGraceMinutes: 5 }),
    );
    expect(result.reservationGraceMinutes).toBe(5);
  });

  it('keeps the stored grace when an update omits it', async () => {
    const { service, repository } = setup();
    const result = await service.update(actor, input);
    expect(repository.update.mock.calls[0]?.[1]).not.toHaveProperty('reservationGraceMinutes');
    expect(result.reservationGraceMinutes).toBe(15);
  });
});

describe('RestaurantSettingsService floor board thresholds (REST-150)', () => {
  it('returns the thresholds with the settings', async () => {
    const { service } = setup();
    await expect(service.get(actor)).resolves.toMatchObject({
      turnTargetMinutes: 90,
      cleaningTargetMinutes: 10,
      arrivingSoonMinutes: 15,
    });
  });

  it('returns the floor board thresholds on their own', async () => {
    const { service, repository } = setup();
    await expect(service.floorBoard(actor)).resolves.toEqual(floorBoardRecord);
    expect(repository.findFloorBoardSettings).toHaveBeenCalledWith('r1');
  });

  it('saves every threshold, the grace included, for the caller’s restaurant', async () => {
    const { service, repository } = setup();
    const next = {
      turnTargetMinutes: 120,
      cleaningTargetMinutes: 5,
      arrivingSoonMinutes: 30,
      reservationGraceMinutes: 20,
    };
    await expect(service.updateFloorBoard(actor, next)).resolves.toEqual(next);
    expect(repository.updateFloorBoardSettings).toHaveBeenCalledWith('r1', next);
  });

  it('reports a missing restaurant as not found', async () => {
    const { service, repository } = setup();
    repository.findFloorBoardSettings.mockResolvedValueOnce(null);
    await expect(service.floorBoard(actor)).rejects.toThrow('Restaurant not found');
  });
});

describe('RestaurantSettingsService day closing (REST-131)', () => {
  it('returns the cutoff and the alert level as a 2-decimal string', async () => {
    const { service, repository } = setup();
    await expect(service.dayClosing(actor)).resolves.toEqual({
      cutoffMinute: 240,
      cashVarianceAlert: '100.00',
    });
    expect(repository.findDayClosingSettings).toHaveBeenCalledWith('r1');
  });

  it('saves the cutoff and alert for the caller’s restaurant', async () => {
    const { service, repository } = setup();
    await expect(
      service.updateDayClosing(actor, { cutoffMinute: 180, cashVarianceAlert: '250.50' }),
    ).resolves.toEqual({ cutoffMinute: 180, cashVarianceAlert: '250.50' });
    expect(repository.updateDayClosingSettings).toHaveBeenCalledWith('r1', {
      dayClosingCutoffMinute: 180,
      dayClosingVarianceAlert: '250.50',
    });
  });

  it('reports a missing restaurant as not found', async () => {
    const { service, repository } = setup();
    repository.findDayClosingSettings.mockResolvedValueOnce(null);
    await expect(service.dayClosing(actor)).rejects.toThrow('Restaurant not found');
    repository.updateDayClosingSettings.mockResolvedValueOnce(null);
    await expect(
      service.updateDayClosing(actor, { cutoffMinute: 0, cashVarianceAlert: '0.00' }),
    ).rejects.toThrow('Restaurant not found');
  });
});

describe('RestaurantSettingsService order dispatch (REST-180)', () => {
  it('returns the switch of each station', async () => {
    const { service, repository } = setup();
    await expect(service.dispatch(actor)).resolves.toEqual({
      kitchenEnabled: true,
      barEnabled: false,
    });
    expect(repository.findDispatchSettings).toHaveBeenCalledWith('r1');
  });

  it('saves both switches for the caller’s restaurant', async () => {
    const { service, repository } = setup();
    await expect(
      service.updateDispatch(actor, { kitchenEnabled: false, barEnabled: true }),
    ).resolves.toEqual({ kitchenEnabled: false, barEnabled: true });
    expect(repository.updateDispatchSettings).toHaveBeenCalledWith('r1', {
      dispatchKitchenEnabled: false,
      dispatchBarEnabled: true,
    });
  });

  it('reports a missing restaurant as not found', async () => {
    const { service, repository } = setup();
    repository.findDispatchSettings.mockResolvedValueOnce(null);
    await expect(service.dispatch(actor)).rejects.toThrow('Restaurant not found');
    repository.updateDispatchSettings.mockResolvedValueOnce(null);
    await expect(
      service.updateDispatch(actor, { kitchenEnabled: true, barEnabled: true }),
    ).rejects.toThrow('Restaurant not found');
  });
});

describe('RestaurantSettingsService peg presets (REST-158)', () => {
  it('returns the 30/60/90 defaults when none are stored', async () => {
    const { service } = setup();
    await expect(service.pegPresets(actor)).resolves.toEqual({ pegPresets: [30, 60, 90] });
    await expect(service.get(actor)).resolves.toMatchObject({ pegPresets: [30, 60, 90] });
  });

  it('returns the stored presets', async () => {
    const { service, repository } = setup();
    repository.findPegPresets.mockResolvedValueOnce({ pegPresets: [45, 90] });
    await expect(service.pegPresets(actor)).resolves.toEqual({ pegPresets: [45, 90] });
  });

  it('falls back to the defaults when the stored value is not valid presets', async () => {
    const { service, repository } = setup();
    repository.findPegPresets.mockResolvedValueOnce({ pegPresets: { bad: true } });
    await expect(service.pegPresets(actor)).resolves.toEqual({ pegPresets: [30, 60, 90] });
  });

  it('saves new presets for the caller’s restaurant', async () => {
    const { service, repository } = setup();
    await expect(service.updatePegPresets(actor, { pegPresets: [30, 45] })).resolves.toEqual({
      pegPresets: [30, 45],
    });
    expect(repository.updatePegPresets).toHaveBeenCalledWith('r1', [30, 45]);
  });

  it('reports a missing restaurant as not found', async () => {
    const { service, repository } = setup();
    repository.findPegPresets.mockResolvedValueOnce(null);
    await expect(service.pegPresets(actor)).rejects.toThrow('Restaurant not found');
  });

  it('rejects duplicate peg sizes', () => {
    expect(updatePegPresetsRequestSchema.safeParse({ pegPresets: [30, 60, 30] }).success).toBe(
      false,
    );
  });

  it('rejects more than six peg sizes', () => {
    const pegPresets = [10, 20, 30, 40, 50, 60, 70];
    expect(updatePegPresetsRequestSchema.safeParse({ pegPresets }).success).toBe(false);
    expect(
      updatePegPresetsRequestSchema.safeParse({ pegPresets: pegPresets.slice(0, 6) }).success,
    ).toBe(true);
  });

  it('rejects an empty list and sizes out of range', () => {
    expect(updatePegPresetsRequestSchema.safeParse({ pegPresets: [] }).success).toBe(false);
    expect(updatePegPresetsRequestSchema.safeParse({ pegPresets: [0] }).success).toBe(false);
    expect(updatePegPresetsRequestSchema.safeParse({ pegPresets: [501] }).success).toBe(false);
  });
});
