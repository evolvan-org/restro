import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { API_ERROR_CODES, type CreateWalkInRequest, type Reservation } from '@rms/api-contract';
import { getReservationOverlapWindow, RESERVATION_DURATION_MINUTES } from '@rms/shared';

import type { Actor } from '../../common/auth/authenticated-request';
import { NotificationsService } from '../../notifications/notifications.service';
import { toReservation } from '../reservations.mapper';
import {
  type OpenVisit,
  OpenVisitChangedError,
  ReservationsRepository,
  type WalkInAttachment,
} from '../reservations.repository';

@Injectable()
export class WalkInsService {
  constructor(
    private readonly reservations: ReservationsRepository,
    private readonly notifications: NotificationsService,
  ) {}

  async create(actor: Actor, input: CreateWalkInRequest): Promise<Reservation> {
    try {
      const created = await this.reservations.createWalkIn(
        actor.restaurantId,
        actor.userId,
        {
          guestName: input.guestName,
          phoneNumber: input.phoneNumber,
          partySize: input.partySize,
          notes: input.notes || null,
          reservationAt: new Date(),
          tableId: input.tableId,
        },
        async (context) => {
          const table = await context.findTable(input.tableId);
          if (!table || !table.isActive) {
            throw new BadRequestException({ message: ['tableId: Table not found or inactive'] });
          }
          if (input.partySize > table.capacity) {
            throw new BadRequestException({
              message: ['partySize: Party size exceeds the capacity of the selected table'],
            });
          }
          // Guests may sit down and order by QR before the host records them. Staff choose
          // explicitly whether this walk-in IS that party; we never merge parties because they
          // share a table. A QR visit doesn't occupy the table, so check even when it's AVAILABLE.
          const visit =
            table.currentStatus.code === 'AVAILABLE' || table.currentStatus.code === 'OCCUPIED'
              ? await context.findOpenVisit(input.tableId)
              : null;
          const unclaimed = visit && unclaimedVisit(visit);
          if (unclaimed) {
            const { attach, who } = unclaimed;
            const openVisit = attach.qrSessionId
              ? { kind: 'qr-session', id: attach.qrSessionId }
              : { kind: 'order', id: attach.orderId };
            if (
              input.attachToOpenOrder?.kind === openVisit.kind &&
              input.attachToOpenOrder.id === openVisit.id
            ) {
              return { captainUserId: table.captainUserId, attach };
            }
            throw new ConflictException({
              message: `${who} already ordering at this table by QR.`,
              error: 'Conflict',
              code: API_ERROR_CODES.WALK_IN_TABLE_HAS_OPEN_VISIT,
              openVisit,
            });
          }
          if (table.currentStatus.code !== 'AVAILABLE') {
            throw new ConflictException('This table is not available for a walk-in');
          }
          if (input.attachToOpenOrder) {
            throw new ConflictException('There are no QR guests at this table to attach to');
          }
          const now = new Date();
          const overlap = await context.findOverlap({
            tableId: input.tableId,
            ...getReservationOverlapWindow(now),
          });
          if (overlap) {
            throw new ConflictException(
              `This table is reserved within ${RESERVATION_DURATION_MINUTES} minutes`,
            );
          }
          return { captainUserId: table.captainUserId, attach: null };
        },
      );
      const reservation = toReservation(created, actor);
      await this.notifications.reservationCreated(actor.restaurantId, reservation);
      return reservation;
    } catch (error) {
      if (error instanceof OpenVisitChangedError) throw new ConflictException(error.message);
      throw error;
    }
  }
}

/**
 * The table's visit that no party has claimed yet: an open order with no party, or a QR visit
 * with phones and no order yet. Null when a party is already seated there or nobody is ordering.
 */
function unclaimedVisit(visit: OpenVisit): { attach: WalkInAttachment; who: string } | null {
  if (visit.hasSeatedParty) return null;
  if (visit.order?.reservationId) return null;
  const session = visit.qrSession && !visit.qrSession.reservationId ? visit.qrSession : null;
  if (!visit.order && !session?.guests.length) return null;
  return {
    attach: { orderId: visit.order?.id ?? null, qrSessionId: session?.id ?? null },
    who: describeGuests(session?.guests ?? []),
  };
}

function describeGuests(guests: { displayName: string; phoneNumber: string }[]): string {
  const [first, second] = guests;
  if (!first) return 'Guests are';
  const named = (guest: { displayName: string; phoneNumber: string }): string =>
    `${guest.displayName} (${guest.phoneNumber})`;
  if (guests.length === 1) return `${named(first)} is`;
  if (guests.length === 2 && second) return `${named(first)} and ${named(second)} are`;
  return `${named(first)} and ${guests.length - 1} others are`;
}
