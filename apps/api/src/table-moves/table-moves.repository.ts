import { Injectable } from '@nestjs/common';
import { Prisma } from '@rms/db';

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

const ACTIVE_ORDER_STATUSES = ['OPEN', 'SUBMITTED'] as const;

const tableSelect = {
  id: true,
  tableNumber: true,
  capacity: true,
  isActive: true,
  captainUserId: true,
  section: { select: { id: true, name: true, sortOrder: true } },
  currentStatus: { select: { code: true, name: true } },
  captain: { select: { id: true, name: true } },
} satisfies Prisma.RestaurantTableSelect;

export type MoveTableRecord = Prisma.RestaurantTableGetPayload<{ select: typeof tableSelect }>;

const reservationSelect = {
  id: true,
  tableId: true,
  captainUserId: true,
  status: true,
  partySize: true,
  reservationAt: true,
  updatedAt: true,
  guest: { select: { guestName: true } },
  captain: { select: { id: true, name: true } },
} satisfies Prisma.ReservationSelect;

export type MoveReservationRecord = Prisma.ReservationGetPayload<{
  select: typeof reservationSelect;
}>;

export type MoveOrderRecord = {
  id: string;
  reservationId: string | null;
  guestCount: number | null;
  openedAt: Date;
  itemCount: number;
};

export type MoveSessionRecord = {
  id: string;
  reservationId: string | null;
  guestCount: number;
  roundCount: number;
};

/** Everything sitting on one table (or held by one booking) that a move would carry. */
export type MoveParty = {
  kind: 'BOOKED' | 'SEATED';
  fromTable: MoveTableRecord;
  reservation: MoveReservationRecord | null;
  order: MoveOrderRecord | null;
  session: MoveSessionRecord | null;
};

export type ClashRecord = {
  tableId: string;
  guestName: string;
  partySize: number;
  reservationAt: Date;
  status: 'BOOKED' | 'SEATED';
};

export type MoveWrite = {
  toTableId: string;
  /** Captain that owns the party after the move (null only when nobody did before either). */
  captainUserId: string | null;
  /** Give the destination table this captain because it has none (seated moves). */
  assignTableCaptain: boolean;
  previousCaptainUserId: string | null;
  actorUserId: string;
  reason: string | null;
  now: Date;
};

export type MoveResult = {
  fromTable: MoveTableRecord;
  toTable: MoveTableRecord;
  sessionIds: string[];
  qrGuestsMoved: number;
};

/** A lock or re-check failed inside the transaction; the service maps it to an HTTP error. */
export class MoveConflictError extends Error {
  constructor(
    readonly kind:
      | 'party-gone'
      | 'reservation-not-active'
      | 'table-not-found'
      | 'unconfirmed-qr-party'
      | 'same-table'
      | 'destination-unavailable',
    readonly detail?: MoveUnavailable,
  ) {
    super(kind);
    this.name = 'MoveConflictError';
  }
}

export type MoveUnavailable = {
  reason:
    | 'INACTIVE'
    | 'OCCUPIED'
    | 'NEEDS_CLEANING'
    | 'NOT_AVAILABLE'
    | 'BOOKING_CLASH'
    | 'TOO_SMALL'
    | 'QR_SESSION_OPEN';
  clash: ClashRecord | null;
};

@Injectable()
export class TableMovesRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** Active tables of the restaurant with section, status and captain, for the picker. */
  findTables(restaurantId: string): Promise<MoveTableRecord[]> {
    return this.prisma.restaurantTable.findMany({
      where: { restaurantId, isActive: true },
      select: tableSelect,
      orderBy: [{ section: { sortOrder: 'asc' } }, { tableNumber: 'asc' }],
    });
  }

  /** Live booked or seated reservations whose service window overlaps `[from, to]`, per table. */
  async findClashes(
    restaurantId: string,
    window: { from: Date; to: Date },
    excludeReservationId: string | null,
    db: Prisma.TransactionClient = this.prisma,
  ): Promise<ClashRecord[]> {
    // REST-144: only live reservations clash; an overdue booking awaiting the no-show sweep doesn't.
    const graceMinutes = await findReservationGraceMinutes(db, restaurantId);
    const rows = await db.reservation.findMany({
      where: {
        restaurantId,
        tableId: { not: null },
        ...liveReservationWhere(new Date(), graceMinutes),
        reservationAt: { gt: window.from, lt: window.to },
        ...(excludeReservationId && { id: { not: excludeReservationId } }),
      },
      select: {
        tableId: true,
        partySize: true,
        reservationAt: true,
        status: true,
        guest: { select: { guestName: true } },
      },
      orderBy: [{ reservationAt: 'asc' }, { id: 'asc' }],
    });
    return rows.map((row) => ({
      tableId: row.tableId as string,
      guestName: row.guest.guestName,
      partySize: row.partySize,
      reservationAt: row.reservationAt,
      status: row.status as 'BOOKED' | 'SEATED',
    }));
  }

  /** Tables that already carry an open guest QR session. */
  async findTablesWithOpenSession(
    restaurantId: string,
    db: Prisma.TransactionClient = this.prisma,
  ): Promise<Set<string>> {
    const rows = await db.qrSession.findMany({
      where: { restaurantId, status: 'OPEN' },
      select: { tableId: true },
    });
    return new Set(rows.map((row) => row.tableId));
  }

  /** The visit on a table: its SEATED reservation, active order and open QR session, if any. */
  findSeatedParty(restaurantId: string, tableId: string): Promise<MoveParty | null> {
    return this.loadSeatedParty(this.prisma, restaurantId, tableId);
  }

  findReservation(
    restaurantId: string,
    reservationId: string,
  ): Promise<MoveReservationRecord | null> {
    return this.prisma.reservation.findFirst({
      where: { id: reservationId, restaurantId },
      select: reservationSelect,
    });
  }

  findTable(restaurantId: string, tableId: string): Promise<MoveTableRecord | null> {
    return this.prisma.restaurantTable.findFirst({
      where: { id: tableId, restaurantId },
      select: tableSelect,
    });
  }

  /**
   * Moves a seated visit. Lock order matches `ReservationsRepository.withLockedReservation`:
   * reservation first, then both tables by id, then the order and session rows, so a concurrent
   * assign, move or seat serializes instead of deadlocking. Everything is re-read under the locks.
   */
  moveSeated(
    restaurantId: string,
    fromTableId: string,
    write: MoveWrite,
    check: (
      party: MoveParty,
      destination: MoveTableRecord,
      tx: Prisma.TransactionClient,
    ) => Promise<void>,
  ): Promise<MoveResult & { party: MoveParty }> {
    return this.prisma.$transaction(async (tx) => {
      const seated = await tx.reservation.findFirst({
        where: { restaurantId, tableId: fromTableId, status: 'SEATED' },
        select: { id: true },
        orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
      });
      if (seated) {
        await tx.$queryRaw`SELECT id FROM reservations WHERE id = ${seated.id}::uuid AND restaurant_id = ${restaurantId}::uuid FOR UPDATE`;
      }
      await this.lockTables(tx, restaurantId, [fromTableId, write.toTableId]);

      const party = await this.loadSeatedParty(tx, restaurantId, fromTableId);
      if (!party) throw new MoveConflictError('party-gone');
      // The seated reservation found before locking must still be the one on this table.
      if ((party.reservation?.id ?? null) !== (seated?.id ?? null)) {
        throw new MoveConflictError('party-gone');
      }
      // A shared table number doesn't establish that the QR visit belongs to the seated party.
      if (
        party.reservation &&
        party.session &&
        party.session.reservationId !== party.reservation.id
      ) {
        throw new MoveConflictError('unconfirmed-qr-party');
      }
      if (party.order) {
        await tx.$queryRaw`SELECT id FROM orders WHERE id = ${party.order.id}::uuid AND restaurant_id = ${restaurantId}::uuid FOR UPDATE`;
      }
      if (party.session) {
        await tx.$queryRaw`SELECT id FROM qr_sessions WHERE id = ${party.session.id}::uuid AND restaurant_id = ${restaurantId}::uuid FOR UPDATE`;
      }

      const destination = await tx.restaurantTable.findFirst({
        where: { id: write.toTableId, restaurantId },
        select: tableSelect,
      });
      if (!destination) throw new MoveConflictError('table-not-found');
      await check(party, destination, tx);

      const { toTableId, now } = write;
      if (write.assignTableCaptain && write.captainUserId) {
        await tx.restaurantTable.update({
          where: { id: toTableId, restaurantId },
          data: { captainUserId: write.captainUserId },
        });
      }
      if (party.reservation) {
        await tx.reservation.update({
          where: { id: party.reservation.id, restaurantId },
          data: { tableId: toTableId, captainUserId: write.captainUserId },
        });
      }
      if (party.order) {
        // KOTs and the bill hang off the order, so tickets and the bill now print the new table.
        await tx.order.update({
          where: { id: party.order.id, restaurantId },
          data: { tableId: toTableId },
        });
      }
      let qrGuestsMoved = 0;
      if (party.session) {
        await tx.qrSession.update({
          where: { id: party.session.id },
          data: { tableId: toTableId },
        });
        await tx.qrRound.updateMany({
          where: { restaurantId, sessionId: party.session.id },
          data: { tableId: toTableId },
        });
        if (write.captainUserId) {
          await tx.qrRound.updateMany({
            where: {
              restaurantId,
              sessionId: party.session.id,
              status: 'AWAITING_APPROVAL',
              ownerCaptainUserId: { not: write.captainUserId },
            },
            data: {
              ownerCaptainUserId: write.captainUserId,
              reassignedFromUserId: write.previousCaptainUserId,
              reassignedAt: now,
            },
          });
        }
        await tx.qrAlert.updateMany({
          where: {
            restaurantId,
            status: 'OPEN',
            round: { sessionId: party.session.id },
          },
          data: { tableId: toTableId },
        });
        qrGuestsMoved = party.session.guestCount;
      }

      // The old table needs cleaning once anything was ordered or a guest phone joined there.
      const used = (party.order?.itemCount ?? 0) > 0 || party.session !== null;
      await setTableLifecycleStatus(
        tx,
        restaurantId,
        fromTableId,
        used ? 'NEEDS_CLEANING' : 'AVAILABLE',
        write.actorUserId,
      );
      if (!used) await reconcileTableStatus(tx, restaurantId, fromTableId);
      await setTableLifecycleStatus(tx, restaurantId, toTableId, 'OCCUPIED', write.actorUserId);

      await tx.tableMoveLog.create({
        data: {
          restaurantId,
          reservationId: party.reservation?.id ?? null,
          orderId: party.order?.id ?? null,
          qrSessionId: party.session?.id ?? null,
          fromTableId,
          toTableId,
          fromCaptainUserId: write.previousCaptainUserId,
          toCaptainUserId: write.captainUserId,
          actorUserId: write.actorUserId,
          reason: write.reason,
          createdAt: now,
        },
      });

      const [fromTable, toTable] = await Promise.all([
        tx.restaurantTable.findFirstOrThrow({
          where: { id: fromTableId, restaurantId },
          select: tableSelect,
        }),
        tx.restaurantTable.findFirstOrThrow({
          where: { id: toTableId, restaurantId },
          select: tableSelect,
        }),
      ]);
      return {
        party,
        fromTable,
        toTable,
        sessionIds: party.session ? [party.session.id] : [],
        qrGuestsMoved,
      };
    });
  }

  /**
   * Moves a booking that has not been seated: only the held table (and its captain) change, then
   * both tables' lifecycle statuses are reconciled for the hold window.
   */
  moveBooked(
    restaurantId: string,
    reservationId: string,
    write: MoveWrite,
    check: (
      reservation: MoveReservationRecord,
      destination: MoveTableRecord,
      tx: Prisma.TransactionClient,
    ) => Promise<void>,
  ): Promise<MoveResult & { reservation: MoveReservationRecord }> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM reservations WHERE id = ${reservationId}::uuid AND restaurant_id = ${restaurantId}::uuid FOR UPDATE`;
      const reservation = await tx.reservation.findFirst({
        where: { id: reservationId, restaurantId },
        select: reservationSelect,
      });
      if (!reservation) throw new MoveConflictError('party-gone');
      if (reservation.status !== 'BOOKED') throw new MoveConflictError('reservation-not-active');
      const fromTableId = reservation.tableId;
      if (!fromTableId) throw new MoveConflictError('party-gone');
      await this.lockTables(tx, restaurantId, [fromTableId, write.toTableId]);

      const destination = await tx.restaurantTable.findFirst({
        where: { id: write.toTableId, restaurantId },
        select: tableSelect,
      });
      if (!destination) throw new MoveConflictError('table-not-found');
      await check(reservation, destination, tx);

      await tx.reservation.update({
        where: { id: reservationId, restaurantId },
        data: { tableId: write.toTableId, captainUserId: write.captainUserId },
      });
      await reconcileTableStatuses(tx, restaurantId, [fromTableId, write.toTableId]);
      await tx.tableMoveLog.create({
        data: {
          restaurantId,
          reservationId,
          fromTableId,
          toTableId: write.toTableId,
          fromCaptainUserId: write.previousCaptainUserId,
          toCaptainUserId: write.captainUserId,
          actorUserId: write.actorUserId,
          reason: write.reason,
          createdAt: write.now,
        },
      });

      const [fromTable, toTable] = await Promise.all([
        tx.restaurantTable.findFirstOrThrow({
          where: { id: fromTableId, restaurantId },
          select: tableSelect,
        }),
        tx.restaurantTable.findFirstOrThrow({
          where: { id: write.toTableId, restaurantId },
          select: tableSelect,
        }),
      ]);
      return { reservation, fromTable, toTable, sessionIds: [], qrGuestsMoved: 0 };
    });
  }

  /** Display names for captain notifications. */
  async findUserName(restaurantId: string, userId: string | null): Promise<string | null> {
    if (!userId) return null;
    const user = await this.prisma.user.findFirst({
      where: { id: userId, restaurantId },
      select: { name: true },
    });
    return user?.name ?? null;
  }

  private async lockTables(
    tx: Prisma.TransactionClient,
    restaurantId: string,
    tableIds: string[],
  ): Promise<void> {
    for (const tableId of [...new Set(tableIds)].sort()) {
      await tx.$queryRaw`SELECT id FROM restaurant_tables WHERE id = ${tableId}::uuid AND restaurant_id = ${restaurantId}::uuid FOR UPDATE`;
    }
  }

  private async loadSeatedParty(
    db: Prisma.TransactionClient,
    restaurantId: string,
    tableId: string,
  ): Promise<MoveParty | null> {
    const fromTable = await db.restaurantTable.findFirst({
      where: { id: tableId, restaurantId },
      select: tableSelect,
    });
    if (!fromTable) return null;
    const [reservation, order, session] = await Promise.all([
      db.reservation.findFirst({
        where: { restaurantId, tableId, status: 'SEATED' },
        select: reservationSelect,
        orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
      }),
      db.order.findFirst({
        where: {
          restaurantId,
          tableId,
          status: { in: [...ACTIVE_ORDER_STATUSES] },
          deletedAt: null,
        },
        select: {
          id: true,
          reservationId: true,
          guestCount: true,
          openedAt: true,
          _count: { select: { items: true } },
        },
        orderBy: [{ openedAt: 'asc' }, { id: 'asc' }],
      }),
      db.qrSession.findFirst({
        where: { restaurantId, tableId, status: 'OPEN' },
        select: {
          id: true,
          reservationId: true,
          _count: { select: { guests: true, rounds: true } },
        },
      }),
    ]);
    if (!reservation && !order && !session) return null;
    return {
      kind: 'SEATED',
      fromTable,
      reservation,
      order: order
        ? {
            id: order.id,
            reservationId: order.reservationId,
            guestCount: order.guestCount,
            openedAt: order.openedAt,
            itemCount: order._count.items,
          }
        : null,
      session: session
        ? {
            id: session.id,
            reservationId: session.reservationId,
            guestCount: session._count.guests,
            roundCount: session._count.rounds,
          }
        : null,
    };
  }
}
