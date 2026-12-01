import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type {
  CreateWasteReasonRequest,
  UpdateWastePolicyRequest,
  UpdateWasteReasonRequest,
  WastePolicy,
  WasteReason,
  WasteReasonListQuery,
} from '@rms/api-contract';

import type { Actor } from '../common/auth/authenticated-request';
import { WasteRepository } from './waste.repository';
import { toReason } from './waste.service';

/** Settings → Waste policy and Waste reasons (`waste:settings`). */
@Injectable()
export class WasteSettingsService {
  constructor(private readonly repository: WasteRepository) {}

  async policy(actor: Actor): Promise<WastePolicy> {
    const row = await this.repository.policy(actor.restaurantId);
    return {
      dailyThresholdPct: row.wasteDailyThresholdPct.toFixed(2),
      singleEntryLimit: row.wasteSingleEntryLimit.toFixed(2),
    };
  }

  async updatePolicy(actor: Actor, input: UpdateWastePolicyRequest): Promise<WastePolicy> {
    const row = await this.repository.updatePolicy(
      actor.restaurantId,
      input.dailyThresholdPct,
      input.singleEntryLimit,
    );
    return {
      dailyThresholdPct: row.wasteDailyThresholdPct.toFixed(2),
      singleEntryLimit: row.wasteSingleEntryLimit.toFixed(2),
    };
  }

  async reasons(actor: Actor, query: WasteReasonListQuery): Promise<WasteReason[]> {
    return (await this.repository.reasons(actor.restaurantId, query.activeOnly)).map(toReason);
  }

  async createReason(actor: Actor, input: CreateWasteReasonRequest): Promise<WasteReason> {
    if (await this.repository.reasonByName(actor.restaurantId, input.name))
      throw new ConflictException('A reason with this name already exists');
    return toReason(await this.repository.createReason(actor.restaurantId, input));
  }

  async updateReason(
    actor: Actor,
    id: string,
    input: UpdateWasteReasonRequest,
  ): Promise<WasteReason> {
    const reason = await this.repository.reason(actor.restaurantId, id);
    if (!reason) throw new NotFoundException('Waste reason not found');
    if (input.name !== undefined) {
      const duplicate = await this.repository.reasonByName(actor.restaurantId, input.name);
      if (duplicate && duplicate.id !== id)
        throw new ConflictException('A reason with this name already exists');
    }
    if (
      input.isActive === false &&
      reason.isActive &&
      (await this.repository.activeReasonCount(actor.restaurantId)) <= 1
    ) {
      throw new BadRequestException('Keep at least one reason enabled');
    }
    return toReason(await this.repository.updateReason(actor.restaurantId, id, input));
  }
}
