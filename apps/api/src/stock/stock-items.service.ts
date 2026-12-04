import { Injectable } from '@nestjs/common';
import type { StockItem } from '@rms/api-contract';

import type { Actor } from '../common/auth/authenticated-request';
import { StockItemsRepository } from './stock-items.repository';

@Injectable()
export class StockItemsService {
  constructor(private readonly repository: StockItemsRepository) {}

  async list(actor: Actor): Promise<StockItem[]> {
    const rows = await this.repository.findActive(actor.restaurantId);
    return rows.map(({ wasteBufferPct, openedAt, ...row }) => ({
      ...row,
      wasteBufferPct: wasteBufferPct.toFixed(),
      opened: openedAt !== null,
    }));
  }
}
