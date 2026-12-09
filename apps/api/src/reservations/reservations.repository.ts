import { Injectable } from '@nestjs/common';
import { Prisma, ReservationStatus } from '@rms/db';

import { PrismaService } from '../common/database/prisma.service';
import {
  findReservationGraceMinutes,
  liveReservationWhere,
} from '../common/database/reservation-scope';
import {
  reconcileTableStatus,
  reconcileTableStatuses,
  setTableLifecycleStatus,
} from '../common/database/table-lifecycle';
import { guestSelect, GuestsRepository, type GuestUpdateDetails } from './guests/guests.repository';

const reservationSelect = {
  id: true,
  guestId: true,
  orders: {
    orderBy: [{ openedAt: 'desc' as const }, { id: 'desc' as const }],
    take: 1,
    select: { bill: { select: { id: true, billNumber: true, status: true } } },
  },
  tableId: true,
  captainUserId: true,
  table: {
    select: {
      id: true,
      tableNumber: true,
      capacity: true,
      currentStatus: { select: { id: true, code: true, name: true } },
    },
  },
  createdByUserId: true,
  reservationAt: true,
  partySize: true,
  status: true,
  notes: true,
  cancellationReason: true,
  guest: {
    select: guestSelect,
  },
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.ReservationSelect;

export type ReservationRecord = Prisma.ReservationGetPayload<{ select: typeof reservationSelect }>;

export type ReservationPageFilters = {
  tableId?: string;
  status?: ReservationStatus;
  from?: Date;
  to?: Date;
  sortDirection?: 'asc' | 'desc';
  /** REST-144: only live reservations (seated, or booked and not past the grace). */
  live?: boolean;
  skip: number;
  take: number;
};

export type WalkInDetails = {
  guestName: string;
  phoneNumber: string;
  partySize: number;
  notes: string | null;
  reservationAt: Date;
  tableId: string;
};

export type BookingDetails = Omit<WalkInDetails, 'tableId'> & {
  tableId: string | null;
};

export type ReservationUpdateDetails = {
  captainUserId?: string | null;
  tableId?: string | null;
  reservationAt?: Date;
  partySize?: number;
  notes?: string | null;
};

/**
 * Overlap lookups only ever see live reservations (seated, or booked and not past their grace;
 * REST-144), so an overdue booking awaiting the no-show sweep can't block a table.
 */
export type ReservationOverlapFilters = {
  tableId: string;
  from: Date;
  to: Date;
  excludeId?: string;
};

export type ReservationTableContext = {
  findTable: (tableId: string) => Promise<{
    captainUserId: string | null;
    capacity: number;
    isActive: boolean;
    currentStatus: { code: string };
  } | null>;
  findOverlap: (
    filters: ReservationOverlapFilters,
  ) => Promise<{ id: string; reservationAt: Date } | null>;
};

export type ReservationEditContext = ReservationTableContext & {
  reservation: ReservationRecord;
  findActiveOrder: () => Promise<{ id: string } | null>;
  update: (
    data: ReservationUpdateDetails,
    guest?: GuestUpdateDetails,
  ) => Promise<ReservationRecord>;
};

@Injectable()
export class ReservationsRepository {
  constructor(
    private readonly prisma: PrismaService,
    private readonly guests: GuestsRepository,
  ) {}

  findById(restaurantId: string, id: string): Promise<ReservationRecord | null> {
    return this.prisma.reservation.findFirst({
      where: { id, restaurantId },
      select: reservationSelect,
    });
  }

  /** Keep reservation/table locks and every edit inside one tenant-scoped transaction. */
  withLockedReservation(
    restaurantId: string,
    id: string,
    edit: (context: ReservationEditContext) => Promise<ReservationRecord>,
    targetTableId?: string | null,
  ): Promise<ReservationRecord | null> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM reservations WHERE id = ${id}::uuid AND restaurant_id = ${restaurantId}::uuid FOR UPDATE`;
      const reservation = await tx.reservation.findFirst({
        where: { id, restaurantId },
        select: reservationSelect,
      });
      if (!reservation) return null;

      // Stable ordering also serializes two parties swapping tables without a lock cycle.
      const assignedIds = [reservation.tableId, targetTableId].filter(
        (tableId): tableId is string => typeof tableId === 'string',
      );
      const tableIds = [...new Set(assignedIds)].sort();
      for (const tableId of tableIds) {
        await tx.$queryRaw`SELECT id FROM restaurant_tables WHERE id = ${tableId}::uuid AND restaurant_id = ${restaurantId}::uuid FOR UPDATE`;
      }

      const updated = await edit({
        reservation,
        findActiveOrder: () =>
          tx.order.findFirst({
            where: { restaurantId, reservationId: id, status: { in: ['OPEN', 'SUBMITTED'] } },
            select: { id: true },
          }),
        ...this.tableContext(tx, restaurantId),
        update: async (data, guest) => {
          if (guest && Object.keys(guest).length > 0) {
            await this.guests.updateIn(tx, restaurantId, reservation.guestId, guest);
          }
          if (Object.keys(data).length > 0) {
            return tx.reservation.update({
              where: { id, restaurantId },
              data,
              select: reservationSelect,
            });
          }
          return tx.reservation.findFirstOrThrow({
            where: { id, restaurantId },
            select: reservationSelect,
          });
        },
      });

      // REST-143: a new time or table changes which table the booking holds right now; update
      // both tables in this transaction instead of leaving them stale until the next sweep.
      if (
        updated.tableId !== reservation.tableId ||
        updated.reservationAt.getTime() !== reservation.reservationAt.getTime()
      ) {
        const affected = [...new Set([reservation.tableId, updated.tableId])]
          .filter((tableId): tableId is string => typeof tableId === 'string')
          .sort();
        // Lock any table the edit moved to that wasn't locked up front, in the same stable order.
        for (const tableId of affected.filter((tableId) => !tableIds.includes(tableId))) {
          await tx.$queryRaw`SELECT id FROM restaurant_tables WHERE id = ${tableId}::uuid AND restaurant_id = ${restaurantId}::uuid FOR UPDATE`;
        }
        await reconcileTableStatuses(tx, restaurantId, affected);
        // Re-read so the response carries the table's reconciled status.
        return tx.reservation.findFirstOrThrow({
          where: { id, restaurantId },
          select: reservationSelect,
        });
      }
      return updated;
    });
  }

  /**
   * REST-143: staff mark a BOOKED guest who didn't turn up. The row is locked, re-checked and
   * updated in one transaction; the table keeps its id for history (NO_SHOW is not an active
   * status, so it no longer holds the table or blocks overlap checks) and is reconciled at once.
   */
  markNoShow(
    restaurantId: string,
    id: string,
    now: Date,
  ): Promise<
    | { outcome: 'marked'; reservation: ReservationRecord }
    | { outcome: 'not-found' | 'not-booked' | 'not-due' | 'active-order' }
  > {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM reservations WHERE id = ${id}::uuid AND restaurant_id = ${restaurantId}::uuid FOR UPDATE`;
      const existing = await tx.reservation.findFirst({
        where: { id, restaurantId },
        select: { id: true, tableId: true, status: true, reservationAt: true },
      });
      if (!existing) return { outcome: 'not-found' };
      if (existing.status !== ReservationStatus.BOOKED) return { outcome: 'not-booked' };
      if (existing.reservationAt.getTime() > now.getTime()) return { outcome: 'not-due' };

      if (existing.tableId) {
        await tx.$queryRaw`SELECT id FROM restaurant_tables WHERE id = ${existing.tableId}::uuid AND restaurant_id = ${restaurantId}::uuid FOR UPDATE`;
      }
      const activeOrder = await tx.order.findFirst({
        where: { restaurantId, reservationId: id, status: { in: ['OPEN', 'SUBMITTED'] } },
        select: { id: true },
      });
      if (activeOrder) return { outcome: 'active-order' };

      await tx.reservation.update({
        where: { id, restaurantId },
        data: { status: ReservationStatus.NO_SHOW },
        select: { id: true },
      });
      if (existing.tableId) await reconcileTableStatus(tx, restaurantId, existing.tableId);
      const reservation = await tx.reservation.findFirstOrThrow({
        where: { id, restaurantId },
        select: reservationSelect,
      });
      return { outcome: 'marked', reservation };
    });
  }

  private tableContext(
    tx: Prisma.TransactionClient,
    restaurantId: string,
  ): ReservationTableContext {
    return {
      findTable: (tableId) =>
        tx.restaurantTable.findFirst({
          where: { id: tableId, restaurantId },
          select: {
            captainUserId: true,
            capacity: true,
            isActive: true,
            currentStatus: { select: { code: true } },
          },
        }),
      findOverlap: (filters) => this.findOverlapIn(tx, restaurantId, filters),
    };
  }

  private async findOverlapIn(
    tx: Prisma.TransactionClient,
    restaurantId: string,
    filters: ReservationOverlapFilters,
  ): Promise<{ id: string; reservationAt: Date } | null> {
    const graceMinutes = await findReservationGraceMinutes(tx, restaurantId);
    return tx.reservation.findFirst({
      where: {
        restaurantId,
        tableId: filters.tableId,
        ...liveReservationWhere(new Date(), graceMinutes),
        ...(filters.excludeId && { id: { not: filters.excludeId } }),
        reservationAt: { gt: filters.from, lt: filters.to },
      },
      orderBy: [{ reservationAt: 'asc' }, { id: 'asc' }],
      select: { id: true, reservationAt: true },
    });
  }

  cancel(
    restaurantId: string,
    id: string,
    allowedStatuses: ReservationStatus[],
    cancellationReason: string | null,
  ): Promise<
    | { outcome: 'cancelled'; reservation: ReservationRecord }
    | { outcome: 'active-order' | 'not-found' | 'terminal' }
  > {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM reservations WHERE id = ${id}::uuid AND restaurant_id = ${restaurantId}::uuid FOR UPDATE`;
      const existing = await tx.reservation.findFirst({
        where: { id, restaurantId },
        select: { id: true, tableId: true, status: true },
      });
      if (!existing) return { outcome: 'not-found' };
      if (!allowedStatuses.includes(existing.status)) return { outcome: 'terminal' };

      if (existing.tableId) {
        await tx.$queryRaw`SELECT id FROM restaurant_tables WHERE id = ${existing.tableId}::uuid AND restaurant_id = ${restaurantId}::uuid FOR UPDATE`;
      }

      const activeOrder = await tx.order.findFirst({
        where: {
          restaurantId,
          status: { in: ['OPEN', 'SUBMITTED'] },
          OR: [
            { reservationId: existing.id },
            ...(existing.tableId ? [{ tableId: existing.tableId }] : []),
          ],
        },
        select: { id: true },
      });
      if (activeOrder) return { outcome: 'active-order' };

      const reservation = await tx.reservation.update({
        where: { id, restaurantId },
        data: { status: 'CANCELLED', tableId: null, cancellationReason },
        select: reservationSelect,
      });
      if (existing.tableId) {
        await reconcileTableStatus(tx, restaurantId, existing.tableId);
      }
      return { outcome: 'cancelled', reservation };
    });
  }

  async findPage(
    restaurantId: string,
    filters: ReservationPageFilters,
  ): Promise<{ items: ReservationRecord[]; total: number }> {
    const live = filters.live
      ? liveReservationWhere(
          new Date(),
          await findReservationGraceMinutes(this.prisma, restaurantId),
        )
      : undefined;
    const where: Prisma.ReservationWhereInput = {
      restaurantId,
      ...(live && { AND: [live] }),
      ...(filters.status && { status: filters.status }),
      ...(filters.tableId && { tableId: filters.tableId }),
      ...((filters.from || filters.to) && {
        reservationAt: {
          ...(filters.from && { gte: filters.from }),
          ...(filters.to && { lte: filters.to }),
        },
      }),
    };

    const [items, total] = await this.prisma.$transaction([
      this.prisma.reservation.findMany({
        where,
        select: reservationSelect,
        orderBy: [{ reservationAt: filters.sortDirection ?? 'desc' }, { id: 'asc' }],
        skip: filters.skip,
        take: filters.take,
      }),
      this.prisma.reservation.count({ where }),
    ]);

    return { items, total };
  }

  createWalkIn(
    restaurantId: string,
    createdByUserId: string,
    details: WalkInDetails,
    validate: (context: ReservationTableContext) => Promise<{ captainUserId: string | null }>,
  ): Promise<ReservationRecord> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM restaurant_tables WHERE id = ${details.tableId}::uuid AND restaurant_id = ${restaurantId}::uuid FOR UPDATE`;
      const { captainUserId } = await validate(this.tableContext(tx, restaurantId));

      const guest = await this.guests.findOrCreate(
        tx,
        restaurantId,
        details.guestName,
        details.phoneNumber,
      );

      await setTableLifecycleStatus(tx, restaurantId, details.tableId, 'OCCUPIED', createdByUserId);

      return tx.reservation.create({
        data: {
          restaurantId,
          guestId: guest.id,
          tableId: details.tableId,
          captainUserId,
          createdByUserId,
          reservationAt: details.reservationAt,
          partySize: details.partySize,
          status: ReservationStatus.SEATED,
          notes: details.notes,
        },
        select: reservationSelect,
      });
    });
  }

  /**
   * Books a future reservation. When a table is given, the table row is locked
   * for the duration of the transaction so concurrent bookings for it serialise
   * and the overlap check cannot be raced.
   */
  createBooking(
    restaurantId: string,
    createdByUserId: string,
    details: BookingDetails,
    validate: (context: ReservationTableContext) => Promise<{ captainUserId: string | null }>,
  ): Promise<ReservationRecord> {
    return this.prisma.$transaction(async (tx) => {
      if (details.tableId) {
        await tx.$queryRaw`SELECT id FROM restaurant_tables WHERE id = ${details.tableId}::uuid AND restaurant_id = ${restaurantId}::uuid FOR UPDATE`;
      }

      const { captainUserId } = await validate(this.tableContext(tx, restaurantId));

      const guest = await this.guests.findOrCreate(
        tx,
        restaurantId,
        details.guestName,
        details.phoneNumber,
      );

      const reservation = await tx.reservation.create({
        data: {
          restaurantId,
          guestId: guest.id,
          tableId: details.tableId,
          captainUserId,
          createdByUserId,
          reservationAt: details.reservationAt,
          partySize: details.partySize,
          status: ReservationStatus.BOOKED,
          notes: details.notes,
        },
        select: reservationSelect,
      });
      // REST-143: a booking already inside its hold window shows Reserved now, not after the
      // next sweep. Re-read so the response carries the table's updated status.
      if (details.tableId) {
        await reconcileTableStatus(tx, restaurantId, details.tableId);
        return tx.reservation.findFirstOrThrow({
          where: { id: reservation.id, restaurantId },
          select: reservationSelect,
        });
      }
      return reservation;
    });
  }
}
