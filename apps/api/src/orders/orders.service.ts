import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  ACTIVE_KOT_STATUSES,
  ACTIVE_RESERVATION_STATUSES,
  API_ERROR_CODES,
  type CaptainOrderListQuery,
  type CaptainOrderListResponse,
  type CompleteOrderResponse,
  type CreateOrderRequest,
  type DispatchBoardResponse,
  type FireOrderResponse,
  KOT_STATUS_TRANSITIONS,
  type KotBoardQuery,
  type KotBoardResponse,
  type KotQueueQuery,
  type KotQueueResponse,
  type Order,
  type OrderListQuery,
  type OrderListResponse,
  orderSelectionSnapshotSchema,
  type PreparationControlRequest,
  preparationEventSchema,
  type PreparationHistoryQuery,
  type PreparationHistoryResponse,
  type SendDispatchRequest,
  type SendDispatchResponse,
  type UpdateKotStatusRequest,
  type UpdateKotStatusResponse,
} from '@rms/api-contract';
import { Prisma } from '@rms/db';
import { Permission } from '@rms/permissions';
import { buildPageMeta, isReservationOverdue } from '@rms/shared';

import { actorCan } from '../common/auth/actor-permissions';
import type { Actor } from '../common/auth/authenticated-request';
import { OpenVisitChangedError, unclaimedVisit } from '../common/database/open-visit';
import { NotificationsService } from '../notifications/notifications.service';
import { QrRealtimePublisher } from '../notifications/qr-realtime.publisher';
import { StockConsumptionService } from '../stock/stock-consumption.service';
import { ThermalPrintingService } from '../thermal-printing/thermal-printing.service';
import {
  lineName,
  sentQuantity,
  toCaptainOrderSummary,
  toDispatchBoard,
  toKot,
  toKotQueueItem,
  toOrder,
  toOrderListItem,
  toPreparation,
} from './orders.mapper';
import {
  type DispatchSettingsRecord,
  type KotQueueRecord,
  type KotRecord,
  type NewKotLine,
  type OrderRecord,
  OrdersRepository,
} from './orders.repository';

@Injectable()
export class OrdersService {
  constructor(
    private readonly repository: OrdersRepository,
    private readonly notifications: NotificationsService,
    private readonly qrRealtime: QrRealtimePublisher,
    private readonly printing: ThermalPrintingService,
    private readonly stockConsumption: StockConsumptionService,
  ) {}

  async create(actor: Actor, input: CreateOrderRequest): Promise<Order> {
    try {
      return toOrder(await this.openOrder(actor, input));
    } catch (error) {
      if (error instanceof OpenVisitChangedError) throw new ConflictException(error.message);
      throw error;
    }
  }

  private openOrder(actor: Actor, input: CreateOrderRequest): Promise<OrderRecord> {
    return this.repository.withLockedTable(
      actor.restaurantId,
      input.tableId,
      input.reservationId,
      async ({
        table,
        secondaryTables,
        reservation,
        reservationGraceMinutes,
        existingOrder,
        findOpenVisit,
        claimVisit,
        create,
        seatAndOccupy,
      }) => {
        if (!table) throw new NotFoundException('Table not found');
        if (!reservation) throw new NotFoundException('Reservation not found');
        if (!table.isActive) throw new BadRequestException('Table is inactive');
        if (table.mergedIntoTableId) {
          throw new ConflictException(
            'This table is linked to a merged group. Open the order on its primary table.',
          );
        }
        if (
          reservation.tableId !== table.id ||
          !ACTIVE_RESERVATION_STATUSES.some((status) => status === reservation.status)
        ) {
          throw new BadRequestException('Reservation must be active and assigned to this table');
        }
        // REST-144: past the late-arrival grace a booking is a no-show, even before the sweep
        // has marked it; the guest is seated as a walk-in instead.
        if (
          reservation.status === 'BOOKED' &&
          isReservationOverdue(reservation.reservationAt, new Date(), reservationGraceMinutes)
        ) {
          throw new ConflictException(
            'This booking is past its late-arrival grace and is a no-show. Seat the guest as a walk-in.',
          );
        }
        // Guests may already be ordering here by QR before anyone recorded them. Staff must confirm
        // they're this booking's party; a QR order never joins a party by table number alone.
        const visit = unclaimedVisit(await findOpenVisit(table.id));
        const asked = input.attachToOpenOrder;
        if (visit && (asked?.kind !== visit.openVisit.kind || asked.id !== visit.openVisit.id)) {
          throw new ConflictException({
            message: `${visit.who} already ordering at this table by QR.`,
            error: 'Conflict',
            code: API_ERROR_CODES.TABLE_HAS_OPEN_QR_VISIT,
            openVisit: visit.openVisit,
          });
        }
        if (!visit && asked) {
          throw new ConflictException('There are no QR guests at this table to attach to');
        }
        if (existingOrder && existingOrder.id !== visit?.attach.orderId) {
          throw new ConflictException({
            message: 'This table or reservation already has an active order',
            error: 'Conflict',
            existingOrder: toOrder(existingOrder),
          });
        }
        if (table.currentStatus.code === 'NEEDS_CLEANING') {
          throw new ConflictException('Mark the table available before starting an order');
        }
        // Seating a booked merged party takes every table it holds; none may be in use elsewhere.
        if (reservation.status === 'BOOKED') {
          const blocked = secondaryTables.find(
            (secondary) =>
              (secondary.mergedIntoTableId && secondary.mergedIntoTableId !== table.id) ||
              !['AVAILABLE', 'RESERVED'].includes(secondary.currentStatus.code),
          );
          if (blocked) {
            throw new ConflictException(
              `Table ${blocked.tableNumber} is not available. Free it or change the reservation's tables first.`,
            );
          }
          for (const secondary of secondaryTables) {
            if (unclaimedVisit(await findOpenVisit(secondary.id))) {
              throw new ConflictException(
                'A table in this booking already has guests ordering by QR. Change the booking’s tables first.',
              );
            }
          }
        }
        if (visit) {
          const attached = await claimVisit(visit.attach);
          if (attached) {
            await seatAndOccupy();
            return attached;
          }
        }
        const created = await create({
          createdByUserId: actor.userId,
          reservationId: input.reservationId,
          guestCount: input.guestCount ?? reservation.partySize,
          status: 'OPEN',
          openedAt: new Date(),
        });
        await seatAndOccupy();
        return created;
      },
    );
  }

  async complete(actor: Actor, orderId: string): Promise<CompleteOrderResponse> {
    const order = await this.repository.findCompletedPaidOrder(actor.restaurantId, orderId);
    if (order) return toOrder(order);

    const existing = await this.repository.findById(actor.restaurantId, orderId);
    if (!existing) throw new NotFoundException('Order not found');
    throw new ConflictException('Record a successful bill payment to complete this order');
  }

  async kotBoard(actor: Actor, query: KotBoardQuery): Promise<KotBoardResponse> {
    const items = await this.repository.findActiveKotBoard(
      actor.restaurantId,
      query.destination,
      ACTIVE_KOT_STATUSES,
    );
    return { data: items.map(toKotQueueItem) };
  }

  async kotQueue(actor: Actor, query: KotQueueQuery): Promise<KotQueueResponse> {
    const { items, total } = await this.repository.findKotQueue(actor.restaurantId, query);
    return {
      data: items.map(toKotQueueItem),
      meta: buildPageMeta(query.page, query.pageSize, total),
    };
  }

  async updateKotStatus(
    actor: Actor,
    kotId: string,
    input: UpdateKotStatusRequest,
  ): Promise<UpdateKotStatusResponse> {
    const record = await this.repository.withLockedKot(
      actor.restaurantId,
      kotId,
      async (context) => {
        if (!context.kot) throw new NotFoundException('KOT not found');
        if (context.kot.voidedAt) throw new ConflictException('This ticket was voided');
        if (context.kot.status !== input.expectedStatus) {
          throw new ConflictException(
            'This ticket has changed on another screen. Refresh and try again.',
          );
        }
        if (context.kot.heldAt) {
          throw new ConflictException('Release this ticket from hold before advancing it');
        }
        if (!KOT_STATUS_TRANSITIONS[context.kot.status].includes(input.status)) {
          throw new ConflictException(
            `A KOT cannot move from ${context.kot.status} to ${input.status}`,
          );
        }
        if (
          input.status === 'COMPLETED' &&
          usesDispatch(await context.dispatchSettings(), context.kot.destination)
        ) {
          throw new ConflictException(
            'This order goes through dispatch. Send it from the Dispatch screen.',
          );
        }
        const updated = await context.setStatus(input.status);
        // REST-102: the recipe stock of a ticket is used once the kitchen starts preparing it.
        if (context.kot.status === 'PENDING') {
          await this.stockConsumption.consumeKot(context.tx, actor.restaurantId, actor.userId, {
            id: context.kot.id,
            kotNumber: context.kot.kotNumber,
          });
        }
        return updated;
      },
      actor.userId,
      input.status === 'PREPARING',
    );
    if (input.status === 'READY') {
      await this.notifications.ticketReady(actor.restaurantId, record.id, actor.userId);
    }
    if (record.qrRound) {
      // Push kitchen progress to the guest tracker within seconds instead of its next refresh.
      // "round.ready" fires once the whole round is Ready (tickets were stamped together).
      const roundReady = input.status === 'READY' && record.guestNotifiedAt !== null;
      await this.qrRealtime.publish(actor.restaurantId, [record.qrRound.sessionId], {
        kind: roundReady ? 'round.ready' : 'round.kitchen',
        tableId: record.qrRound.tableId,
        ...(record.qrRoundId && { roundId: record.qrRoundId }),
      });
    }
    return toKotQueueItem(record);
  }

  /** REST-180: every table's ready tickets, whoever its captain is. */
  async dispatchBoard(actor: Actor): Promise<DispatchBoardResponse> {
    return toDispatchBoard(await this.repository.findDispatchBoard(actor.restaurantId));
  }

  /** REST-180: "Send to table" completes every ticket on the slip, or none of them. */
  async sendDispatch(actor: Actor, input: SendDispatchRequest): Promise<SendDispatchResponse> {
    const sent = await this.repository.withLockedOrderKots(
      actor.restaurantId,
      input.orderId,
      input.kotIds,
      actor.userId,
      async ({ tickets, dispatchSettings, complete }) => {
        if (tickets.length < input.kotIds.length) throw new NotFoundException('Order not found');
        if (tickets.some((ticket) => ticket.voidedAt || ticket.status !== 'READY')) {
          throw new ConflictException(
            'This order changed on another screen. Check it and try again.',
          );
        }
        const settings = await dispatchSettings();
        if (tickets.some((ticket) => !usesDispatch(settings, ticket.destination))) {
          throw new ConflictException('Dispatch is off for this station.');
        }
        const completed: KotQueueRecord[] = [];
        for (const ticket of tickets) completed.push(await complete(ticket));
        return completed;
      },
    );
    const rounds = new Map(sent.map((ticket) => [ticket.qrRoundId, ticket.qrRound]));
    for (const [roundId, round] of rounds) {
      if (!round) continue;
      await this.qrRealtime.publish(actor.restaurantId, [round.sessionId], {
        kind: 'round.kitchen',
        tableId: round.tableId,
        ...(roundId && { roundId }),
      });
    }
    return { orderId: input.orderId, kotIds: sent.map((ticket) => ticket.id) };
  }

  async controlPreparation(
    actor: Actor,
    kotId: string,
    input: PreparationControlRequest,
  ): Promise<UpdateKotStatusResponse> {
    const record = await this.repository.withLockedKot(
      actor.restaurantId,
      kotId,
      async (context) => {
        const kot = context.kot;
        if (!kot) throw new NotFoundException('KOT not found');
        if (kot.controlVersion !== input.expectedVersion) {
          throw new ConflictException('This ticket changed. Refresh and try again.');
        }
        if (kot.status === 'COMPLETED')
          throw new ConflictException('Completed tickets cannot be changed');
        switch (input.action) {
          case 'ACCEPT':
            if (kot.status !== 'PENDING')
              throw new ConflictException('Only a new ticket can be explicitly accepted');
            if (kot.acceptedAt) throw new ConflictException('This ticket is already accepted');
            if (kot.heldAt) throw new ConflictException('Release this ticket before accepting it');
            return context.setPreparation('ACCEPT', { acceptedAt: new Date() });
          case 'HOLD':
            if (kot.heldAt) throw new ConflictException('This ticket is already on hold');
            if (kot.status === 'READY') throw new ConflictException('Ready tickets cannot be held');
            return context.setPreparation(
              'HOLD',
              { heldAt: new Date(), holdReason: input.reason },
              input.reason,
            );
          case 'RELEASE':
            if (!kot.heldAt) throw new ConflictException('This ticket is not on hold');
            return context.setPreparation('RELEASE', { heldAt: null, holdReason: null });
          case 'PRIORITY':
            if (kot.isPriority === input.isPriority)
              throw new ConflictException('Priority is unchanged');
            return context.setPreparation('PRIORITY', { isPriority: input.isPriority });
          case 'TARGET':
            if (kot.targetSeconds === input.targetSeconds)
              throw new ConflictException('Target is unchanged');
            return context.setPreparation('TARGET', { targetSeconds: input.targetSeconds });
        }
      },
      actor.userId,
    );
    return toKotQueueItem(record);
  }

  async preparationHistory(
    actor: Actor,
    kotId: string,
    query: PreparationHistoryQuery,
  ): Promise<PreparationHistoryResponse> {
    const result = await this.repository.preparationHistory(actor.restaurantId, kotId, query);
    if (!result) throw new NotFoundException('KOT not found');
    return {
      data: result.items.map((event) => ({
        id: event.id,
        action: preparationEventSchema.shape.action.parse(event.action),
        status: event.status,
        state: toPreparation({ ...event, controlVersion: event.version }),
        reason: event.reason,
        recordedBy: event.recordedBy,
        createdAt: event.createdAt.toISOString(),
      })),
      meta: buildPageMeta(query.page, query.pageSize, result.total),
    };
  }

  /** Scoped on the server to tables the caller captains; never trusts a client-side filter. */
  async captainOrders(
    actor: Actor,
    query: CaptainOrderListQuery,
  ): Promise<CaptainOrderListResponse> {
    const result = await this.repository.findCaptainOrders(
      actor.restaurantId,
      actor.userId,
      query.view,
    );
    if (!result) throw new NotFoundException('Restaurant not found');
    return {
      data: result.items.map(toCaptainOrderSummary),
      openCount: result.openCount,
      closedCount: result.closedCount,
      currency: result.currency,
    };
  }

  /**
   * Orders page. Captain assigners (and the owner) see every order and may filter by captain; a
   * captain is always limited to their own tables, whatever `captainId` the client sends.
   */
  async list(actor: Actor, query: OrderListQuery): Promise<OrderListResponse> {
    const { captainId, ...filters } = query;
    let captainUserId: string | undefined;
    if (actorCan(actor, Permission.TABLE_ASSIGN_CAPTAIN)) captainUserId = captainId;
    else if (actorCan(actor, Permission.TABLE_BE_CAPTAIN)) captainUserId = actor.userId;
    else throw new ForbiddenException('You do not have permission to view the order list');

    const result = await this.repository.findOrderList(actor.restaurantId, {
      ...filters,
      ...(captainUserId && { captainUserId }),
    });
    if (!result) throw new NotFoundException('Restaurant not found');
    return {
      data: result.items.map(toOrderListItem),
      meta: buildPageMeta(query.page, query.pageSize, result.total),
      currency: result.currency,
      timezone: result.timezone,
    };
  }

  async current(actor: Actor, tableId: string): Promise<Order> {
    const record = await this.repository.findCurrent(actor.restaurantId, tableId);
    if (!record) throw new NotFoundException('No active order for this table');
    return toOrder(record);
  }

  /** Sends unsent units to the kitchen and bar; `itemIds` limits it to those lines (a remake). */
  async fire(
    actor: Actor,
    orderId: string,
    options: { itemIds?: readonly string[] } = {},
  ): Promise<FireOrderResponse> {
    let kots: KotRecord[];
    try {
      kots = await this.repository.withLockedOrder(actor.restaurantId, orderId, async (context) => {
        if (!context.order) throw new NotFoundException('Order not found');
        if (!['OPEN', 'SUBMITTED'].includes(context.order.status)) {
          throw new ConflictException('Only an open or submitted order can be sent');
        }

        // A line may be partly sent: only the quantity not yet on a KOT goes out now.
        const unsentItems = (await context.findActiveItems())
          .map((item) => ({
            ...item,
            orderedQuantity: item.quantity,
            quantity: item.quantity - sentQuantity(item.kotItems, item.sentQuantity),
          }))
          .filter((item) => item.quantity > 0)
          .filter((item) => !options.itemIds || options.itemIds.includes(item.id));
        if (!unsentItems.length) throw new ConflictException('No unsent items to send');

        const kitchenItems: NewKotLine[] = [];
        const barItems: NewKotLine[] = [];
        for (const item of unsentItems) {
          const name = item.nameSnapshot ?? lineName(item.menuItem.name, item.variantName);
          const selection =
            item.selectionSnapshot == null
              ? null
              : orderSelectionSnapshotSchema.parse(item.selectionSnapshot);
          const notes =
            [
              item.specialInstructions,
              ...(selection?.modifiers.map((option) => option.kitchenNote || option.name) ?? []),
            ]
              .filter((note): note is string => Boolean(note))
              .join('; ') || null;
          const components = selection?.components.length
            ? selection.components
            : [
                {
                  menuItemId: item.menuItemId,
                  name,
                  itemType: item.itemTypeSnapshot ?? item.menuItem.itemType,
                  quantity: 1,
                },
              ];
          for (const component of components) {
            if (component.quantity > Math.floor(2147483647 / item.quantity)) {
              throw new BadRequestException('Combo quantity exceeds the supported maximum');
            }
            const line: NewKotLine = {
              orderItemId: item.id,
              componentMenuItemId: component.menuItemId,
              quantity: component.quantity * item.quantity,
              nameSnapshot: selection?.components.length ? `${component.name} — ${name}` : name,
              instructionsSnapshot: notes,
            };
            (component.itemType === 'FOOD' ? kitchenItems : barItems).push(line);
          }
        }
        const groups = [
          ...(kitchenItems.length
            ? [{ destination: 'KITCHEN' as const, items: kitchenItems }]
            : []),
          ...(barItems.length ? [{ destination: 'BAR' as const, items: barItems }] : []),
        ];

        const kots = await context.createKots(actor.userId, groups);
        await context.markSent(
          unsentItems.map(({ id, orderedQuantity }) => ({ id, quantity: orderedQuantity })),
        );
        await context.submit();
        return kots;
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException(
          'A kitchen ticket number was already used. Retry sending the order.',
        );
      }
      throw error;
    }
    this.printing.scheduleAutomatic(
      actor.restaurantId,
      kots.filter((kot) => kot.printStatus === 'QUEUED').map((kot) => kot.id),
    );
    const order = await this.repository.findById(actor.restaurantId, orderId);
    if (!order) throw new NotFoundException('Order not found');
    await this.notifications.ticketSent(
      actor.restaurantId,
      kots.map((kot) => kot.id),
    );
    return { kots: kots.map(toKot), order: toOrder(order) };
  }
}

function usesDispatch(
  settings: DispatchSettingsRecord,
  destination: KotQueueRecord['destination'],
): boolean {
  return destination === 'KITCHEN' ? settings.dispatchKitchenEnabled : settings.dispatchBarEnabled;
}
