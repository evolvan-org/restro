import { Injectable } from '@nestjs/common';
import { Prisma } from '@rms/db';

import { PrismaService } from '../common/database/prisma.service';

const restaurantSettingsSelect = {
  name: true,
  currency: true,
  timezone: true,
  gstNumber: true,
  defaultGstRate: true,
  liquorVatRate: true,
  maxDiscountPercent: true,
  serviceChargeEnabled: true,
  serviceChargePercent: true,
  address: true,
  addressLine1: true,
  addressLine2: true,
  addressDistrict: true,
  addressStateCode: true,
  addressPincode: true,
  targetFoodCostMin: true,
  targetFoodCostMax: true,
  reservationGraceMinutes: true,
  turnTargetMinutes: true,
  cleaningTargetMinutes: true,
  arrivingSoonMinutes: true,
  pegPresets: true,
} satisfies Prisma.RestaurantSelect;

const floorBoardSettingsSelect = {
  turnTargetMinutes: true,
  cleaningTargetMinutes: true,
  arrivingSoonMinutes: true,
  reservationGraceMinutes: true,
} satisfies Prisma.RestaurantSelect;

const pegPresetsSelect = { pegPresets: true } satisfies Prisma.RestaurantSelect;

export type PegPresetsRecord = Prisma.RestaurantGetPayload<{ select: typeof pegPresetsSelect }>;

const dayClosingSettingsSelect = {
  dayClosingCutoffMinute: true,
  dayClosingVarianceAlert: true,
} satisfies Prisma.RestaurantSelect;

const dispatchSettingsSelect = {
  dispatchKitchenEnabled: true,
  dispatchBarEnabled: true,
} satisfies Prisma.RestaurantSelect;

export type DispatchSettingsRecord = Prisma.RestaurantGetPayload<{
  select: typeof dispatchSettingsSelect;
}>;

export type DayClosingSettingsRecord = Prisma.RestaurantGetPayload<{
  select: typeof dayClosingSettingsSelect;
}>;

export type FloorBoardSettingsRecord = Prisma.RestaurantGetPayload<{
  select: typeof floorBoardSettingsSelect;
}>;

export type RestaurantSettingsRecord = Prisma.RestaurantGetPayload<{
  select: typeof restaurantSettingsSelect;
}>;

export type RestaurantSettingsDetails = {
  name: string;
  gstNumber: string | null;
  defaultGstRate: number;
  liquorVatRate: number;
  maxDiscountPercent: number;
  serviceChargeEnabled: boolean;
  serviceChargePercent: number;
  address?: string;
  addressLine1?: string;
  addressLine2?: string | null;
  addressDistrict?: string;
  addressStateCode?: string;
  addressPincode?: string;
  targetFoodCostMin?: number;
  targetFoodCostMax?: number;
  reservationGraceMinutes?: number;
};

@Injectable()
export class RestaurantSettingsRepository {
  constructor(private readonly prisma: PrismaService) {}

  findLogo(
    restaurantId: string,
  ): Promise<{ mimeType: string | null; data: Uint8Array | null } | null> {
    return this.prisma.restaurantLogo.findUnique({
      where: { restaurantId },
      select: { mimeType: true, data: true },
    });
  }

  async saveLogo(
    restaurantId: string,
    mimeType: string | null,
    data: Uint8Array<ArrayBuffer> | null,
  ): Promise<void> {
    await this.prisma.restaurantLogo.upsert({
      where: { restaurantId },
      create: { restaurantId, mimeType, data },
      update: { mimeType, data },
    });
  }

  findById(restaurantId: string): Promise<RestaurantSettingsRecord | null> {
    return this.prisma.restaurant.findUnique({
      where: { id: restaurantId },
      select: restaurantSettingsSelect,
    });
  }

  findFloorBoardSettings(restaurantId: string): Promise<FloorBoardSettingsRecord | null> {
    return this.prisma.restaurant.findUnique({
      where: { id: restaurantId },
      select: floorBoardSettingsSelect,
    });
  }

  async updateFloorBoardSettings(
    restaurantId: string,
    settings: FloorBoardSettingsRecord,
  ): Promise<FloorBoardSettingsRecord | null> {
    try {
      return await this.prisma.restaurant.update({
        where: { id: restaurantId },
        data: settings,
        select: floorBoardSettingsSelect,
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
        return null;
      }
      throw error;
    }
  }

  findPegPresets(restaurantId: string): Promise<PegPresetsRecord | null> {
    return this.prisma.restaurant.findUnique({
      where: { id: restaurantId },
      select: pegPresetsSelect,
    });
  }

  async updatePegPresets(
    restaurantId: string,
    pegPresets: number[],
  ): Promise<PegPresetsRecord | null> {
    try {
      return await this.prisma.restaurant.update({
        where: { id: restaurantId },
        data: { pegPresets },
        select: pegPresetsSelect,
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
        return null;
      }
      throw error;
    }
  }

  findDayClosingSettings(restaurantId: string): Promise<DayClosingSettingsRecord | null> {
    return this.prisma.restaurant.findUnique({
      where: { id: restaurantId },
      select: dayClosingSettingsSelect,
    });
  }

  async updateDayClosingSettings(
    restaurantId: string,
    settings: { dayClosingCutoffMinute: number; dayClosingVarianceAlert: string },
  ): Promise<DayClosingSettingsRecord | null> {
    try {
      return await this.prisma.restaurant.update({
        where: { id: restaurantId },
        data: settings,
        select: dayClosingSettingsSelect,
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
        return null;
      }
      throw error;
    }
  }

  findDispatchSettings(restaurantId: string): Promise<DispatchSettingsRecord | null> {
    return this.prisma.restaurant.findUnique({
      where: { id: restaurantId },
      select: dispatchSettingsSelect,
    });
  }

  async updateDispatchSettings(
    restaurantId: string,
    settings: DispatchSettingsRecord,
  ): Promise<DispatchSettingsRecord | null> {
    try {
      return await this.prisma.restaurant.update({
        where: { id: restaurantId },
        data: settings,
        select: dispatchSettingsSelect,
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
        return null;
      }
      throw error;
    }
  }

  async update(
    restaurantId: string,
    details: RestaurantSettingsDetails,
  ): Promise<RestaurantSettingsRecord | null> {
    try {
      return await this.prisma.restaurant.update({
        where: { id: restaurantId },
        data: details,
        select: restaurantSettingsSelect,
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
        return null;
      }
      throw error;
    }
  }
}
