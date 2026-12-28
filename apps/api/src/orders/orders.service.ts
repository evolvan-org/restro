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
  type ArrangeServingGroupsRequest,
  type CaptainOrderListQuery,
  type CaptainOrderListResponse,
  type CompleteOrderResponse,
  type CreateOrderRequest,
  type DispatchBoardResponse,
  type FireOrderResponse,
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
  type StartNextGroupRequest,
  type UpdateKotItemsRequest,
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
import { activeQuantity, groupOrdinal, nextServingGroup, readyGroups } from './kot-progress';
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
  type KotItemChange,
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

  /** Dish-level progress on a ticket (REST-182): start, tick ready (or undo), or serve. */
  async updateKotItems(
    actor: Actor,
    kotId: string,
    input: UpdateKotItemsRequest,
  ): Promise<UpdateKotStatusResponse> {
    const { record, roundReady, groupReady, nextGroupDue } = await this.repository.withLockedKot(
      actor.restaurantId,
      kotId,
      async (context) => {
        const { kot } = context;
        if (!kot) throw new NotFoundException('KOT not found');
        if (kot.voidedAt) throw new ConflictException('This ticket was voided');
        if (kot.heldAt) {
          throw new ConflictException('Release this ticket from hold before advancing it');
        }
        if (
          input.action === 'SERVE' &&
          usesDispatch(await context.dispatchSettings(), kot.destination)
        ) {
          throw new ConflictException(
            'This order goes through dispatch. Send it from the Dispatch screen.',
          );
        }
        const { changes, event } = planItemChanges(kot, input);
        const applied = await context.applyItems(changes, event);
        if (input.action === 'START') {
          // REST-102: a dish's recipe stock is used once the kitchen starts it, not when it's sent.
          await this.stockConsumption.consumeKot(context.tx, actor.restaurantId, actor.userId, {
            id: kot.id,
            kotNumber: kot.kotNumber,
            itemIds: input.itemIds,
          });
        }
        const readyBefore = readyGroups(kot.items);
        return {
          ...applied,
          // One "Order ready" per group on the ticket, not one per dish.
          groupReady:
            input.action === 'READY' &&
            [...readyGroups(applied.record.items)].some((group) => !readyBefore.has(group)),
          nextGroupDue:
            input.action === 'SERVE' && Boolean((await context.nextServingGroup())?.reminder),
        };
      },
      actor.userId,
      input.action === 'START',
    );
    if (groupReady) {
      await this.notifications.ticketReady(actor.restaurantId, record.id, actor.userId);
    }
    if (nextGroupDue) {
      await this.notifications.nextGroupReminder(actor.restaurantId, record.orderId);
    }
    if (record.qrRound) {
      // Push kitchen progress to the guest tracker within seconds instead of its next refresh.
      // "round.ready" fires once, when the whole round is Ready (tickets were stamped together).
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

  /** REST-180: "Send to table" sends exactly what the slip shows, or nothing if it changed. */
  async sendDispatch(actor: Actor, input: SendDispatchRequest): Promise<SendDispatchResponse> {
    const { sent, nextGroupDue } = await this.repository.withLockedOrderKots(
      actor.restaurantId,
      input.orderId,
      input.items.map(({ kotItemId }) => kotItemId),
      actor.userId,
      async (context) => {
        const { tickets } = context;
        const known = new Set(tickets.flatMap(({ items }) => items.map(({ id }) => id)));
        if (input.items.some(({ kotItemId }) => !known.has(kotItemId))) {
          throw new NotFoundException('Order not found');
        }
        const wanted = new Map(input.items.map((item) => [item.kotItemId, item.quantity]));
        const settings = await context.dispatchSettings();
        const plans = tickets.map((ticket) => ({
          ticket,
          lines: ticket.items.filter(({ id }) => wanted.has(id)),
        }));
        for (const { ticket, lines } of plans) {
          if (
            ticket.voidedAt ||
            lines.some((line) => line.readyQuantity - line.servedQuantity !== wanted.get(line.id))
          ) {
            throw new ConflictException(
              'This order changed on another screen. Check it and try again.',
            );
          }
          if (!usesDispatch(settings, ticket.destination)) {
            throw new ConflictException('Dispatch is off for this station.');
          }
        }
        const records: KotQueueRecord[] = [];
        for (const { ticket, lines } of plans) {
          const { record } = await context.applyItems(
            ticket,
            lines.map((line) => ({ id: line.id, servedQuantity: line.readyQuantity })),
            {
              action: 'ITEM_SERVED',
              reason: describeItems(
                lines.map((line) => ({ line, quantity: wanted.get(line.id) ?? 0 })),
              ),
            },
          );
          records.push(record);
        }
        return {
          sent: records,
          nextGroupDue: Boolean((await context.nextServingGroup())?.reminder),
        };
      },
    );
    if (nextGroupDue) {
      await this.notifications.nextGroupReminder(actor.restaurantId, input.orderId);
    }
    const rounds = new Map(sent.map((ticket) => [ticket.qrRoundId, ticket.qrRound]));
    for (const [roundId, round] of rounds) {
      if (!round) continue;
      await this.qrRealtime.publish(actor.restaurantId, [round.sessionId], {
        kind: 'round.kitchen',
        tableId: round.tableId,
        ...(roundId && { roundId }),
      });
    }
    return input;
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
              // A combo's parts are served together.
              servingGroup: item.servingGroup,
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

  /**
   * Moves dishes between Serve 1st, 2nd and 3rd (REST-182). A dish can move until the kitchen or bar
   * starts it: unsent units and ticket lines not yet started follow the new group.
   */
  async arrangeServingGroups(
    actor: Actor,
    orderId: string,
    input: ArrangeServingGroupsRequest,
  ): Promise<Order> {
    const order = await this.repository.withLockedOrder(
      actor.restaurantId,
      orderId,
      async (context) => {
        requireOpenOrder(context.order);
        const state = await context.servingState();
        const now = new Date();
        for (const { orderItemId, servingGroup } of input.items) {
          const line = state.items.find(({ id }) => id === orderItemId);
          if (!line) throw new NotFoundException('Order item not found');
          const unsent = line.quantity - sentQuantity(line.kotItems, line.sentQuantity);
          const movable = line.kotItems.filter(
            (item) => item.status === 'PENDING' && activeQuantity(item) > 0,
          );
          if (
            line.servingGroup === servingGroup &&
            movable.every((item) => item.servingGroup === servingGroup)
          ) {
            continue;
          }
          if (unsent <= 0 && movable.length === 0) {
            throw new ConflictException('This dish has already been started, so it can’t be moved');
          }
          const started = servingGroup <= state.servingGroup;
          await context.moveLine(
            line.id,
            servingGroup,
            movable.map((item) => ({
              id: item.id,
              calledAt: started ? (item.calledAt ?? now) : null,
            })),
          );
        }
        return context.refresh();
      },
    );
    return toOrder(order);
  }

  /** The captain starts the next waiting group, early if they like (REST-182). */
  async startNextGroup(
    actor: Actor,
    orderId: string,
    input: StartNextGroupRequest,
  ): Promise<Order> {
    const { order, tickets } = await this.repository.withLockedOrder(
      actor.restaurantId,
      orderId,
      async (context) => {
        requireOpenOrder(context.order);
        const { items } = await context.servingState();
        const next = nextServingGroup(items.flatMap(({ kotItems }) => kotItems));
        if (next?.group !== input.expectedGroup) {
          throw new ConflictException(
            next
              ? `Serve ${groupOrdinal(next.group)} is next. Refresh and try again.`
              : 'Every group has already been started.',
          );
        }
        const started = await context.startGroup(next.group, actor.userId);
        return { tickets: started, order: await context.refresh() };
      },
    );
    this.printing.printGroupSlips(
      actor.restaurantId,
      tickets.map(toKotQueueItem),
      input.expectedGroup,
    );
    return toOrder(order);
  }
}

function requireOpenOrder(order: Pick<OrderRecord, 'status'> | null): void {
  if (!order) throw new NotFoundException('Order not found');
  if (!['OPEN', 'SUBMITTED'].includes(order.status)) {
    throw new ConflictException('Order cannot be changed');
  }
}

type KotLine = KotQueueRecord['items'][number];

/** "Butter Naan 2 of 6, Dal Makhani 1 of 1" for the ticket's history. */
function describeItems(entries: readonly { line: KotLine; quantity: number }[]): string {
  return entries
    .map(({ line, quantity }) => {
      const name =
        line.nameSnapshot ?? lineName(line.orderItem.menuItem.name, line.orderItem.variantName);
      return `${name} ${quantity} of ${activeQuantity(line)}`;
    })
    .join(', ');
}

/** Checks a request against the locked ticket and turns it into line changes with their history. */
function planItemChanges(
  kot: KotQueueRecord,
  input: UpdateKotItemsRequest,
): { changes: KotItemChange[]; event: { action: string; reason: string } } {
  const lineOf = (id: string): KotLine => {
    const line = kot.items.find((item) => item.id === id);
    if (!line) throw new NotFoundException('Dish not found on this ticket');
    if (activeQuantity(line) <= 0) throw new ConflictException('This dish was voided');
    return line;
  };
  const stale = (): ConflictException =>
    new ConflictException('This ticket has changed on another screen. Refresh and try again.');

  switch (input.action) {
    case 'START': {
      const lines = input.itemIds.map(lineOf);
      for (const line of lines) {
        if (!line.calledAt) {
          throw new ConflictException('This dish is waiting for the captain to start its group');
        }
        if (line.status !== 'PENDING') throw stale();
      }
      return {
        changes: lines.map(({ id }) => ({ id, start: true })),
        event: {
          action: 'ITEM_START',
          reason: describeItems(lines.map((line) => ({ line, quantity: activeQuantity(line) }))),
        },
      };
    }
    case 'READY': {
      const entries = input.items.map(({ id, expectedReadyQuantity, readyQuantity }) => {
        const line = lineOf(id);
        if (line.status === 'PENDING') {
          throw new ConflictException('Start this dish before marking it ready');
        }
        if (line.readyQuantity !== expectedReadyQuantity) throw stale();
        if (readyQuantity < line.servedQuantity) {
          throw new ConflictException('This was already sent to the table, so it can’t be undone');
        }
        if (readyQuantity > activeQuantity(line)) throw stale();
        return { line, quantity: readyQuantity };
      });
      const undo = entries.some(({ line, quantity }) => quantity < line.readyQuantity);
      return {
        changes: entries.map(({ line, quantity }) => ({ id: line.id, readyQuantity: quantity })),
        event: { action: undo ? 'ITEM_UNDO' : 'ITEM_READY', reason: describeItems(entries) },
      };
    }
    case 'SERVE': {
      const entries = input.items.map(({ id, quantity }) => {
        const line = lineOf(id);
        if (quantity > line.readyQuantity - line.servedQuantity) throw stale();
        return { line, quantity };
      });
      return {
        changes: entries.map(({ line, quantity }) => ({
          id: line.id,
          servedQuantity: line.servedQuantity + quantity,
        })),
        event: { action: 'ITEM_SERVED', reason: describeItems(entries) },
      };
    }
  }
}

function usesDispatch(
  settings: DispatchSettingsRecord,
  destination: KotQueueRecord['destination'],
): boolean {
  return destination === 'KITCHEN' ? settings.dispatchKitchenEnabled : settings.dispatchBarEnabled;
}
