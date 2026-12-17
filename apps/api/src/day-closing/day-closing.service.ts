import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type {
  CloseDayRequest,
  DayClosingAttention,
  DayClosingList,
  DayClosingPreview,
  DayClosingPreviewQuery,
  DayClosingRecord,
  ReopenDayRequest,
} from '@rms/api-contract';
import { Prisma } from '@rms/db';
import { addDays, businessDayWindow } from '@rms/shared';

import type { Actor } from '../common/auth/authenticated-request';
import { resolveBusinessDate } from '../common/database/business-day';
import { EMPTY_ATTENTION, toRecord } from './day-closing.mapper';
import { DayClosingNotifier } from './day-closing.notifier';
import {
  type DayClosingDb,
  DayClosingRepository,
  type RestaurantDayContext,
} from './day-closing.repository';

const HISTORY_LIMIT = 31;

@Injectable()
export class DayClosingService {
  constructor(
    private readonly repository: DayClosingRepository,
    private readonly notifier: DayClosingNotifier,
  ) {}

  /** What closing `query.date` (default: the current business day) would look like. */
  preview(actor: Actor, query: DayClosingPreviewQuery): Promise<DayClosingPreview> {
    return this.repository.read(async (db) => {
      const restaurant = await this.requireRestaurant(db, actor.restaurantId);
      const current = await resolveBusinessDate(db, actor.restaurantId, new Date());
      const date = query.date ?? current;
      if (date > current) {
        throw new BadRequestException('Choose the current business day or an earlier one');
      }
      const row = await this.repository.findByDate(db, actor.restaurantId, date);
      const earlierUnclosed = await this.repository.earlierUnclosed(db, actor.restaurantId, date);
      const closing = row ? toRecord(row, restaurant) : null;

      if (closing?.status === 'CLOSED') {
        // A closed day shows what was signed off, never a recomputation.
        return {
          businessDate: date,
          currency: restaurant.currency,
          status: 'CLOSED',
          totals: closing.totals,
          blockers: { openOrders: [], openBills: [] },
          attention: closing.attention,
          canClose: false,
          cashVarianceThreshold: restaurant.varianceAlert.toFixed(2),
          canOverride: actor.isOwner,
          earlierUnclosed,
          closing,
        };
      }

      const [totals, blockers, counts] = await Promise.all([
        this.repository.totals(db, actor.restaurantId, date),
        this.repository.blockers(db, actor.restaurantId, date),
        this.repository.attention(
          db,
          actor.restaurantId,
          businessDayWindow(date, restaurant.timezone, restaurant.cutoffMinute),
        ),
      ]);
      const attention: DayClosingAttention = {
        ...EMPTY_ATTENTION,
        ...counts,
        cancelledBills: totals.bills.cancelledCount,
      };
      return {
        businessDate: date,
        currency: restaurant.currency,
        status: 'OPEN',
        totals,
        blockers,
        attention,
        canClose: blockers.openOrders.length === 0 && blockers.openBills.length === 0,
        cashVarianceThreshold: restaurant.varianceAlert.toFixed(2),
        canOverride: actor.isOwner,
        earlierUnclosed,
        closing,
      };
    });
  }

  /**
   * Freezes the day: recomputes the reconciliation under the payments lock, stores it and locks
   * the day. Open orders and bills block it unless the Owner overrides, in which case they carry
   * to the next business day. The notification and WhatsApp summary go out after the commit.
   */
  async close(actor: Actor, input: CloseDayRequest): Promise<DayClosingRecord> {
    if (input.override && !actor.isOwner) {
      throw new ForbiddenException('Only the owner can override');
    }
    const { record, restaurant } = await this.repository.locked(actor.restaurantId, async (db) => {
      const restaurant = await this.requireRestaurant(db, actor.restaurantId);
      const current = await resolveBusinessDate(db, actor.restaurantId, new Date());
      if (input.date > current) {
        throw new BadRequestException('Choose the current business day or an earlier one');
      }
      const existing = await this.repository.findByDate(db, actor.restaurantId, input.date);
      if (existing?.status === 'CLOSED') {
        throw new ConflictException('This business day is already closed');
      }

      const window = businessDayWindow(input.date, restaurant.timezone, restaurant.cutoffMinute);
      const [totals, blockers, counts] = await Promise.all([
        this.repository.totals(db, actor.restaurantId, input.date),
        this.repository.blockers(db, actor.restaurantId, input.date),
        this.repository.attention(db, actor.restaurantId, window),
      ]);
      const hasBlockers = blockers.openOrders.length > 0 || blockers.openBills.length > 0;
      if (hasBlockers && !input.override) {
        throw new ConflictException('Open orders or unpaid bills must be settled first');
      }

      const expectedCash = new Prisma.Decimal(totals.methods.CASH);
      const countedCash = new Prisma.Decimal(input.countedCash);
      const cashVariance = countedCash.minus(expectedCash);
      const cashVarianceAlert = cashVariance.abs().greaterThan(restaurant.varianceAlert);
      const notes = input.notes?.trim() || null;
      if (cashVarianceAlert && !notes) {
        throw new BadRequestException('Add a note explaining the cash variance');
      }

      const forceClosed = hasBlockers;
      const carried = forceClosed
        ? await this.repository.carryForward(
            db,
            actor.restaurantId,
            input.date,
            addDays(input.date, 1),
          )
        : { orders: 0, bills: 0 };
      const attention: DayClosingAttention = {
        ...counts,
        cancelledBills: totals.bills.cancelledCount,
        cashVarianceAlert,
        carriedOrders: carried.orders,
        carriedBills: carried.bills,
      };
      const closedAt = new Date();
      const row = await this.repository.upsertClosed(db, {
        restaurantId: actor.restaurantId,
        businessDate: input.date,
        openedAt: window.startsAt,
        closedAt,
        closedByUserId: actor.userId,
        expectedTotals: totals,
        attention,
        expectedCash: expectedCash.toFixed(2),
        countedCash: countedCash.toFixed(2),
        cashVariance: cashVariance.toFixed(2),
        notes,
        forceClosed,
        overrideReason: forceClosed ? (input.override?.reason ?? null) : null,
        carriedOrders: carried.orders,
        carriedBills: carried.bills,
      });
      await this.repository.addEvent(db, {
        restaurantId: actor.restaurantId,
        dayClosingId: row.id,
        kind: forceClosed ? 'FORCE_CLOSED' : 'CLOSED',
        actorId: actor.userId,
        reason: forceClosed ? (input.override?.reason ?? null) : null,
        data: {
          expectedCash: expectedCash.toFixed(2),
          countedCash: countedCash.toFixed(2),
          cashVariance: cashVariance.toFixed(2),
          carriedOrders: carried.orders,
          carriedBills: carried.bills,
        },
      });
      return { record: toRecord(row, restaurant), restaurant };
    });

    await this.notifier.closed(actor, record, restaurant);
    return record;
  }

  /** Owner only: unlocks the most recent closed day so it can be corrected and closed again. */
  async reopen(actor: Actor, date: string, input: ReopenDayRequest): Promise<DayClosingRecord> {
    if (!actor.isOwner) throw new ForbiddenException('Only the owner can reopen a business day');
    return this.repository.locked(actor.restaurantId, async (db) => {
      const restaurant = await this.requireRestaurant(db, actor.restaurantId);
      const row = await this.repository.findByDate(db, actor.restaurantId, date);
      if (row?.status !== 'CLOSED') throw new ConflictException('This business day is not closed');
      const latest = await this.repository.latestClosedDate(db, actor.restaurantId);
      if (latest !== date) {
        throw new ConflictException('Only the most recent closed day can be reopened');
      }
      const reopened = await this.repository.markReopened(db, row.id, {
        reopenedAt: new Date(),
        reopenedByUserId: actor.userId,
        reopenReason: input.reason,
      });
      await this.repository.addEvent(db, {
        restaurantId: actor.restaurantId,
        dayClosingId: row.id,
        kind: 'REOPENED',
        actorId: actor.userId,
        reason: input.reason,
        data: {},
      });
      return toRecord(reopened, restaurant);
    });
  }

  /** The stored closing for one business date. */
  get(actor: Actor, date: string): Promise<DayClosingRecord> {
    return this.repository.read(async (db) => {
      const restaurant = await this.requireRestaurant(db, actor.restaurantId);
      const row = await this.repository.findByDate(db, actor.restaurantId, date);
      if (!row) throw new NotFoundException('No closing for this business day');
      return toRecord(row, restaurant);
    });
  }

  /** The stored closing by record id, for the thermal printer. */
  getById(actor: Actor, id: string): Promise<DayClosingRecord> {
    return this.repository.read(async (db) => {
      const restaurant = await this.requireRestaurant(db, actor.restaurantId);
      const row = await this.repository.findById(db, actor.restaurantId, id);
      if (!row) throw new NotFoundException('No closing found');
      return toRecord(row, restaurant);
    });
  }

  /** The latest closings, newest first. */
  list(actor: Actor): Promise<DayClosingList> {
    return this.repository.read(async (db) => {
      const restaurant = await this.requireRestaurant(db, actor.restaurantId);
      const rows = await this.repository.list(db, actor.restaurantId, HISTORY_LIMIT);
      return { items: rows.map((row) => toRecord(row, restaurant)) };
    });
  }

  private async requireRestaurant(
    db: DayClosingDb,
    restaurantId: string,
  ): Promise<RestaurantDayContext> {
    const restaurant = await this.repository.restaurant(db, restaurantId);
    if (!restaurant) throw new NotFoundException('Restaurant not found');
    return restaurant;
  }
}
