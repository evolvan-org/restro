import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  type StartStockCountRequest,
  stockCountLabel,
  type StockCountListQuery,
  type StockCountListResponse,
  type StockCountSheet,
  type StockCountSummary,
  type UpsertStockCountLineRequest,
} from '@rms/api-contract';
import { Prisma } from '@rms/db';
import { Permission } from '@rms/permissions';
import { buildPageMeta } from '@rms/shared';

import { actorCan } from '../common/auth/actor-permissions';
import type { Actor } from '../common/auth/authenticated-request';
import { LossAnalysisService } from '../loss/loss-analysis.service';
import { InventoryService } from '../stock/inventory.service';
import { wasteBaseQuantity } from '../waste/waste.service';
import { canAssume, toStockCountSheet, toStockCountSummary } from './stock-counts.mapper';
import {
  type StockCountRecord,
  type StockCountsContext,
  StockCountsRepository,
} from './stock-counts.repository';

/** YYYY-MM-DD in the restaurant's timezone. */
function localToday(timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date());
}

@Injectable()
export class StockCountsService {
  constructor(
    private readonly repository: StockCountsRepository,
    private readonly inventory: InventoryService,
    private readonly loss: LossAnalysisService,
  ) {}

  async list(actor: Actor, query: StockCountListQuery): Promise<StockCountListResponse> {
    const [rows, total] = await this.repository.read(actor.restaurantId).list(query);
    return {
      data: rows.map(toStockCountSummary),
      meta: buildPageMeta(query.page, query.pageSize, total),
    };
  }

  async sheet(actor: Actor, id: string): Promise<StockCountSheet> {
    const counts = this.repository.read(actor.restaurantId);
    return this.buildSheet(counts, await this.require(counts, id));
  }

  async start(actor: Actor, input: StartStockCountRequest): Promise<StockCountSheet> {
    if (input.blind === false && !actorCan(actor, Permission.LOSS_READ)) {
      throw new ForbiddenException('Only Loss Detective users can start an open (non-blind) count');
    }
    return this.repository.withWrite(actor.restaurantId, async (counts) => {
      const open = await counts.draft();
      if (open) {
        throw new ConflictException(
          `${stockCountLabel(open.number)} is still open; submit or cancel it first`,
        );
      }
      const ids = input.stockItemIds ?? [];
      if (ids.length) {
        const found = await counts.countableItems(ids);
        if (found.length !== ids.length) {
          throw new BadRequestException(
            'Spot counts take active ingredients with opening stock recorded',
          );
        }
      }
      const restaurant = await counts.restaurant();
      const created = await counts.create({
        number: await counts.nextNumber(),
        blind: input.blind ?? restaurant.stockCountBlindDefault,
        stockItemIds: ids,
        note: input.note ?? '',
        startedByUserId: actor.userId,
      });
      return this.buildSheet(counts, created);
    });
  }

  saveLine(
    actor: Actor,
    id: string,
    stockItemId: string,
    input: UpsertStockCountLineRequest,
  ): Promise<StockCountSheet> {
    return this.repository.withWrite(actor.restaurantId, async (counts) => {
      const count = await this.requireDraft(counts, id);
      const [item] = await counts.countableItems([stockItemId]);
      if (!item || (count.stockItemIds.length && !count.stockItemIds.includes(stockItemId))) {
        throw new NotFoundException('This ingredient is not on the count sheet');
      }
      const base = wasteBaseQuantity(item, input.quantity, input.unit);
      if (base === null) {
        throw new BadRequestException(`“${item.name}” can't be counted in ${input.unit}`);
      }
      await counts.upsertLine(id, stockItemId, {
        countedQuantity: base,
        enteredQuantity: new Prisma.Decimal(input.quantity),
        enteredUnit: input.unit,
        countedByUserId: actor.userId,
        countedAt: new Date(),
      });
      return this.buildSheet(counts, await this.require(counts, id));
    });
  }

  /**
   * "Fill with expected": every ingredient on the sheet that was never counted before, isn't
   * counted here yet, and whose stock is trusted (not below zero, no recount flag) gets a line at
   * today's system quantity, marked ASSUMED. The snapshot at submit then matches, so it only sets
   * the starting point for the next count. Allowed on blind counts too (it shows the numbers).
   */
  fillExpected(actor: Actor, id: string): Promise<StockCountSheet> {
    return this.repository.withWrite(actor.restaurantId, async (counts) => {
      const count = await this.requireDraft(counts, id);
      const items = await counts.countableItems(
        count.stockItemIds.length ? count.stockItemIds : undefined,
      );
      const [lines, countedBefore] = await Promise.all([
        counts.lines(id),
        counts.previouslyCounted(
          id,
          items.map((item) => item.id),
        ),
      ]);
      const counted = new Set(lines.map((line) => line.stockItemId));
      const rows = items.flatMap((item) =>
        item.baseUnit && canAssume(item, counted, countedBefore)
          ? [{ stockItemId: item.id, quantity: item.currentStock, unit: item.baseUnit }]
          : [],
      );
      if (!rows.length) {
        throw new BadRequestException(
          'Nothing to fill: these ingredients were counted before, are counted already, or need a hand count',
        );
      }
      await counts.insertAssumedLines(id, rows, actor.userId, new Date());
      return this.buildSheet(counts, await this.require(counts, id));
    });
  }

  clearLine(actor: Actor, id: string, stockItemId: string): Promise<StockCountSheet> {
    return this.repository.withWrite(actor.restaurantId, async (counts) => {
      await this.requireDraft(counts, id);
      if (!(await counts.deleteLine(id, stockItemId))) {
        throw new NotFoundException('This ingredient has not been counted');
      }
      return this.buildSheet(counts, await this.require(counts, id));
    });
  }

  /**
   * Snapshots each line's system quantity as of its own count time, closes the count and stores
   * the Loss Detective variance analysis in the same transaction. Stock is not touched.
   */
  async submit(actor: Actor, id: string): Promise<StockCountSheet> {
    return this.repository.withWrite(actor.restaurantId, async (counts, tx) => {
      const count = await this.requireDraft(counts, id);
      if (count._count.lines === 0) {
        throw new BadRequestException('Count at least one ingredient before submitting');
      }
      const lines = await counts.lines(id);
      const items = new Map(
        (await counts.itemsByIds(lines.map((line) => line.stockItemId))).map((item) => [
          item.id,
          item,
        ]),
      );
      const since = new Map(
        (await counts.movementsSinceCounted(id)).map((row) => [row.lineId, row.since]),
      );
      for (const line of lines) {
        const item = items.get(line.stockItemId);
        if (!item) continue;
        const moved = new Prisma.Decimal(since.get(line.id) ?? 0);
        await counts.setSystemQuantity(line.id, item.currentStock.minus(moved));
      }
      const moved = await counts.transition(id, 'DRAFT', {
        status: 'SUBMITTED',
        submittedByUserId: actor.userId,
        submittedAt: new Date(),
      });
      if (!moved) throw new ConflictException('This count is no longer open');
      // Variances only; cases and AI summaries wait for Analyze on the Loss Detective page.
      await this.loss.analyseCount(tx, actor.restaurantId, id);
      return this.buildSheet(counts, await this.require(counts, id));
    });
  }

  /**
   * "Apply counts to stock": one ADJUSTMENT per ingredient that differs, by counted minus the
   * snapshot, so sales after the count are kept. Once per count.
   */
  apply(actor: Actor, id: string): Promise<StockCountSheet> {
    return this.repository.withWrite(actor.restaurantId, async (counts, tx) => {
      const count = await this.require(counts, id);
      if (count.status !== 'SUBMITTED') {
        throw new ConflictException('Submit the count before applying it to stock');
      }
      if (count.appliedAt) throw new ConflictException('This count was already applied to stock');
      const rows = (await counts.lines(id)).flatMap((line) =>
        line.systemQuantity
          ? [
              {
                stockItemId: line.stockItemId,
                delta: line.countedQuantity.minus(line.systemQuantity),
              },
            ]
          : [],
      );
      await this.inventory.applyCountInTransaction(
        tx,
        actor.restaurantId,
        actor.userId,
        rows,
        `Stock count ${stockCountLabel(count.number)}`,
      );
      const applied = await counts.transition(
        id,
        'SUBMITTED',
        { appliedByUserId: actor.userId, appliedAt: new Date() },
        { appliedAt: null },
      );
      if (!applied) throw new ConflictException('This count was already applied to stock');
      return this.buildSheet(counts, await this.require(counts, id));
    });
  }

  cancel(actor: Actor, id: string): Promise<StockCountSummary> {
    return this.repository.withWrite(actor.restaurantId, async (counts) => {
      await this.requireDraft(counts, id);
      await counts.transition(id, 'DRAFT', { status: 'CANCELLED', cancelledAt: new Date() });
      return toStockCountSummary(await this.require(counts, id));
    });
  }

  private async buildSheet(
    counts: StockCountsContext,
    count: StockCountRecord,
  ): Promise<StockCountSheet> {
    const [lines, restaurant] = await Promise.all([counts.lines(count.id), counts.restaurant()]);
    // An open count lists what can be counted; a closed one lists what was counted.
    const open = count.status === 'DRAFT';
    const items = open
      ? await counts.countableItems(count.stockItemIds.length ? count.stockItemIds : undefined)
      : await counts.itemsByIds(lines.map((line) => line.stockItemId));
    const countedBefore = open
      ? await counts.previouslyCounted(
          count.id,
          items.map((item) => item.id),
        )
      : new Set<string>();
    return toStockCountSheet(count, items, lines, localToday(restaurant.timezone), countedBefore);
  }

  private async require(counts: StockCountsContext, id: string): Promise<StockCountRecord> {
    const count = await counts.count(id);
    if (!count) throw new NotFoundException('Stock count not found');
    return count;
  }

  private async requireDraft(counts: StockCountsContext, id: string): Promise<StockCountRecord> {
    const count = await this.require(counts, id);
    if (count.status !== 'DRAFT') throw new ConflictException('This count is no longer open');
    return count;
  }
}
