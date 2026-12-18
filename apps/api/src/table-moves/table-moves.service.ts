import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type {
  MoveTableRequest,
  MoveTableResponse,
  TableMoveOption,
  TableMoveOptionsQuery,
  TableMoveOptionsResponse,
  TableMoveParty,
} from '@rms/api-contract';
import { NotificationEntity, NotificationType, type Prisma } from '@rms/db';
import { getReservationOverlapWindow, hasOverlap, RESERVATION_DURATION_MINUTES } from '@rms/shared';

import type { Actor } from '../common/auth/authenticated-request';
import { errorDiagnostics } from '../common/logging/error-diagnostics';
import { NotificationsService } from '../notifications/notifications.service';
import { QrRealtimePublisher } from '../notifications/qr-realtime.publisher';
import {
  type ClashRecord,
  MoveConflictError,
  type MoveParty,
  type MoveResult,
  type MoveTableRecord,
  type MoveUnavailable,
  TableMovesRepository,
} from './table-moves.repository';

/** What the destination check needs to know about the party being moved. */
type Eligibility = {
  kind: 'BOOKED' | 'SEATED';
  partySize: number | null;
  /** Start of the 90-minute window the party needs: now when seated, the booking time when booked. */
  windowStart: Date;
};

/**
 * Why `table` can't take the party, or null when it can. Seated parties need a table that is
 * AVAILABLE right now; booked parties only need capacity and a free window at their time.
 */
export function unavailableReason(
  table: Pick<MoveTableRecord, 'capacity' | 'isActive'> & { currentStatus: { code: string } },
  party: Eligibility,
  clash: ClashRecord | null,
  hasOpenSession: boolean,
): MoveUnavailable | null {
  if (!table.isActive) return { reason: 'INACTIVE', clash: null };
  if (party.kind === 'SEATED') {
    const code = table.currentStatus.code;
    if (code === 'OCCUPIED') return { reason: 'OCCUPIED', clash: null };
    if (code === 'NEEDS_CLEANING') return { reason: 'NEEDS_CLEANING', clash: null };
    if (code !== 'AVAILABLE') {
      return clash ? { reason: 'BOOKING_CLASH', clash } : { reason: 'NOT_AVAILABLE', clash: null };
    }
    if (hasOpenSession) return { reason: 'QR_SESSION_OPEN', clash: null };
  }
  if (clash) return { reason: 'BOOKING_CLASH', clash };
  if (party.partySize !== null && party.partySize > table.capacity) {
    return { reason: 'TOO_SMALL', clash: null };
  }
  return null;
}

/** Captain that owns the party after the move: the destination's, else the current one stays. */
export function resolveCaptain(
  previousCaptainUserId: string | null,
  destinationCaptainUserId: string | null,
): { captainUserId: string | null; captainChanged: boolean; assignTableCaptain: boolean } {
  const captainUserId = destinationCaptainUserId ?? previousCaptainUserId;
  return {
    captainUserId,
    captainChanged: captainUserId !== previousCaptainUserId,
    assignTableCaptain: destinationCaptainUserId === null && previousCaptainUserId !== null,
  };
}

const UNAVAILABLE_MESSAGES: Record<MoveUnavailable['reason'], string> = {
  INACTIVE: 'That table is not in use',
  OCCUPIED: 'That table is occupied. Pick another table.',
  NEEDS_CLEANING: 'That table needs cleaning first',
  NOT_AVAILABLE: 'That table is not available right now',
  BOOKING_CLASH: `That table is booked within ${RESERVATION_DURATION_MINUTES} minutes`,
  TOO_SMALL: 'That table is too small for this party',
  QR_SESSION_OPEN: 'Another guest group is using that table',
};

@Injectable()
export class TableMovesService {
  private readonly logger = new Logger(TableMovesService.name);

  constructor(
    private readonly repository: TableMovesRepository,
    private readonly notifications: NotificationsService,
    private readonly qrRealtime: QrRealtimePublisher,
  ) {}

  async options(actor: Actor, query: TableMoveOptionsQuery): Promise<TableMoveOptionsResponse> {
    const { restaurantId } = actor;
    if (Boolean(query.fromTableId) === Boolean(query.reservationId)) {
      throw new BadRequestException({ message: ['Give either fromTableId or reservationId'] });
    }
    const party = query.fromTableId
      ? await this.seatedPartyOrThrow(restaurantId, query.fromTableId)
      : await this.reservationPartyOrThrow(restaurantId, query.reservationId as string);

    const eligibility = this.eligibility(party, new Date());
    const [tables, clashes, sessionTables] = await Promise.all([
      this.repository.findTables(restaurantId),
      this.repository.findClashes(
        restaurantId,
        getReservationOverlapWindow(eligibility.windowStart),
        party.reservation?.id ?? null,
      ),
      this.repository.findTablesWithOpenSession(restaurantId),
    ]);

    const options: TableMoveOption[] = tables
      .filter((table) => table.id !== party.fromTable.id)
      .map((table) => {
        const clash = this.firstClash(clashes, table.id, eligibility.windowStart);
        const blocked = unavailableReason(table, eligibility, clash, sessionTables.has(table.id));
        return {
          id: table.id,
          tableNumber: table.tableNumber,
          capacity: table.capacity,
          section: table.section,
          status: table.currentStatus,
          captain: table.captain,
          available: blocked === null,
          // The picker only lists active tables, so INACTIVE never reaches it.
          unavailableReason: blocked
            ? blocked.reason === 'INACTIVE'
              ? 'NOT_AVAILABLE'
              : blocked.reason
            : null,
          clash: blocked?.clash
            ? {
                guestName: blocked.clash.guestName,
                partySize: blocked.clash.partySize,
                reservationAt: blocked.clash.reservationAt.toISOString(),
                status: blocked.clash.status,
              }
            : null,
        };
      });

    return { party: this.partyView(party), tables: options };
  }

  /** Move whatever is seated on `fromTableId` (reservation, order, QR session) to another table. */
  async moveSeated(
    actor: Actor,
    fromTableId: string,
    input: MoveTableRequest,
  ): Promise<MoveTableResponse> {
    if (input.toTableId === fromTableId) {
      throw new BadRequestException({ message: ['toTableId: Pick a different table'] });
    }
    const now = new Date();
    const preview = await this.seatedPartyOrThrow(actor.restaurantId, fromTableId);
    const previousCaptainUserId = this.partyCaptain(preview);
    const destination = await this.repository.findTable(actor.restaurantId, input.toTableId);
    if (!destination) throw new NotFoundException('Table not found');
    const captain = resolveCaptain(previousCaptainUserId, destination.captainUserId);

    const result = await this.run(() =>
      this.repository.moveSeated(
        actor.restaurantId,
        fromTableId,
        {
          toTableId: input.toTableId,
          captainUserId: captain.captainUserId,
          assignTableCaptain: captain.assignTableCaptain,
          previousCaptainUserId,
          actorUserId: actor.userId,
          reason: input.reason || null,
          now,
        },
        async (party, table, tx) => {
          // The captain decision was made from a snapshot; refuse if either side changed since.
          if (
            this.partyCaptain(party) !== previousCaptainUserId ||
            table.captainUserId !== destination.captainUserId
          ) {
            throw new ConflictException('This table changed while you were choosing. Try again.');
          }
          await this.assertDestination(tx, actor.restaurantId, party, table, now);
        },
      ),
    );

    const response = await this.response(actor.restaurantId, 'SEATED', result, {
      reservationId: result.party.reservation?.id ?? null,
      orderId: result.party.order?.id ?? null,
      previousCaptainUserId,
      captainUserId: captain.captainUserId,
    });
    await this.announce(actor, result, response, this.guestLabel(result.party));
    return response;
  }

  /** Move a reservation: seated ones carry their visit; booked ones change their held table. */
  async moveReservation(
    actor: Actor,
    reservationId: string,
    input: MoveTableRequest,
  ): Promise<MoveTableResponse> {
    const reservation = await this.repository.findReservation(actor.restaurantId, reservationId);
    if (!reservation) throw new NotFoundException('Reservation not found');
    if (reservation.status === 'SEATED' && reservation.tableId) {
      return this.moveSeated(actor, reservation.tableId, input);
    }
    if (reservation.status !== 'BOOKED') {
      throw new ConflictException('Only booked or seated reservations can change tables');
    }
    if (!reservation.tableId) {
      throw new ConflictException('Assign a table to this booking first');
    }
    if (input.toTableId === reservation.tableId) {
      throw new BadRequestException({ message: ['toTableId: Pick a different table'] });
    }
    const destination = await this.repository.findTable(actor.restaurantId, input.toTableId);
    if (!destination) throw new NotFoundException('Table not found');
    const previousCaptainUserId = reservation.captainUserId;
    // Booked parties keep their captain when the new table has none; the table itself is untouched.
    const captainUserId = destination.captainUserId ?? previousCaptainUserId;
    const now = new Date();

    const result = await this.run(() =>
      this.repository.moveBooked(
        actor.restaurantId,
        reservationId,
        {
          toTableId: input.toTableId,
          captainUserId,
          assignTableCaptain: false,
          previousCaptainUserId,
          actorUserId: actor.userId,
          reason: input.reason || null,
          now,
        },
        async (locked, table, tx) => {
          if (locked.tableId !== reservation.tableId) {
            throw new ConflictException('This booking changed while you were choosing. Try again.');
          }
          const party: MoveParty = {
            kind: 'BOOKED',
            fromTable: table,
            reservation: locked,
            order: null,
            session: null,
          };
          await this.assertDestination(tx, actor.restaurantId, party, table, now);
        },
      ),
    );

    const response = await this.response(actor.restaurantId, 'BOOKED', result, {
      reservationId,
      orderId: null,
      previousCaptainUserId,
      captainUserId,
    });
    await this.qrRealtime.publish(actor.restaurantId, [], {
      kind: 'table.moved',
      tableId: input.toTableId,
    });
    return response;
  }

  // -------------------------------------------------------------------------

  private async assertDestination(
    tx: Prisma.TransactionClient,
    restaurantId: string,
    party: MoveParty,
    table: MoveTableRecord,
    now: Date,
  ): Promise<void> {
    const eligibility = this.eligibility(party, now);
    const [clashes, sessionTables] = await Promise.all([
      this.repository.findClashes(
        restaurantId,
        getReservationOverlapWindow(eligibility.windowStart),
        party.reservation?.id ?? null,
        tx,
      ),
      party.kind === 'SEATED'
        ? this.repository.findTablesWithOpenSession(restaurantId, tx)
        : Promise.resolve(new Set<string>()),
    ]);
    const clash = this.firstClash(clashes, table.id, eligibility.windowStart);
    const blocked = unavailableReason(table, eligibility, clash, sessionTables.has(table.id));
    if (!blocked) return;
    if (blocked.reason === 'TOO_SMALL' || blocked.reason === 'INACTIVE') {
      throw new BadRequestException({
        message: [`toTableId: ${UNAVAILABLE_MESSAGES[blocked.reason]}`],
      });
    }
    throw new ConflictException(UNAVAILABLE_MESSAGES[blocked.reason]);
  }

  private eligibility(party: MoveParty, now: Date): Eligibility {
    return {
      kind: party.kind,
      partySize: party.reservation?.partySize ?? party.order?.guestCount ?? null,
      windowStart:
        party.kind === 'BOOKED' && party.reservation ? party.reservation.reservationAt : now,
    };
  }

  private firstClash(clashes: ClashRecord[], tableId: string, start: Date): ClashRecord | null {
    return (
      clashes.find(
        (clash) => clash.tableId === tableId && hasOverlap(start, clash.reservationAt),
      ) ?? null
    );
  }

  private partyCaptain(party: MoveParty): string | null {
    return party.reservation?.captainUserId ?? party.fromTable.captainUserId;
  }

  private async seatedPartyOrThrow(restaurantId: string, tableId: string): Promise<MoveParty> {
    const party = await this.repository.findSeatedParty(restaurantId, tableId);
    if (party) return party;
    const table = await this.repository.findTable(restaurantId, tableId);
    if (!table) throw new NotFoundException('Table not found');
    throw new ConflictException('Nobody is seated at this table');
  }

  private async reservationPartyOrThrow(
    restaurantId: string,
    reservationId: string,
  ): Promise<MoveParty> {
    const reservation = await this.repository.findReservation(restaurantId, reservationId);
    if (!reservation) throw new NotFoundException('Reservation not found');
    if (reservation.status === 'SEATED' && reservation.tableId) {
      return this.seatedPartyOrThrow(restaurantId, reservation.tableId);
    }
    if (reservation.status !== 'BOOKED') {
      throw new ConflictException('Only booked or seated reservations can change tables');
    }
    if (!reservation.tableId) throw new ConflictException('Assign a table to this booking first');
    const fromTable = await this.repository.findTable(restaurantId, reservation.tableId);
    if (!fromTable) throw new NotFoundException('Table not found');
    return { kind: 'BOOKED', fromTable, reservation, order: null, session: null };
  }

  private partyView(party: MoveParty): TableMoveParty {
    const captain =
      party.reservation?.captain ??
      (party.fromTable.captain && party.fromTable.captainUserId ? party.fromTable.captain : null);
    return {
      kind: party.kind,
      reservationId: party.reservation?.id ?? null,
      guestName: party.reservation?.guest.guestName ?? null,
      partySize: party.reservation?.partySize ?? party.order?.guestCount ?? null,
      reservationAt: party.reservation?.reservationAt.toISOString() ?? null,
      seatedAt:
        party.kind === 'SEATED'
          ? ((party.order?.openedAt ?? party.reservation?.updatedAt ?? null)?.toISOString() ?? null)
          : null,
      fromTable: {
        id: party.fromTable.id,
        tableNumber: party.fromTable.tableNumber,
        sectionName: party.fromTable.section.name,
      },
      captain,
      order: party.order ? { id: party.order.id, itemCount: party.order.itemCount } : null,
      qrGuestCount: party.session?.guestCount ?? 0,
    };
  }

  private guestLabel(party: MoveParty): string {
    const name = party.reservation?.guest.guestName ?? 'The guests';
    const size = party.reservation?.partySize ?? party.order?.guestCount;
    return size ? `${name} ×${size}` : name;
  }

  private async response(
    restaurantId: string,
    kind: 'BOOKED' | 'SEATED',
    result: MoveResult,
    ids: {
      reservationId: string | null;
      orderId: string | null;
      previousCaptainUserId: string | null;
      captainUserId: string | null;
    },
  ): Promise<MoveTableResponse> {
    const person = async (id: string | null): Promise<{ id: string; name: string } | null> => {
      const name = await this.repository.findUserName(restaurantId, id);
      return id && name ? { id, name } : null;
    };
    const [previousCaptain, captain] = await Promise.all([
      person(ids.previousCaptainUserId),
      person(ids.captainUserId),
    ]);
    return {
      kind,
      reservationId: ids.reservationId,
      orderId: ids.orderId,
      fromTable: {
        id: result.fromTable.id,
        tableNumber: result.fromTable.tableNumber,
        status: result.fromTable.currentStatus,
      },
      toTable: {
        id: result.toTable.id,
        tableNumber: result.toTable.tableNumber,
        status: result.toTable.currentStatus,
      },
      previousCaptain,
      captain,
      captainChanged: ids.captainUserId !== ids.previousCaptainUserId,
      qrGuestsMoved: result.qrGuestsMoved,
    };
  }

  /** After commit: captain notifications (only on a handoff) and live updates. Never throws. */
  private async announce(
    actor: Actor,
    result: MoveResult,
    response: MoveTableResponse,
    guests: string,
  ): Promise<void> {
    const { restaurantId } = actor;
    await this.qrRealtime.publish(restaurantId, result.sessionIds, {
      kind: 'table.moved',
      tableId: result.toTable.id,
    });
    if (!response.captainChanged) return;
    const from = result.fromTable.tableNumber;
    const to = result.toTable.tableNumber;
    const newCaptain = response.captain;
    const previousCaptain = response.previousCaptain;
    try {
      if (newCaptain && newCaptain.id !== actor.userId) {
        await this.notifications.deliver(
          restaurantId,
          [newCaptain.id],
          {
            type: NotificationType.TABLE_MOVED,
            title: `Table ${to} is now yours`,
            body: `${guests} moved from Table ${from}.${response.orderId ? ' Their order is open.' : ''}`,
            entity: NotificationEntity.TABLE,
            entityId: result.toTable.id,
            tableId: result.toTable.id,
          },
          { url: `/orders/tables/${result.toTable.id}`, tag: `table-moved-${result.toTable.id}` },
        );
      }
      if (previousCaptain && previousCaptain.id !== actor.userId) {
        await this.notifications.deliver(
          restaurantId,
          [previousCaptain.id],
          {
            type: NotificationType.TABLE_MOVED,
            title: `Table ${from} moved to Table ${to}`,
            body: `${guests} ${newCaptain ? `is now with ${newCaptain.name}` : 'moved'}. You no longer own this party.`,
            entity: NotificationEntity.TABLE,
            entityId: result.toTable.id,
            tableId: result.toTable.id,
          },
          { url: `/orders/tables/${result.toTable.id}`, tag: `table-moved-${result.fromTable.id}` },
        );
      }
    } catch (error) {
      this.logger.warn('Unable to notify captains about a table move', errorDiagnostics(error));
    }
  }

  private async run<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      if (error instanceof MoveConflictError) {
        if (error.kind === 'table-not-found') throw new NotFoundException('Table not found');
        if (error.kind === 'reservation-not-active') {
          throw new ConflictException('Only booked or seated reservations can change tables');
        }
        if (error.kind === 'unconfirmed-qr-party') {
          throw new ConflictException(
            'Confirm which party the QR guests belong to before moving the seated party.',
          );
        }
        throw new ConflictException('This party was moved or left. Refresh and try again.');
      }
      throw error;
    }
  }
}
