import { ConflictException, Injectable } from '@nestjs/common';
import { API_ERROR_CODES, type CreateWalkInRequest, type Reservation } from '@rms/api-contract';

import type { Actor } from '../../common/auth/authenticated-request';
import { NotificationsService } from '../../notifications/notifications.service';
import { toReservation } from '../reservations.mapper';
import {
  type OpenVisit,
  OpenVisitChangedError,
  ReservationsRepository,
  type WalkInAttachment,
} from '../reservations.repository';
import { ReservationsService } from '../reservations.service';
import { assertTablesAvailable } from '../table-allocation';

@Injectable()
export class WalkInsService {
  constructor(
    private readonly reservations: ReservationsRepository,
    private readonly notifications: NotificationsService,
    private readonly bookings: ReservationsService,
  ) {}

  async create(actor: Actor, input: CreateWalkInRequest): Promise<Reservation> {
    const reservationAt = new Date();
    const { tableId, secondaryTableIds } = input;
    try {
      const created = await this.reservations.createWalkIn(
        actor.restaurantId,
        actor.userId,
        {
          guestName: input.guestName,
          phoneNumber: input.phoneNumber,
          partySize: input.partySize,
          notes: input.notes || null,
          reservationAt,
          tableId,
          secondaryTableIds,
        },
        async (context) => {
          // A QR visit can start before the host seats the party and while the table is AVAILABLE.
          // Only the primary owns the visit, and the host must confirm its exact identity.
          const table = await context.findTable(tableId);
          const canAttach =
            table?.isActive &&
            !table.mergedIntoTableId &&
            (table.currentStatus.code === 'AVAILABLE' || table.currentStatus.code === 'OCCUPIED');
          const visit = canAttach ? unclaimedVisit(await context.findOpenVisit(tableId)) : null;
          let attach: WalkInAttachment | null = null;
          if (visit) {
            const { qrSessionId, orderId } = visit.attach;
            const openVisit = qrSessionId
              ? { kind: 'qr-session', id: qrSessionId }
              : { kind: 'order', id: orderId };
            if (
              input.attachToOpenOrder?.kind !== openVisit.kind ||
              input.attachToOpenOrder.id !== openVisit.id
            ) {
              throw new ConflictException({
                message: `${visit.who} already ordering at this table by QR.`,
                error: 'Conflict',
                code: API_ERROR_CODES.WALK_IN_TABLE_HAS_OPEN_VISIT,
                openVisit,
              });
            }
            attach = visit.attach;
          }

          const { captainUserId } = await assertTablesAvailable(context, {
            tableId,
            secondaryTableIds,
            partySize: input.partySize,
            reservationAt,
            immediate: true,
            attachingToPrimaryVisit: attach !== null,
          });
          if (input.attachToOpenOrder && !attach) {
            throw new ConflictException('There are no QR guests at this table to attach to');
          }
          for (const secondaryId of secondaryTableIds) {
            if (unclaimedVisit(await context.findOpenVisit(secondaryId))) {
              throw new ConflictException(
                'A selected secondary table already has a QR visit. Choose it as the primary table or select another table.',
              );
            }
          }
          const phoneVerifiedAt = await this.bookings.guestPhoneProof(
            context,
            actor.restaurantId,
            input.phoneNumber,
            input.phoneVerificationToken,
          );
          return { captainUserId, attach, phoneVerifiedAt };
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
