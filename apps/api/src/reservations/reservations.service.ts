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
import {
  buildPageMeta,
  getReservationOverlapWindow,
  hasOverlap,
  RESERVATION_DURATION_MINUTES,
} from '@rms/shared';

import type { Actor } from '../common/auth/authenticated-request';
import { NotificationsService } from '../notifications/notifications.service';
import { PhoneVerificationService } from '../phone-verification/phone-verification.service';
import { guestIntakeOtpScope, isPhoneChange } from './guests/guest-phone';
import { toReservation } from './reservations.mapper';
import { ReservationsRepository, type ReservationTableContext } from './reservations.repository';

type TableAllocation = {
  tableId: string;
  partySize: number;
  reservationAt: Date;
  excludeId?: string;
};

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

        if (input.tableId !== reservation.tableId && (await context.findActiveOrder())) {
          throw new ConflictException(
            'Complete the active order before changing or clearing its reservation table',
          );
        }

        let captainUserId = reservation.captainUserId;
        if (input.tableId !== null) {
          const table = await context.findTable(input.tableId);
          if (!table) throw new NotFoundException('Table not found');
          captainUserId = table.captainUserId;
          await this.assertTableAvailable(context, table, {
            tableId: input.tableId,
            partySize: reservation.partySize,
            reservationAt: reservation.reservationAt,
            excludeId: reservation.id,
          });
        }

        return context.update({ tableId: input.tableId, captainUserId });
      },
      input.tableId,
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
            const table = await context.findTable(reservation.tableId);
            if (!table) {
              throw new BadRequestException({ message: ['tableId: Table not found or inactive'] });
            }
            await this.assertTableAvailable(context, table, {
              tableId: reservation.tableId,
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
    throw new ConflictException('Cancelled or completed reservations cannot be cancelled');
  }

  async list(actor: Actor, query: ReservationListQuery): Promise<ReservationListResponse> {
    const { page, pageSize, status, tableId, from, to, sortDirection } = query;
    const { items, total } = await this.repository.findPage(actor.restaurantId, {
      status,
      sortDirection,
      tableId,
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
      },
      async (context) => {
        let captainUserId: string | null = null;
        if (input.tableId) {
          const table = await context.findTable(input.tableId);
          if (!table) {
            throw new BadRequestException({ message: ['tableId: Table not found or inactive'] });
          }
          await this.assertTableAvailable(context, table, {
            tableId: input.tableId,
            partySize: input.partySize,
            reservationAt: new Date(input.reservationAt),
          });
          captainUserId = table.captainUserId;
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

  private async assertTableAvailable(
    context: ReservationTableContext,
    table: { capacity: number; isActive: boolean },
    allocation: TableAllocation,
  ): Promise<void> {
    if (!table.isActive) {
      throw new BadRequestException({ message: ['tableId: Table not found or inactive'] });
    }
    if (allocation.partySize > table.capacity) {
      throw new BadRequestException({
        message: ['partySize: Party size exceeds the capacity of the selected table'],
      });
    }

    const overlap = await context.findOverlap({
      tableId: allocation.tableId,
      statuses: [...ACTIVE_RESERVATION_STATUSES],
      ...getReservationOverlapWindow(allocation.reservationAt),
      excludeId: allocation.excludeId,
    });
    if (overlap && hasOverlap(allocation.reservationAt, overlap.reservationAt)) {
      throw new ConflictException(
        `This table is already reserved within ${RESERVATION_DURATION_MINUTES} minutes of the requested time`,
      );
    }
  }
}
