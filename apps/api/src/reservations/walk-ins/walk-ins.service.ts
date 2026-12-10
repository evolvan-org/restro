import { Injectable } from '@nestjs/common';
import { type CreateWalkInRequest, type Reservation } from '@rms/api-contract';

import type { Actor } from '../../common/auth/authenticated-request';
import { toReservation } from '../reservations.mapper';
import { ReservationsRepository } from '../reservations.repository';
import { assertTablesAvailable } from '../table-allocation';

@Injectable()
export class WalkInsService {
  constructor(private readonly reservations: ReservationsRepository) {}

  async create(actor: Actor, input: CreateWalkInRequest): Promise<Reservation> {
    const reservationAt = new Date();
    const created = await this.reservations.createWalkIn(
      actor.restaurantId,
      actor.userId,
      {
        guestName: input.guestName,
        phoneNumber: input.phoneNumber,
        partySize: input.partySize,
        notes: input.notes || null,
        reservationAt,
        tableId: input.tableId,
        secondaryTableIds: input.secondaryTableIds,
      },
      (context) =>
        assertTablesAvailable(context, {
          tableId: input.tableId,
          secondaryTableIds: input.secondaryTableIds,
          partySize: input.partySize,
          reservationAt,
          immediate: true,
        }),
    );
    return toReservation(created, actor);
  }
}
