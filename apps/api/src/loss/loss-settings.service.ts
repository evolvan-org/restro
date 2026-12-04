import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type {
  CreateServicePeriodRequest,
  LossSettings,
  ServicePeriod,
  UpdateLossSettingsRequest,
  UpdateServicePeriodRequest,
} from '@rms/api-contract';
import { Prisma } from '@rms/db';

import type { Actor } from '../common/auth/authenticated-request';
import { type LossSettingsRecord, LossSettingsRepository } from './loss-settings.repository';

function toSettings(record: LossSettingsRecord): LossSettings {
  return {
    tolerancePct: record.lossTolerancePct.toFixed(2),
    criticalPct: record.lossCriticalPct.toFixed(2),
    criticalMinAmount: record.lossCriticalMinAmount.toFixed(2),
    blindCountDefault: record.stockCountBlindDefault,
    flagRepeatedVoids: record.flagRepeatedVoids,
    flagLargeDiscountPct: record.flagLargeDiscountPct.toFixed(2),
  };
}

/** Loss Detective settings and the restaurant's service periods (REST-94). */
@Injectable()
export class LossSettingsService {
  constructor(private readonly repository: LossSettingsRepository) {}

  async settings(actor: Actor): Promise<LossSettings> {
    return toSettings(await this.repository.settings(actor.restaurantId));
  }

  async updateSettings(actor: Actor, input: UpdateLossSettingsRequest): Promise<LossSettings> {
    const current = await this.repository.settings(actor.restaurantId);
    const tolerance = Number(input.tolerancePct ?? current.lossTolerancePct);
    const critical = Number(input.criticalPct ?? current.lossCriticalPct);
    if (critical <= tolerance) {
      throw new BadRequestException('Critical must be above the tolerance');
    }
    return toSettings(
      await this.repository.updateSettings(actor.restaurantId, {
        ...(input.tolerancePct !== undefined && { lossTolerancePct: input.tolerancePct }),
        ...(input.criticalPct !== undefined && { lossCriticalPct: input.criticalPct }),
        ...(input.criticalMinAmount !== undefined && {
          lossCriticalMinAmount: input.criticalMinAmount,
        }),
        ...(input.blindCountDefault !== undefined && {
          stockCountBlindDefault: input.blindCountDefault,
        }),
        ...(input.flagRepeatedVoids !== undefined && {
          flagRepeatedVoids: input.flagRepeatedVoids,
        }),
        ...(input.flagLargeDiscountPct !== undefined && {
          flagLargeDiscountPct: input.flagLargeDiscountPct,
        }),
      }),
    );
  }

  periods(actor: Actor): Promise<ServicePeriod[]> {
    return this.repository.periods(actor.restaurantId);
  }

  async createPeriod(actor: Actor, input: CreateServicePeriodRequest): Promise<ServicePeriod> {
    try {
      return await this.repository.createPeriod(actor.restaurantId, input);
    } catch (error) {
      throw this.duplicate(error);
    }
  }

  async updatePeriod(
    actor: Actor,
    id: string,
    input: UpdateServicePeriodRequest,
  ): Promise<ServicePeriod> {
    const current = await this.repository.findPeriod(actor.restaurantId, id);
    if (!current) throw new NotFoundException('Service period not found');
    const start = input.startMinute ?? current.startMinute;
    const end = input.endMinute ?? current.endMinute;
    if (start === end || start >= 1440) {
      throw new BadRequestException('Start and end must differ, and start before midnight');
    }
    try {
      return await this.repository.updatePeriod(actor.restaurantId, id, input);
    } catch (error) {
      throw this.duplicate(error);
    }
  }

  async deletePeriod(actor: Actor, id: string): Promise<void> {
    if (!(await this.repository.deletePeriod(actor.restaurantId, id))) {
      throw new NotFoundException('Service period not found');
    }
  }

  private duplicate(error: unknown): unknown {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      return new ConflictException('A service period with this name already exists');
    }
    return error;
  }
}
