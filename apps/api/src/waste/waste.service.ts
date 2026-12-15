import { randomUUID } from 'node:crypto';

import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  type CreateWasteEntryRequest,
  type ReviewWasteEntryRequest,
  unitFitsBase,
  type WasteDay,
  type WasteEntry,
  type WasteEntryListQuery,
  type WasteEntryListResponse,
  type WasteEstimateRequest,
  type WasteEstimateResponse,
  type WasteItem,
  type WasteOptionsResponse,
  type WasteOverviewQuery,
  type WasteOverviewResponse,
} from '@rms/api-contract';
import {
  NotificationEntity,
  NotificationType,
  type Prisma,
  type StockBatch,
  type StockItem,
} from '@rms/db';
import { Permission } from '@rms/permissions';
import { buildPageMeta, formatRupees } from '@rms/shared';

import { detectImageType, type ScanImageType } from '../ai/storage/scan-image.store';
import { actorCan } from '../common/auth/actor-permissions';
import type { Actor } from '../common/auth/authenticated-request';
import { NotificationsService } from '../notifications/notifications.service';
import { lineName } from '../orders/orders.mapper';
import { moveSaleToWaste, type SaleShare, sharesCost } from '../stock/sale-reversal';
import { toBaseDecimal } from '../stock/stock-consumption.service';
import { removeStock } from '../stock/stock-ledger';
import { type DayContext, WasteRepository, type WasteWriteContext } from './waste.repository';
import {
  coveredQuantity,
  decide,
  Decimal,
  type Decision,
  money,
  percentOf,
  previewFifo,
  toWasteDay,
  ZERO,
} from './waste-calc';
import { describeQuantity, toWasteEntry } from './waste-mappers';
import { WastePhotoStore } from './waste-photo.store';

export type UploadedPhoto = { buffer: Buffer; size: number };

type Target = {
  subject: 'DISH' | 'INGREDIENT';
  itemName: string;
  menuItemId: string | null;
  variantId: string | null;
  variantName: string | null;
  stockItemId: string | null;
  quantity: string;
  unit: WasteEntry['unit'];
  station: 'KITCHEN' | 'BAR';
  needs: { stockItem: StockItem; quantity: Prisma.Decimal }[];
  /** The batch to take it from (REST-151: batch waste in Inventory); FIFO when absent. */
  batch?: StockBatch;
};

type PlannedLine = {
  stockItem: StockItem;
  quantity: Prisma.Decimal;
  cost: Prisma.Decimal;
  coveredQuantity: Prisma.Decimal;
  coveredCost: Prisma.Decimal;
  batchNumbers: string[];
  stockAfter: Prisma.Decimal;
};

/** A dish voided after cooking started, being logged as waste (REST-115). */
type VoidSource = {
  voidId: string;
  kotItemId: string;
  kotNumber: string;
  shares: SaleShare[];
};

type Plan = {
  day: DayContext;
  voidSource: VoidSource | null;
  reason: { id: string; name: string; coveredByBuffer: boolean };
  target: Target;
  lines: PlannedLine[];
  cost: Prisma.Decimal;
  countedCost: Prisma.Decimal;
  foodCost: Prisma.Decimal;
  countedBefore: Prisma.Decimal;
  decision: Decision;
};

const round2 = (value: Prisma.Decimal): Prisma.Decimal =>
  value.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

/** Cost of the covered part of a line, in proportion to its quantity. */
function coveredShare(
  cost: Prisma.Decimal,
  quantity: Prisma.Decimal,
  covered: Prisma.Decimal,
): Prisma.Decimal {
  if (quantity.lte(0) || covered.lte(0)) return ZERO;
  return round2(cost.mul(covered).div(quantity));
}

@Injectable()
export class WasteService {
  constructor(
    private readonly repository: WasteRepository,
    private readonly photos: WastePhotoStore,
    private readonly notifications: NotificationsService,
  ) {}

  // ---- Logging -------------------------------------------------------------

  async options(actor: Actor): Promise<WasteOptionsResponse> {
    const [dishes, ingredients, reasons, recent, policy] = await Promise.all([
      this.repository.dishes(actor.restaurantId),
      this.repository.ingredients(actor.restaurantId),
      this.repository.reasons(actor.restaurantId, true),
      this.repository.recentCounts(actor.restaurantId),
      this.repository.policy(actor.restaurantId),
    ]);
    return {
      dishes: dishes.map((dish) => {
        let known = false;
        let portionCost = ZERO;
        for (const line of dish.recipeItems) {
          if (line.variantId !== null || !line.stockItem.averageUnitCost) continue;
          known = true;
          portionCost = portionCost.plus(
            toBaseDecimal(line.quantity, line.unit).mul(line.stockItem.averageUnitCost),
          );
        }
        return {
          id: dish.id,
          name: dish.name,
          station: dish.itemType === 'BAR' ? 'BAR' : 'KITCHEN',
          variants: dish.variants.map((variant) => ({
            id: variant.id,
            name: variant.name,
            portionFactor: variant.portionFactor.toFixed(3).replace(/\.?0+$/, ''),
          })),
          portionCost: known ? money(portionCost) : null,
          hasRecipe: dish.recipeItems.length > 0,
          recentCount: recent.dishes.get(dish.id) ?? 0,
        };
      }),
      ingredients: ingredients.map((item) => ({
        id: item.id,
        name: item.name,
        baseUnit: item.baseUnit!,
        unitVolumeMl: item.unitVolumeMl?.toFixed() ?? null,
        unitCost: item.averageUnitCost?.toFixed() ?? null,
        currentStock: item.currentStock.toFixed(),
        recentCount: recent.ingredients.get(item.id) ?? 0,
      })),
      reasons: reasons.map(toReason),
      singleEntryLimit: money(policy.wasteSingleEntryLimit),
    };
  }

  /** What logging this would do, without writing: the cost, deductions and any warning. */
  estimate(actor: Actor, input: WasteEstimateRequest): Promise<WasteEstimateResponse> {
    return this.repository.withRead(actor.restaurantId, async (context) => {
      const plan = await this.plan(context, actor, input);
      return {
        itemName: plan.target.itemName,
        lines: plan.lines.map((line) => ({
          stockItemId: line.stockItem.id,
          name: line.stockItem.name,
          baseUnit: line.stockItem.baseUnit,
          quantity: line.quantity.toFixed(),
          cost: money(line.cost),
          coveredQuantity: line.coveredQuantity.toFixed(),
          coveredCost: money(line.coveredCost),
          batchNumbers: line.batchNumbers,
          stockAfter: line.stockAfter.toFixed(),
        })),
        cost: money(plan.cost),
        countedCost: money(plan.countedCost),
        status: plan.decision.status,
        escalation: plan.decision.escalation,
        singleEntryLimit: money(plan.day.singleEntryLimit),
        day: toWasteDay({
          day: plan.day.day,
          foodCost: plan.foodCost,
          counted: plan.countedBefore.plus(plan.countedCost),
          thresholdPct: plan.day.thresholdPct,
        }),
      };
    });
  }

  /**
   * Logs waste. `options.photoLater` (a kitchen or bar display without a camera, REST-151) lets the
   * entry be saved without its photo; it is added later or goes to review at the end of the day.
   * `options.fromServiceWaste` takes the dish from the void itself (the order screen and displays).
   */
  async create(
    actor: Actor,
    input: CreateWasteEntryRequest,
    photo: UploadedPhoto | undefined,
    options: { photoLater?: boolean; fromServiceWaste?: boolean } = {},
  ): Promise<WasteEntry> {
    const hasPhoto = Boolean(photo && photo.size > 0);
    if (!hasPhoto && !options.photoLater) {
      throw new BadRequestException('Take a photo of the waste');
    }
    const type = photo && hasPhoto ? detectImageType(photo.buffer) : null;
    if (hasPhoto && !type)
      throw new BadRequestException('The photo must be a JPEG, PNG or WebP image');
    const entryId = randomUUID();
    // The photo is written first so an entry never exists without its proof; a failed write below
    // removes it again.
    if (photo && type) await this.photos.save(actor.restaurantId, entryId, type, photo.buffer);
    let record;
    try {
      record = await this.repository.withWrite(actor.restaurantId, async (context) => {
        const plan = await this.plan(context, actor, input, true, options.fromServiceWaste);
        await context.createEntry({
          id: entryId,
          loggedById: actor.userId,
          reasonId: plan.reason.id,
          reasonName: plan.reason.name,
          itemName: plan.target.itemName,
          subject: plan.target.subject,
          menuItemId: plan.target.menuItemId,
          variantId: plan.target.variantId,
          variantName: plan.target.variantName,
          stockItemId: plan.target.stockItemId,
          quantity: plan.target.quantity,
          unit: plan.target.unit,
          station: plan.target.station,
          cost: money(plan.cost),
          countedCost: money(plan.countedCost),
          status: plan.decision.status,
          escalation: plan.decision.escalation,
          note: input.note || null,
          photoMimeType: type,
          localDay: new Date(`${plan.day.day}T00:00:00Z`),
        });
        let cost = ZERO;
        let counted = ZERO;
        for (const line of plan.lines) {
          const removed = plan.voidSource
            ? await this.moveVoidedSale(context, actor, plan.voidSource, line, entryId, plan.reason)
            : await removeStock(context.inventory, actor.userId, line.stockItem, {
                ...(plan.target.batch && { batch: plan.target.batch }),
                quantity: line.quantity,
                reason: `Waste · ${plan.reason.name}`,
                kind: 'WASTE',
                allowNegative: true,
                wasteEntryId: entryId,
              });
          const lineCost = round2(removed.cost);
          const covered = coveredShare(lineCost, line.quantity, line.coveredQuantity);
          cost = cost.plus(lineCost);
          counted = counted.plus(lineCost.minus(covered));
          await context.createLine({
            entryId,
            stockItemId: line.stockItem.id,
            quantity: line.quantity,
            cost: money(lineCost),
            coveredQuantity: line.coveredQuantity,
            coveredCost: money(covered),
            batchNumbers: removed.batchNumbers,
            stockAfter: removed.item.currentStock,
          });
        }
        // The estimate read the same locked batches, so this only differs if rounding moved.
        if (!cost.eq(round2(plan.cost)) || !counted.eq(round2(plan.countedCost))) {
          const decision = this.decision(plan, counted);
          await context.updateEntry(entryId, {
            cost: money(cost),
            countedCost: money(counted),
            status: decision.status,
            escalation: decision.escalation,
          });
        }
        if (
          plan.voidSource &&
          !(await context.markVoidWasted(plan.voidSource.voidId, entryId, actor.userId))
        ) {
          throw new ConflictException('A teammate already resolved this void');
        }
        const saved = await context.entry(entryId);
        if (!saved) throw new NotFoundException('Waste entry not found');
        return saved;
      });
    } catch (error) {
      if (type) await this.photos.remove(actor.restaurantId, entryId, type);
      throw error;
    }
    const entry = toWasteEntry(record);
    if (entry.status === 'NEEDS_REVIEW') await this.escalate(actor, entry);
    return entry;
  }

  private async plan(
    context: WasteWriteContext,
    actor: Actor,
    input: WasteEstimateRequest,
    writing = false,
    fromServiceWaste = false,
  ): Promise<Plan> {
    const day = await context.dayContext();
    const reason = await context.reason(input.reasonId);
    if (!reason || !reason.isActive) throw new BadRequestException('Pick a reason');
    const fromVoid = input.kotItemVoidId
      ? await this.voidTarget(context, input, input.kotItemVoidId, writing, fromServiceWaste)
      : null;
    const target = fromVoid?.target ?? (await this.resolve(context, actor, input.item));
    const voidSource = fromVoid?.source ?? null;
    const ids = target.needs.map((need) => need.stockItem.id);
    const [allowances, covered] = reason.coveredByBuffer
      ? await Promise.all([context.allowances(day, ids), context.coveredToday(day, ids)])
      : [new Map<string, Prisma.Decimal>(), new Map<string, Prisma.Decimal>()];
    const lines: PlannedLine[] = [];
    for (const { stockItem, quantity } of target.needs) {
      // A voided dish is valued at what its sale deducted; nothing new comes off the shelf.
      const preview = voidSource
        ? {
            cost: sharesCost(
              voidSource.shares.filter((share) => share.stockItemId === stockItem.id),
            ),
            batchNumbers: [] as string[],
          }
        : previewFifo(
            target.batch ? [target.batch] : await context.onHandBatches(stockItem.id),
            quantity,
            stockItem.averageUnitCost ?? (await context.latestBatchCost(stockItem.id)),
          );
      const cost = round2(preview.cost);
      const coveredQty = reason.coveredByBuffer
        ? coveredQuantity(
            quantity,
            allowances.get(stockItem.id) ?? ZERO,
            covered.get(stockItem.id) ?? ZERO,
          )
        : ZERO;
      lines.push({
        stockItem,
        quantity,
        cost,
        coveredQuantity: coveredQty,
        coveredCost: coveredShare(cost, quantity, coveredQty),
        batchNumbers: preview.batchNumbers,
        stockAfter: voidSource
          ? new Decimal(stockItem.currentStock)
          : new Decimal(stockItem.currentStock).minus(quantity),
      });
    }
    const cost = lines.reduce((sum, line) => sum.plus(line.cost), ZERO);
    const countedCost = lines.reduce(
      (sum, line) => sum.plus(line.cost.minus(line.coveredCost)),
      ZERO,
    );
    const [foodCost, countedBefore] = await Promise.all([
      context.foodCost(day),
      context.countedOn(day),
    ]);
    const plan = {
      day,
      voidSource,
      reason,
      target,
      lines,
      cost,
      countedCost,
      foodCost,
      countedBefore,
      decision: { status: 'LOGGED', escalation: null } as Decision,
    };
    plan.decision = this.decision(plan, countedCost);
    return plan;
  }

  private decision(plan: Omit<Plan, 'decision'>, countedCost: Prisma.Decimal): Decision {
    return decide({
      coveredByBuffer: plan.reason.coveredByBuffer,
      countedCost,
      singleEntryLimit: plan.day.singleEntryLimit,
      foodCost: plan.foodCost,
      countedBefore: plan.countedBefore,
      thresholdPct: plan.day.thresholdPct,
    });
  }

  /**
   * The dish and ingredients of a void still waiting for a resolution: the voided share of what its
   * sale deducted, per ingredient. The picked dish must be the voided one.
   */
  private async voidTarget(
    context: WasteWriteContext,
    input: WasteEstimateRequest,
    voidId: string,
    writing: boolean,
    fromServiceWaste = false,
  ): Promise<{ target: Target; source: VoidSource }> {
    const record = await context.voidForWaste(voidId, writing);
    if (!record) throw new NotFoundException('Void not found');
    if (record.resolutionStatus !== 'PENDING_RESOLUTION' || !record.kotItemId || !record.kotItem) {
      throw new ConflictException('A teammate already resolved this void');
    }
    const line = record.orderItem;
    const menuItemId = record.kotItem.componentMenuItemId ?? line.menuItemId;
    // Waste sent from the order screen or a display names the void only; the dish comes from it.
    if (
      !fromServiceWaste &&
      (input.item.subject !== 'DISH' || input.item.menuItemId !== menuItemId)
    ) {
      throw new BadRequestException('Log the dish that was voided');
    }
    const isComponent = menuItemId !== line.menuItemId;
    const shares = await context.voidShares(
      record.kotItemId,
      record.quantity,
      record.kotItem.quantity,
    );
    const totals = new Map<string, Prisma.Decimal>();
    for (const share of shares) {
      totals.set(share.stockItemId, (totals.get(share.stockItemId) ?? ZERO).plus(share.quantity));
    }
    const needs: Target['needs'] = [];
    for (const [stockItemId, quantity] of totals) {
      const stockItem = await context.stockItem(stockItemId);
      if (stockItem) needs.push({ stockItem, quantity });
    }
    return {
      target: {
        subject: 'DISH',
        itemName:
          record.kotItem.nameSnapshot ??
          line.nameSnapshot ??
          lineName(line.menuItem.name, line.variantName),
        menuItemId,
        variantId: isComponent ? null : line.variantId,
        variantName: isComponent ? null : line.variantName,
        stockItemId: null,
        quantity: String(record.quantity),
        unit: null,
        station: record.kotItem.kot.destination,
        needs,
      },
      source: {
        voidId: record.id,
        kotItemId: record.kotItemId,
        kotNumber: record.kotItem.kot.kotNumber,
        shares,
      },
    };
  }

  /** Moves a voided dish's sale into this waste entry; returns what `removeStock` would. */
  private async moveVoidedSale(
    context: WasteWriteContext,
    actor: Actor,
    source: VoidSource,
    line: PlannedLine,
    wasteEntryId: string,
    reason: { name: string },
  ): Promise<{ cost: Prisma.Decimal; batchNumbers: string[]; item: StockItem }> {
    const shares = source.shares.filter((share) => share.stockItemId === line.stockItem.id);
    await moveSaleToWaste(
      context.inventory,
      actor.userId,
      shares,
      { kotItemId: source.kotItemId, wasteEntryId },
      { reversal: `Voided ${source.kotNumber} · moved to waste`, waste: `Waste · ${reason.name}` },
    );
    return { cost: sharesCost(shares), batchNumbers: [], item: line.stockItem };
  }

  /** Turns the picked dish or ingredient into the ingredient quantities it removes. */
  private async resolve(
    context: WasteWriteContext,
    actor: Actor,
    item: WasteItem,
  ): Promise<Target> {
    if (item.subject === 'DISH') {
      const dish = await context.dish(item.menuItemId);
      if (!dish || !dish.isActive) throw new NotFoundException('Dish not found');
      let variant: { id: string; name: string; portionFactor: Prisma.Decimal } | null = null;
      if (dish.variants.length) {
        variant = dish.variants.find((entry) => entry.id === item.variantId) ?? null;
        if (!variant) throw new BadRequestException('Choose a portion for this dish');
      } else if (item.variantId) {
        throw new BadRequestException('This dish has no portions');
      }
      // REST-151: a portion with its own recipe uses it at one portion, else the base × its factor.
      const own = variant ? dish.recipeItems.filter((line) => line.variantId === variant.id) : [];
      const lines = own.length ? own : dish.recipeItems.filter((line) => line.variantId === null);
      if (lines.length === 0) {
        throw new ConflictException(
          `${dish.name} has no recipe, so its ingredients can't be worked out. Log the ingredients instead.`,
        );
      }
      const portions = new Decimal(item.quantity).mul(
        own.length ? 1 : (variant?.portionFactor ?? 1),
      );
      const needs: Target['needs'] = [];
      for (const line of lines) {
        if (!line.stockItem.baseUnit) continue;
        const stockItem = await context.stockItem(line.stockItem.id);
        if (!stockItem) continue;
        const quantity = toBaseDecimal(line.quantity, line.unit)
          .mul(portions)
          .toDecimalPlaces(3, Decimal.ROUND_HALF_UP);
        if (quantity.gt(0)) needs.push({ stockItem, quantity });
      }
      if (needs.length === 0) throw new BadRequestException('Quantity is too small to log');
      return {
        subject: 'DISH',
        itemName: dish.name,
        menuItemId: dish.id,
        variantId: variant?.id ?? null,
        variantName: variant?.name ?? null,
        stockItemId: null,
        quantity: item.quantity,
        unit: null,
        station: dish.itemType === 'BAR' ? 'BAR' : 'KITCHEN',
        needs,
      };
    }
    const stockItem = await context.stockItem(item.stockItemId);
    if (!stockItem || !stockItem.isActive || !stockItem.baseUnit)
      throw new NotFoundException('Ingredient not found');
    const quantity = wasteBaseQuantity(stockItem, item.quantity, item.unit);
    if (!quantity) {
      throw new BadRequestException(
        `Measure ${stockItem.name} in ${UNIT_HINT[stockItem.baseUnit]}`,
      );
    }
    if (quantity.lte(0)) throw new BadRequestException('Quantity is too small to log');
    let batch: StockBatch | undefined;
    if (item.batchId) {
      const found = await context.batch(item.batchId);
      if (!found || found.stockItemId !== stockItem.id)
        throw new NotFoundException('Stock batch not found');
      if (quantity.gt(found.quantityRemaining)) {
        throw new BadRequestException(
          `Batch ${found.batchNumber} has only ${new Decimal(found.quantityRemaining).toFixed()} ${stockItem.baseUnit.toLowerCase()} left`,
        );
      }
      batch = found;
    }
    const types = await context.ingredientDishTypes(stockItem.id);
    const station =
      types.length === 1
        ? types[0] === 'BAR'
          ? 'BAR'
          : 'KITCHEN'
        : actor.role === 'BAR_STAFF'
          ? 'BAR'
          : 'KITCHEN';
    return {
      subject: 'INGREDIENT',
      itemName: stockItem.name,
      menuItemId: null,
      variantId: null,
      variantName: null,
      stockItemId: stockItem.id,
      quantity: item.quantity,
      unit: item.unit,
      station,
      needs: [{ stockItem, quantity }],
      ...(batch && { batch }),
    };
  }

  private async escalate(actor: Actor, entry: WasteEntry): Promise<void> {
    const recipients = (
      await this.notifications.usersWith(actor.restaurantId, Permission.WASTE_REVIEW)
    ).filter((id) => id !== actor.userId);
    if (recipients.length === 0) return;
    const day = await this.repository.withRead(actor.restaurantId, async (context) => {
      const current = await context.dayContext();
      const [foodCost, counted] = await Promise.all([
        context.foodCost(current),
        context.countedOn(current),
      ]);
      return { current, percent: percentOf(counted, foodCost) };
    });
    const what = `${entry.itemName} ${describeQuantity(entry)} · ${entry.reason.name} · ${entry.loggedBy.name}.`;
    const why =
      entry.escalation === 'SINGLE_ENTRY'
        ? `${formatRupees(entry.countedCost)} is over the ${formatRupees(day.current.singleEntryLimit.toFixed(2))} limit.`
        : `Today's waste is now ${day.percent?.toDecimalPlaces(1, Decimal.ROUND_HALF_UP).toFixed(1) ?? '–'}% of food cost (limit ${new Decimal(day.current.thresholdPct).toFixed(1)}%).`;
    await this.notifications.deliver(
      actor.restaurantId,
      recipients,
      {
        type: NotificationType.WASTE_NEEDS_REVIEW,
        title: 'Waste needs review',
        body: `${what} ${why}`,
        entity: NotificationEntity.WASTE_ENTRY,
        entityId: entry.id,
        tableId: null,
      },
      { url: `/waste/entries/${entry.id}`, tag: `waste-${entry.id}` },
    );
  }

  // ---- Reading -------------------------------------------------------------

  private canSeeAll(actor: Actor): boolean {
    return actorCan(actor, Permission.WASTE_READ) || actorCan(actor, Permission.WASTE_REVIEW);
  }

  async list(actor: Actor, query: WasteEntryListQuery): Promise<WasteEntryListResponse> {
    const mineOnly = !query.photoMissing && (query.mine || !this.canSeeAll(actor));
    const [rows, total] = await this.repository.entries(
      actor.restaurantId,
      query,
      mineOnly ? actor.userId : null,
    );
    return {
      data: rows.map(toWasteEntry),
      meta: buildPageMeta(query.page, query.pageSize, total),
    };
  }

  private async visibleEntry(actor: Actor, id: string) {
    const record = await this.repository.entry(actor.restaurantId, id);
    // An entry still waiting for its photo is open to anyone who logs waste, so a cook can add it
    // from their phone after logging on a shared display.
    const open = record?.photoMimeType === null;
    if (!record || (!open && !this.canSeeAll(actor) && record.loggedById !== actor.userId)) {
      throw new NotFoundException('Waste entry not found');
    }
    return record;
  }

  async detail(actor: Actor, id: string): Promise<WasteEntry> {
    return toWasteEntry(await this.visibleEntry(actor, id));
  }

  async photo(actor: Actor, id: string): Promise<{ type: ScanImageType; data: Buffer }> {
    const record = await this.visibleEntry(actor, id);
    if (!record.photoMimeType) throw new NotFoundException('The photo has not been added yet');
    const type = record.photoMimeType as ScanImageType;
    const data = await this.photos.read(actor.restaurantId, record.id, type);
    if (!data) throw new NotFoundException('Photo not available');
    return { type, data };
  }

  /** Adds the photo to an entry logged without one (REST-151). */
  async addPhoto(actor: Actor, id: string, photo: UploadedPhoto | undefined): Promise<WasteEntry> {
    if (!photo || photo.size === 0) throw new BadRequestException('Take a photo of the waste');
    const type = detectImageType(photo.buffer);
    if (!type) throw new BadRequestException('The photo must be a JPEG, PNG or WebP image');
    const record = await this.repository.entry(actor.restaurantId, id);
    if (!record) throw new NotFoundException('Waste entry not found');
    if (record.photoMimeType) throw new ConflictException('This entry already has its photo');
    await this.photos.save(actor.restaurantId, id, type, photo.buffer);
    if (!(await this.repository.setPhoto(actor.restaurantId, id, type))) {
      await this.photos.remove(actor.restaurantId, id, type);
      throw new ConflictException('This entry already has its photo');
    }
    const saved = await this.repository.entry(actor.restaurantId, id);
    if (!saved) throw new NotFoundException('Waste entry not found');
    return toWasteEntry(saved);
  }

  /**
   * End of the restaurant's day: entries still without a photo go to review (REST-151). Runs from
   * a timer; only entries of a day that has ended, and only ones nobody reviewed yet.
   */
  async sweepMissingPhotos(): Promise<number> {
    const rows = await this.repository.moveOverdueWithoutPhotoToReview();
    for (const row of rows) {
      const recipients = await this.notifications.usersWith(
        row.restaurantId,
        Permission.WASTE_REVIEW,
      );
      if (recipients.length === 0) continue;
      await this.notifications.deliver(
        row.restaurantId,
        recipients,
        {
          type: NotificationType.WASTE_NEEDS_REVIEW,
          title: 'Waste photo missing',
          body: `${row.itemName} · ${row.reasonName} · ${row.loggedBy.name}: no photo was added by the end of the day.`,
          entity: NotificationEntity.WASTE_ENTRY,
          entityId: row.id,
          tableId: null,
        },
        { url: `/waste/entries/${row.id}`, tag: `waste-${row.id}` },
      );
    }
    return rows.length;
  }

  async review(actor: Actor, id: string, input: ReviewWasteEntryRequest): Promise<WasteEntry> {
    const record = await this.repository.entry(actor.restaurantId, id);
    if (!record) throw new NotFoundException('Waste entry not found');
    if (record.status !== 'NEEDS_REVIEW')
      throw new ConflictException('This entry is not waiting for review');
    const dispute = input.action === 'DISPUTE';
    const reviewed = await this.repository.review(
      actor.restaurantId,
      id,
      {
        status: dispute ? 'DISPUTED' : 'ACKNOWLEDGED',
        reviewedById: actor.userId,
        reviewedAt: new Date(),
        disputeReason: dispute ? input.reason : null,
        reviewNote: dispute ? input.note || null : null,
      },
      // A dispute never reverses stock; it flags the ingredients for a recount.
      dispute ? record.lines.map((line) => line.stockItemId) : [],
    );
    if (!reviewed) throw new ConflictException('Someone else has already reviewed this entry');
    const entry = toWasteEntry((await this.repository.entry(actor.restaurantId, id))!);
    if (record.loggedById !== actor.userId) {
      await this.notifications.deliver(
        actor.restaurantId,
        [record.loggedById],
        {
          type: NotificationType.WASTE_REVIEWED,
          title: dispute ? 'Waste entry disputed' : 'Waste entry acknowledged',
          body: dispute
            ? `${entry.itemName} ${describeQuantity(entry)}: ${input.reason}.${input.note ? ` “${input.note}”` : ''}`
            : `${entry.itemName} ${describeQuantity(entry)} was acknowledged by ${entry.reviewedBy?.name ?? 'your manager'}.`,
          entity: NotificationEntity.WASTE_ENTRY,
          entityId: entry.id,
          tableId: null,
        },
        { url: `/waste/entries/${entry.id}`, tag: `waste-${entry.id}` },
      );
    }
    return entry;
  }

  // ---- Overview ------------------------------------------------------------

  /** Today's meter, for the staff home. */
  today(actor: Actor): Promise<WasteDay> {
    return this.repository.withRead(actor.restaurantId, async (context) => {
      const day = await context.dayContext();
      const [foodCost, counted] = await Promise.all([
        context.foodCost(day),
        context.countedOn(day),
      ]);
      return toWasteDay({ day: day.day, foodCost, counted, thresholdPct: day.thresholdPct });
    });
  }

  async overview(actor: Actor, query: WasteOverviewQuery): Promise<WasteOverviewResponse> {
    const { restaurantId } = actor;
    const day = await this.repository.dayContext(restaurantId);
    const fromDay = shiftDay(day.day, -13);
    const fromInstant = new Date(day.dayStart.getTime() - 13 * 24 * 60 * 60 * 1000);
    const [entries, foodByDay, countedByDay] = await Promise.all([
      this.repository.todayEntries(restaurantId, day.day, query.station),
      this.repository.foodCostByDay(restaurantId, day.timezone, fromInstant),
      this.repository.countedByDay(restaurantId, fromDay, query.station),
    ]);
    const food = new Map(foodByDay.map((row) => [row.day, new Decimal(row.total ?? 0)]));
    const counted = new Map(
      countedByDay.map((row) => [
        row.localDay.toISOString().slice(0, 10),
        new Decimal(row._sum.countedCost ?? 0),
      ]),
    );
    const sum = (values: Prisma.Decimal[]) =>
      values.reduce((total, value) => total.plus(value), ZERO);
    const todayCounted = sum(entries.map((entry) => new Decimal(entry.countedCost)));
    const needsReview = entries.filter((entry) => entry.status === 'NEEDS_REVIEW');
    const top = (key: 'reasonName' | 'itemName') => {
      const totals = new Map<string, Prisma.Decimal>();
      for (const entry of entries)
        totals.set(entry[key], (totals.get(entry[key]) ?? ZERO).plus(entry.cost));
      return [...totals.entries()]
        .sort((a, b) => b[1].comparedTo(a[1]))
        .slice(0, 6)
        .map(([name, cost]) => ({ name, cost: money(cost) }));
    };
    return {
      today: toWasteDay({
        day: day.day,
        foodCost: food.get(day.day) ?? ZERO,
        counted: todayCounted,
        thresholdPct: day.thresholdPct,
      }),
      singleEntryLimit: money(day.singleEntryLimit),
      totals: {
        entries: entries.length,
        kitchen: entries.filter((entry) => entry.station === 'KITCHEN').length,
        bar: entries.filter((entry) => entry.station === 'BAR').length,
        needsReview: needsReview.length,
        needsReviewCost: money(sum(needsReview.map((entry) => new Decimal(entry.countedCost)))),
        inBuffer: entries.filter((entry) => entry.status === 'IN_BUFFER').length,
        inBufferCost: money(
          sum(entries.map((entry) => new Decimal(entry.cost).minus(entry.countedCost))),
        ),
        totalCost: money(sum(entries.map((entry) => new Decimal(entry.cost)))),
      },
      trend: Array.from({ length: 14 }, (_, index) => {
        const date = shiftDay(day.day, index - 13);
        const foodCost = food.get(date) ?? ZERO;
        const countedCost = counted.get(date) ?? ZERO;
        const percent = percentOf(countedCost, foodCost);
        return {
          day: date,
          percent: percent ? percent.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2) : null,
          countedCost: money(countedCost),
          foodCost: money(foodCost),
        };
      }),
      byReason: top('reasonName'),
      byItem: top('itemName'),
    };
  }
}

/**
 * The base quantity (g / ml / units) a logged amount removes, or null when the unit doesn't fit.
 * A liquid with a size per unit converts both ways: bottles of an ml item, ml of a bottled item.
 */
export function wasteBaseQuantity(
  stockItem: Pick<StockItem, 'baseUnit' | 'unitVolumeMl'>,
  quantity: string,
  unit: WasteEntry['unit'] & string,
): Prisma.Decimal | null {
  if (!stockItem.baseUnit) return null;
  if (unitFitsBase(unit, stockItem.baseUnit)) return toBaseDecimal(quantity, unit);
  const volume = stockItem.unitVolumeMl;
  if (!volume || volume.lte(0)) return null;
  if (stockItem.baseUnit === 'ML' && unit === 'UNIT') {
    return new Decimal(quantity).mul(volume).toDecimalPlaces(3, Decimal.ROUND_HALF_UP);
  }
  if (stockItem.baseUnit === 'UNIT' && (unit === 'ML' || unit === 'L')) {
    return toBaseDecimal(quantity, unit).div(volume).toDecimalPlaces(3, Decimal.ROUND_HALF_UP);
  }
  return null;
}

const UNIT_HINT: Record<'G' | 'ML' | 'UNIT', string> = {
  G: 'kg or g',
  ML: 'L or ml (set a bottle size in Inventory to log bottles)',
  UNIT: 'units (set a size per unit in Inventory to log ml)',
};

function shiftDay(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function toReason(row: {
  id: string;
  name: string;
  coveredByBuffer: boolean;
  isSystem: boolean;
  isActive: boolean;
  sortOrder: number;
}) {
  return {
    id: row.id,
    name: row.name,
    coveredByBuffer: row.coveredByBuffer,
    isSystem: row.isSystem,
    isActive: row.isActive,
    sortOrder: row.sortOrder,
  };
}
