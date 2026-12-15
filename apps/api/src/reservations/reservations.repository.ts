import { Injectable } from '@nestjs/common';
import { Prisma, ReservationStatus } from '@rms/db';

import { PrismaService } from '../common/database/prisma.service';
import {
  findReservationGraceMinutes,
  liveReservationWhere,
} from '../common/database/reservation-scope';
import {
  linkMergedTables,
  lockTables,
  reconcileTableStatus,
  reconcileTableStatuses,
  releaseMergedTables,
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
  secondaryTables: {
    orderBy: { table: { tableNumber: 'asc' as const } },
    select: {
      table: {
        select: {
          id: true,
          tableNumber: true,
          capacity: true,
          currentStatus: { select: { id: true, code: true, name: true } },
        },
      },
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
  /** Merged same-section tables beside the primary `tableId` (REST-117). */
  secondaryTableIds: string[];
};

export type BookingDetails = Omit<WalkInDetails, 'tableId'> & {
  tableId: string | null;
};

/** What the service decided inside a walk-in/booking transaction. */
export type IntakeDecision = {
  captainUserId: string | null;
  /** Set when a phone proof was spent for this intake; null for an already verified guest. */
  phoneVerifiedAt: Date | null;
};

export type ReservationUpdateDetails = {
  captainUserId?: string | null;
  tableId?: string | null;
  /** Replaces the merged tables; the reservation's tables are then reconciled. */
  secondaryTableIds?: string[];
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
  /** The open transaction, for collaborators that must write inside it (phone proofs). */
  tx: Prisma.TransactionClient;
  findGuestByPhone: (phoneNumber: string) => Promise<{ phoneVerifiedAt: Date | null } | null>;
  findTable: (tableId: string) => Promise<{
    id: string;
    sectionId: string;
    tableNumber: string;
    mergedIntoTableId: string | null;
    captainUserId: string | null;
    capacity: number;
    isActive: boolean;
    currentStatus: { code: string };
  } | null>;
  findOverlap: (
    filters: ReservationOverlapFilters,
  ) => Promise<{ id: string; reservationAt: Date } | null>;
};

/** The open visit a walk-in was meant to attach to closed or got claimed first. */
export class OpenVisitChangedError extends Error {
  constructor() {
    super('The open order at this table changed. Refresh and try again.');
  }
}

export type OpenVisit = {
  order: { id: string; reservationId: string | null } | null;
  /** The table's open QR visit, with the phones that joined it. */
  qrSession: {
    id: string;
    reservationId: string | null;
    guests: { displayName: string; phoneNumber: string }[];
  } | null;
  hasSeatedParty: boolean;
};

/** What a walk-in claims: the guests already at the table's QR visit and/or its open order. */
export type WalkInAttachment = { orderId: string | null; qrSessionId: string | null };

export type WalkInTableContext = ReservationTableContext & {
  /** The table's open order, its QR visit and whether a party is SEATED there (table locked). */
  findOpenVisit: (tableId: string) => Promise<OpenVisit>;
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
    targetTableIds: string[] = [],
  ): Promise<ReservationRecord | null> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM reservations WHERE id = ${id}::uuid AND restaurant_id = ${restaurantId}::uuid FOR UPDATE`;
      const reservation = await tx.reservation.findFirst({
        where: { id, restaurantId },
        select: reservationSelect,
      });
      if (!reservation) return null;

      // Stable ordering also serializes two parties swapping tables without a lock cycle.
      const heldTableIds = heldTables(reservation);
      await lockTables(tx, restaurantId, [...heldTableIds, ...targetTableIds]);

      const updated = await edit({
        reservation,
        findActiveOrder: () =>
          tx.order.findFirst({
            where: { restaurantId, reservationId: id, status: { in: ['OPEN', 'SUBMITTED'] } },
            select: { id: true },
          }),
        ...this.tableContext(tx, restaurantId),
        update: async ({ secondaryTableIds, ...data }, guest) => {
          if (guest && Object.keys(guest).length > 0) {
            await this.guests.updateIn(tx, restaurantId, reservation.guestId, guest);
          }
          if (secondaryTableIds) {
            const primaryTableId = data.tableId !== undefined ? data.tableId : reservation.tableId;
            const updated = await tx.reservation.update({
              where: { id, restaurantId },
              data: {
                ...data,
                secondaryTables: {
                  deleteMany: {},
                  create: secondaryTableIds.map((tableId) => ({ restaurantId, tableId })),
                },
              },
              select: reservationSelect,
            });
            // A seated party's tables are merged right now, so move the live links with them.
            if (reservation.status === 'SEATED') {
              if (reservation.tableId)
                await releaseMergedTables(tx, restaurantId, reservation.tableId);
              if (primaryTableId) {
                await linkMergedTables(tx, restaurantId, primaryTableId, secondaryTableIds);
              }
            }
            for (const tableId of new Set([...heldTableIds, ...heldTables(updated)])) {
              await reconcileTableStatus(tx, restaurantId, tableId);
            }
            return updated;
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
      // every table it held or now holds in this transaction instead of leaving them stale
      // until the next sweep.
      if (
        updated.tableId !== reservation.tableId ||
        updated.reservationAt.getTime() !== reservation.reservationAt.getTime()
      ) {
        const affected = [...new Set([...heldTableIds, ...heldTables(updated)])];
        // Lock any table the edit moved to that wasn't locked up front, in the same stable order.
        await lockTables(tx, restaurantId, affected);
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
      tx,
      findGuestByPhone: (phoneNumber) => this.guests.findByPhoneInTx(tx, restaurantId, phoneNumber),
      findTable: (tableId) =>
        tx.restaurantTable.findFirst({
          where: { id: tableId, restaurantId },
          select: {
            id: true,
            sectionId: true,
            tableNumber: true,
            mergedIntoTableId: true,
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
        // A booking holds its primary and every merged table (REST-117).
        AND: [
          {
            OR: [
              { tableId: filters.tableId },
              { secondaryTables: { some: { tableId: filters.tableId } } },
            ],
          },
          liveReservationWhere(new Date(), graceMinutes),
        ],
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
        select: {
          id: true,
          tableId: true,
          status: true,
          secondaryTables: { select: { table: { select: { id: true } } } },
        },
      });
      if (!existing) return { outcome: 'not-found' };
      if (!allowedStatuses.includes(existing.status)) return { outcome: 'terminal' };

      const heldTableIds = heldTables(existing);
      await lockTables(tx, restaurantId, heldTableIds);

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
        data: {
          status: 'CANCELLED',
          tableId: null,
          cancellationReason,
          secondaryTables: { deleteMany: {} },
        },
        select: reservationSelect,
      });
      if (existing.status === 'SEATED' && existing.tableId) {
        await releaseMergedTables(tx, restaurantId, existing.tableId);
      }
      for (const tableId of heldTableIds) {
        await reconcileTableStatus(tx, restaurantId, tableId);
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
    validate: (
      context: WalkInTableContext,
    ) => Promise<IntakeDecision & { attach: WalkInAttachment | null }>,
  ): Promise<ReservationRecord> {
    return this.prisma.$transaction(async (tx) => {
      await lockTables(tx, restaurantId, [details.tableId, ...details.secondaryTableIds]);
      const { captainUserId, attach, phoneVerifiedAt } = await validate({
        ...this.tableContext(tx, restaurantId),
        findOpenVisit: async (tableId) => {
          const [order, qrSession, seated] = await Promise.all([
            tx.order.findFirst({
              where: { restaurantId, tableId, status: { in: ['OPEN', 'SUBMITTED'] } },
              select: { id: true, reservationId: true },
              orderBy: [{ openedAt: 'asc' }, { id: 'asc' }],
            }),
            tx.qrSession.findFirst({
              where: { restaurantId, tableId, status: 'OPEN' },
              select: {
                id: true,
                reservationId: true,
                guests: {
                  select: { displayName: true, guest: { select: { phoneNumber: true } } },
                  orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
                },
              },
            }),
            tx.reservation.findFirst({
              where: { restaurantId, tableId, status: 'SEATED' },
              select: { id: true },
            }),
          ]);
          return {
            order,
            qrSession: qrSession && {
              id: qrSession.id,
              reservationId: qrSession.reservationId,
              guests: qrSession.guests.map((guest) => ({
                displayName: guest.displayName,
                phoneNumber: guest.guest.phoneNumber,
              })),
            },
            hasSeatedParty: seated !== null,
          };
        },
      });

      const guest = await this.guests.findOrCreate(
        tx,
        restaurantId,
        details.guestName,
        details.phoneNumber,
        phoneVerifiedAt,
      );

      // Seating a merged party links every table to the primary and occupies them together,
      // including tables already linked to it by an earlier "Merge only".
      await linkMergedTables(tx, restaurantId, details.tableId, details.secondaryTableIds);
      const linked = await tx.restaurantTable.findMany({
        where: { restaurantId, mergedIntoTableId: details.tableId },
        select: { id: true },
      });
      for (const tableId of [details.tableId, ...linked.map((table) => table.id)]) {
        await setTableLifecycleStatus(tx, restaurantId, tableId, 'OCCUPIED', createdByUserId);
      }

      const reservation = await tx.reservation.create({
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
          secondaryTables: {
            create: details.secondaryTableIds.map((tableId) => ({ restaurantId, tableId })),
          },
        },
        select: reservationSelect,
      });
      if (attach?.qrSessionId) {
        const { count } = await tx.qrSession.updateMany({
          where: {
            id: attach.qrSessionId,
            restaurantId,
            tableId: details.tableId,
            status: 'OPEN',
            reservationId: null,
          },
          data: { reservationId: reservation.id },
        });
        if (count === 0) throw new OpenVisitChangedError();
      }
      if (attach?.orderId) {
        // Lock order: table (held) → order. The new reservation row isn't visible to anyone yet.
        await tx.$queryRaw`SELECT id FROM orders WHERE id = ${attach.orderId}::uuid AND restaurant_id = ${restaurantId}::uuid FOR UPDATE`;
        const { count } = await tx.order.updateMany({
          where: {
            id: attach.orderId,
            restaurantId,
            tableId: details.tableId,
            reservationId: null,
            status: { in: ['OPEN', 'SUBMITTED'] },
          },
          data: { reservationId: reservation.id },
        });
        if (count === 0) throw new OpenVisitChangedError();
      }
      return reservation;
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
    validate: (context: ReservationTableContext) => Promise<IntakeDecision>,
  ): Promise<ReservationRecord> {
    return this.prisma.$transaction(async (tx) => {
      if (details.tableId) {
        await lockTables(tx, restaurantId, [details.tableId, ...details.secondaryTableIds]);
      }

      const { captainUserId, phoneVerifiedAt } = await validate(
        this.tableContext(tx, restaurantId),
      );

      const guest = await this.guests.findOrCreate(
        tx,
        restaurantId,
        details.guestName,
        details.phoneNumber,
        phoneVerifiedAt,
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
          ...(details.tableId && {
            secondaryTables: {
              create: details.secondaryTableIds.map((tableId) => ({ restaurantId, tableId })),
            },
          }),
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

/** Primary plus merged tables a reservation currently holds. */
function heldTables(reservation: {
  tableId: string | null;
  secondaryTables: { table: { id: string } }[];
}): string[] {
  return [
    ...(reservation.tableId ? [reservation.tableId] : []),
    ...reservation.secondaryTables.map((link) => link.table.id),
  ];
}
