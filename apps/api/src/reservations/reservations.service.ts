import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  ACTIVE_RESERVATION_STATUSES,
  type AssignReservationTableRequest,
  type AssignReservationTableResponse,
  type CancelReservationRequest,
  type CreateReservationRequest,
  EDITABLE_RESERVATION_STATUSES,
  type Reservation,
  type ReservationListQuery,
  type ReservationListResponse,
  reservationStatusSchema,
  TERMINAL_RESERVATION_STATUSES,
  type UpdateReservationRequest,
} from '@rms/api-contract';
import { Prisma } from '@rms/db';
import { buildPageMeta } from '@rms/shared';

import type { Actor } from '../common/auth/authenticated-request';
import { NotificationsService } from '../notifications/notifications.service';
import { PhoneVerificationService } from '../phone-verification/phone-verification.service';
import { guestIntakeOtpScope, isPhoneChange } from './guests/guest-phone';
import { toReservation } from './reservations.mapper';
import { ReservationsRepository, type ReservationTableContext } from './reservations.repository';
import { assertTablesAvailable } from './table-allocation';

@Injectable()
export class ReservationsService {
  constructor(
    private readonly repository: ReservationsRepository,
    private readonly notifications: NotificationsService,
    private readonly phoneVerification: PhoneVerificationService,
  ) {}

  /**
   * REST-116: a new or unverified guest's phone needs a fresh WhatsApp code proof; a guest of this
   * restaurant whose number is already verified skips it. Runs inside the intake transaction.
   * Returns when the proof was verified, or null when none was needed.
   */
  async guestPhoneProof(
    context: ReservationTableContext,
    restaurantId: string,
    phoneNumber: string,
    token: string | undefined,
  ): Promise<Date | null> {
    const existing = await context.findGuestByPhone(phoneNumber);
    if (existing?.phoneVerifiedAt) return null;
    return this.phoneVerification.consumeIn(
      context.tx,
      guestIntakeOtpScope(restaurantId),
      phoneNumber,
      token,
    );
  }

  async assignTable(
    actor: Actor,
    id: string,
    input: AssignReservationTableRequest,
  ): Promise<AssignReservationTableResponse> {
    const updated = await this.repository.withLockedReservation(
      actor.restaurantId,
      id,
      async (context) => {
        const { reservation } = context;
        if (!ACTIVE_RESERVATION_STATUSES.includes(reservation.status)) {
          throw new ConflictException('Only booked or seated reservations can change tables');
        }

        if (input.tableId === null && input.secondaryTableIds.length > 0) {
          throw new BadRequestException({
            message: ['secondaryTableIds: Choose a primary table before merging tables'],
          });
        }
        const currentSecondaryIds = reservation.secondaryTables.map((link) => link.table.id);
        const tablesChanged =
          input.tableId !== reservation.tableId ||
          !sameIds(input.secondaryTableIds, currentSecondaryIds);
        if (tablesChanged && (await context.findActiveOrder())) {
          throw new ConflictException(
            'Complete the active order before changing or clearing its reservation table',
          );
        }

        let captainUserId = reservation.captainUserId;
        if (input.tableId !== null) {
          if (!(await context.findTable(input.tableId))) {
            throw new NotFoundException('Table not found');
          }
          ({ captainUserId } = await assertTablesAvailable(context, {
            tableId: input.tableId,
            secondaryTableIds: input.secondaryTableIds,
            partySize: reservation.partySize,
            reservationAt: reservation.reservationAt,
            excludeId: reservation.id,
          }));
        }

        return context.update({
          tableId: input.tableId,
          captainUserId,
          ...(tablesChanged && { secondaryTableIds: input.secondaryTableIds }),
        });
      },
      [...(input.tableId ? [input.tableId] : []), ...input.secondaryTableIds],
    );
    if (!updated) throw new NotFoundException('Reservation not found');
    return toReservation(updated, actor);
  }

  async update(actor: Actor, id: string, input: UpdateReservationRequest): Promise<Reservation> {
    try {
      const updated = await this.repository.withLockedReservation(
        actor.restaurantId,
        id,
        async (context) => {
          const { reservation } = context;
          if (!EDITABLE_RESERVATION_STATUSES.includes(reservation.status)) {
            throw new ConflictException('Only booked or seated reservations can be modified');
          }

          if (reservation.status === 'SEATED' && input.reservationAt !== undefined) {
            throw new ConflictException('A seated reservation time cannot be changed');
          }

          const reservationAt = input.reservationAt
            ? new Date(input.reservationAt)
            : reservation.reservationAt;
          const partySize = input.partySize ?? reservation.partySize;
          if (input.reservationAt !== undefined && reservationAt.getTime() <= Date.now()) {
            throw new BadRequestException({
              message: ['reservationAt: Reservation date and time must be in the future'],
            });
          }

          const changesSchedule =
            input.reservationAt !== undefined || input.partySize !== undefined;
          if (changesSchedule && reservation.tableId) {
            await assertTablesAvailable(context, {
              tableId: reservation.tableId,
              secondaryTableIds: reservation.secondaryTables.map((link) => link.table.id),
              partySize,
              reservationAt,
              excludeId: reservation.id,
            });
          }

          // A changed number must be verified again (REST-116); an unchanged one never asks.
          const newPhone = input.guest?.phoneNumber;
          const phoneVerifiedAt =
            newPhone !== undefined && isPhoneChange(reservation.guest.phoneNumber, newPhone)
              ? await this.phoneVerification.consumeIn(
                  context.tx,
                  guestIntakeOtpScope(actor.restaurantId),
                  newPhone,
                  input.phoneVerificationToken,
                )
              : undefined;

          return context.update(
            {
              ...(input.reservationAt !== undefined && { reservationAt }),
              ...(input.partySize !== undefined && { partySize }),
              ...(input.notes !== undefined && { notes: input.notes || null }),
            },
            input.guest && { ...input.guest, ...(phoneVerifiedAt && { phoneVerifiedAt }) },
          );
        },
      );
      if (!updated) throw new NotFoundException('Reservation not found');
      return toReservation(updated, actor);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException(
          'Phone number already belongs to another guest in your restaurant',
        );
      }
      throw error;
    }
  }

  async cancel(actor: Actor, id: string, input: CancelReservationRequest): Promise<Reservation> {
    const allowedStatuses = reservationStatusSchema.options.filter(
      (status) => !TERMINAL_RESERVATION_STATUSES.includes(status),
    );
    const result = await this.repository.cancel(
      actor.restaurantId,
      id,
      allowedStatuses,
      input.reason || null,
    );
    if (result.outcome === 'cancelled') return toReservation(result.reservation, actor);
    if (result.outcome === 'not-found') throw new NotFoundException('Reservation not found');
    if (result.outcome === 'active-order') {
      throw new ConflictException(
        'Complete or cancel the active order before cancelling this reservation',
      );
    }
    throw new ConflictException('Cancelled, completed or no-show reservations cannot be cancelled');
  }

  /** REST-143: the guest of a BOOKED reservation didn't turn up; frees the table it held. */
  async markNoShow(actor: Actor, id: string): Promise<Reservation> {
    const result = await this.repository.markNoShow(actor.restaurantId, id, new Date());
    switch (result.outcome) {
      case 'marked':
        return toReservation(result.reservation, actor);
      case 'not-found':
        throw new NotFoundException('Reservation not found');
      case 'not-booked':
        throw new ConflictException('Only booked reservations can be marked as a no-show');
      case 'not-due':
        throw new ConflictException('A future booking cannot be marked as a no-show');
      case 'active-order':
        throw new ConflictException('This reservation has an active order and is being served');
    }
  }

  async list(actor: Actor, query: ReservationListQuery): Promise<ReservationListResponse> {
    const { page, pageSize, status, tableId, from, to, sortDirection, live } = query;
    const { items, total } = await this.repository.findPage(actor.restaurantId, {
      status,
      sortDirection,
      tableId,
      live,
      from: from ? new Date(from) : undefined,
      to: to ? new Date(to) : undefined,
      skip: (page - 1) * pageSize,
      take: pageSize,
    });

    return {
      data: items.map((record) => toReservation(record, actor)),
      meta: buildPageMeta(page, pageSize, total),
    };
  }

  async get(actor: Actor, id: string): Promise<Reservation> {
    const reservation = await this.repository.findById(actor.restaurantId, id);
    if (!reservation) throw new NotFoundException('Reservation not found');
    return toReservation(reservation, actor);
  }

  async create(actor: Actor, input: CreateReservationRequest): Promise<Reservation> {
    const reservation = await this.repository.createBooking(
      actor.restaurantId,
      actor.userId,
      {
        guestName: input.guestName,
        phoneNumber: input.phoneNumber,
        partySize: input.partySize,
        notes: input.notes || null,
        reservationAt: new Date(input.reservationAt),
        tableId: input.tableId ?? null,
        secondaryTableIds: input.secondaryTableIds,
      },
      async (context) => {
        let captainUserId: string | null = null;
        if (!input.tableId) {
          if (input.secondaryTableIds.length > 0) {
            throw new BadRequestException({
              message: ['secondaryTableIds: Choose a primary table before merging tables'],
            });
          }
        } else {
          ({ captainUserId } = await assertTablesAvailable(context, {
            tableId: input.tableId,
            secondaryTableIds: input.secondaryTableIds,
            partySize: input.partySize,
            reservationAt: new Date(input.reservationAt),
          }));
        }
        const phoneVerifiedAt = await this.guestPhoneProof(
          context,
          actor.restaurantId,
          input.phoneNumber,
          input.phoneVerificationToken,
        );
        return { captainUserId, phoneVerifiedAt };
      },
    );

    const result = toReservation(reservation, actor);
    await this.notifications.reservationCreated(actor.restaurantId, result);
    return result;
  }
}

function sameIds(first: string[], second: string[]): boolean {
  return first.length === second.length && first.every((id) => second.includes(id));
}
