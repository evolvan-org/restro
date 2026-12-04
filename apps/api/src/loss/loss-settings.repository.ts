import { Injectable } from '@nestjs/common';
import { Prisma } from '@rms/db';

import { PrismaService } from '../common/database/prisma.service';

const settingsSelect = {
  lossTolerancePct: true,
  lossCriticalPct: true,
  lossCriticalMinAmount: true,
  stockCountBlindDefault: true,
  flagRepeatedVoids: true,
  flagLargeDiscountPct: true,
} satisfies Prisma.RestaurantSelect;

const periodSelect = {
  id: true,
  name: true,
  startMinute: true,
  endMinute: true,
  sortOrder: true,
} satisfies Prisma.ServicePeriodSelect;

export type LossSettingsRecord = Prisma.RestaurantGetPayload<{ select: typeof settingsSelect }>;
export type ServicePeriodRecord = Prisma.ServicePeriodGetPayload<{ select: typeof periodSelect }>;

@Injectable()
export class LossSettingsRepository {
  constructor(private readonly prisma: PrismaService) {}

  settings(restaurantId: string): Promise<LossSettingsRecord> {
    return this.prisma.restaurant.findUniqueOrThrow({
      where: { id: restaurantId },
      select: settingsSelect,
    });
  }

  updateSettings(
    restaurantId: string,
    data: Prisma.RestaurantUpdateInput,
  ): Promise<LossSettingsRecord> {
    return this.prisma.restaurant.update({
      where: { id: restaurantId },
      data,
      select: settingsSelect,
    });
  }

  periods(restaurantId: string): Promise<ServicePeriodRecord[]> {
    return this.prisma.servicePeriod.findMany({
      where: { restaurantId },
      select: periodSelect,
      orderBy: [{ sortOrder: 'asc' }, { startMinute: 'asc' }],
    });
  }

  async createPeriod(
    restaurantId: string,
    data: { name: string; startMinute: number; endMinute: number },
  ): Promise<ServicePeriodRecord> {
    const last = await this.prisma.servicePeriod.aggregate({
      where: { restaurantId },
      _max: { sortOrder: true },
    });
    return this.prisma.servicePeriod.create({
      data: { ...data, restaurantId, sortOrder: (last._max.sortOrder ?? -1) + 1 },
      select: periodSelect,
    });
  }

  findPeriod(restaurantId: string, id: string): Promise<ServicePeriodRecord | null> {
    return this.prisma.servicePeriod.findFirst({
      where: { id, restaurantId },
      select: periodSelect,
    });
  }

  updatePeriod(
    restaurantId: string,
    id: string,
    data: { name?: string; startMinute?: number; endMinute?: number },
  ): Promise<ServicePeriodRecord> {
    return this.prisma.servicePeriod.update({
      where: { id, restaurantId },
      data,
      select: periodSelect,
    });
  }

  async deletePeriod(restaurantId: string, id: string): Promise<boolean> {
    const { count } = await this.prisma.servicePeriod.deleteMany({ where: { id, restaurantId } });
    return count > 0;
  }
}
