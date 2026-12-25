import { ConflictException, Injectable } from '@nestjs/common';
import { API_ERROR_CODES, type CreateWalkInRequest, type Reservation } from '@rms/api-contract';

import type { Actor } from '../../common/auth/authenticated-request';
import {
  OpenVisitChangedError,
  unclaimedVisit,
  type VisitAttachment,
} from '../../common/database/open-visit';
import { toReservation } from '../reservations.mapper';
import { ReservationsRepository } from '../reservations.repository';
import { ReservationsService } from '../reservations.service';
import { assertTablesAvailable } from '../table-allocation';

@Injectable()
export class WalkInsService {
  constructor(
    private readonly reservations: ReservationsRepository,
    private readonly bookings: ReservationsService,
  ) {}

  async create(actor: Actor, input: CreateWalkInRequest): Promise<Reservation> {
    const reservationAt = new Date();
    const { tableId, secondaryTableIds } = input;
    const approvedBy = await this.bookings.phoneOverrideApprover(actor, input);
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
          let attach: VisitAttachment | null = null;
          if (visit) {
            const asked = input.attachToOpenOrder;
            if (asked?.kind !== visit.openVisit.kind || asked.id !== visit.openVisit.id) {
              throw new ConflictException({
                message: `${visit.who} already ordering at this table by QR.`,
                error: 'Conflict',
                code: API_ERROR_CODES.TABLE_HAS_OPEN_QR_VISIT,
                openVisit: visit.openVisit,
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
          const phoneCheck = await this.bookings.checkGuestPhone(
            context,
            actor.restaurantId,
            input.phoneNumber,
            input.phoneVerificationToken,
            approvedBy,
          );
          return { captainUserId, attach, ...phoneCheck };
        },
      );
      return toReservation(created, actor);
    } catch (error) {
      if (error instanceof OpenVisitChangedError) throw new ConflictException(error.message);
      throw error;
    }
  }
}
