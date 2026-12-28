import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import {
  type MarkNotificationsReadResponse,
  type NotificationListQuery,
  type NotificationListResponse,
  type Reservation,
} from '@rms/api-contract';
import { NotificationEntity, NotificationType } from '@rms/db';
import { Permission } from '@rms/permissions';
import { buildPageMeta, formatTableLabel } from '@rms/shared';

import type { Actor } from '../common/auth/authenticated-request';
import { roleCan } from '../common/auth/role-access';
import { errorDiagnostics } from '../common/logging/error-diagnostics';
import { NotificationPublisher } from './notification-publisher.service';
import { toNotification } from './notifications.mapper';
import { type NewNotification, NotificationsRepository } from './notifications.repository';
import { type PushMessage, PushService } from './push.service';

export type { NewNotification } from './notifications.repository';

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    private readonly repository: NotificationsRepository,
    private readonly publisher: NotificationPublisher,
    private readonly push: PushService,
  ) {}

  /**
   * Targeted delivery used by QR ordering: saved alert (bell), live Pusher event and Web Push, to
   * exactly `recipientIds` — never broadcast. Best effort after the business write has committed.
   */
  async deliver(
    restaurantId: string,
    recipientIds: readonly string[],
    payload: NewNotification,
    push: Omit<PushMessage, 'title' | 'body'>,
  ): Promise<void> {
    const ids = [...new Set(recipientIds)];
    if (ids.length === 0) return;
    await this.bestEffort(async () => {
      await this.repository.createForUsers(restaurantId, ids, payload);
      await this.publisher.publish(restaurantId, ids, {
        kind: 'created',
        ...(push.silent && { silent: true }),
      });
    });
    await this.push.send(restaurantId, ids, {
      ...push,
      title: payload.title,
      body: payload.body,
    });
  }

  /** Active users whose role holds `permission` (and `eligibility`, when given). */
  async usersWith(
    restaurantId: string,
    permission: Permission,
    eligibility?: Permission,
  ): Promise<string[]> {
    return this.recipients(restaurantId, permission, undefined, eligibility);
  }

  async list(actor: Actor, query: NotificationListQuery): Promise<NotificationListResponse> {
    const { data, total, unreadCount } = await this.repository.list(actor, query);
    return {
      data: data.map(toNotification),
      meta: buildPageMeta(query.page, query.pageSize, total),
      unreadCount,
    };
  }

  async markRead(actor: Actor, id?: string): Promise<MarkNotificationsReadResponse> {
    if (id && !(await this.repository.findOwned(actor, id))) {
      throw new NotFoundException('Notification not found');
    }
    const count = await this.repository.markRead(actor, id);
    if (count > 0) {
      await this.publisher.publish(actor.restaurantId, [actor.userId], { kind: 'read' });
    }
    return { ok: true };
  }

  async ticketSent(restaurantId: string, ticketIds: string[]): Promise<void> {
    await this.bestEffort(async () => {
      if (ticketIds.length === 0) return;
      const recipients = await this.recipients(restaurantId, Permission.KOT_UPDATE_STATUS);
      if (recipients.length === 0) return;
      for (const id of ticketIds) {
        const ticket = await this.repository.findTicket(restaurantId, id);
        if (!ticket) continue;
        await this.repository.createForUsers(restaurantId, recipients, {
          type: NotificationType.KOT_SENT,
          title: 'New order',
          body: `${ticket.destination === 'KITCHEN' ? 'Kitchen' : 'Bar'} ticket ${ticket.kotNumber} — Table ${ticketTableLabel(ticket)}`,
          entity: NotificationEntity.ORDER,
          entityId: ticket.orderId,
          tableId: ticket.order.tableId,
        });
        await this.publisher.publish(restaurantId, recipients, { kind: 'created' });
      }
    });
  }

  /** "Order ready" to whoever sent the ticket and the table's captain (REST-173), never the actor. */
  async ticketReady(restaurantId: string, ticketId: string, actorUserId: string): Promise<void> {
    await this.bestEffort(async () => {
      const ticket = await this.repository.findTicket(restaurantId, ticketId);
      if (!ticket) return;
      const captainId = ticket.order.table.captainUserId;
      const users = await this.repository.findActiveUsers(restaurantId);
      const recipients = users
        .filter(
          (user) =>
            user.id !== actorUserId &&
            roleCan(user.role, Permission.ORDER_READ) &&
            (user.id === ticket.createdByUserId ||
              (user.id === captainId && roleCan(user.role, Permission.TABLE_BE_CAPTAIN))),
        )
        .map((user) => user.id);
      const viaDispatch =
        ticket.destination === 'KITCHEN'
          ? ticket.restaurant.dispatchKitchenEnabled
          : ticket.restaurant.dispatchBarEnabled;
      await this.deliver(
        restaurantId,
        recipients,
        {
          type: NotificationType.KOT_READY,
          title: 'Order ready',
          body: `Ticket ${ticket.kotNumber} — Table ${ticketTableLabel(ticket)} is ${viaDispatch ? 'ready at the dispatch table' : 'ready to serve'}`,
          entity: NotificationEntity.ORDER,
          entityId: ticket.orderId,
          tableId: ticket.order.tableId,
        },
        { url: `/orders/tables/${ticket.order.tableId}`, tag: `kot-ready-${ticket.id}` },
      );
    });
  }

  /** REST-182: everything started is served and another group waits, so tell the table's captain. */
  async nextGroupReminder(restaurantId: string, orderId: string): Promise<void> {
    await this.bestEffort(async () => {
      const order = await this.repository.findOrderTable(restaurantId, orderId);
      if (!order?.table.captainUserId) return;
      const recipients = await this.recipients(
        restaurantId,
        Permission.ORDER_READ,
        order.table.captainUserId,
        Permission.TABLE_BE_CAPTAIN,
      );
      await this.deliver(
        restaurantId,
        recipients,
        {
          type: NotificationType.ORDER_NEXT_GROUP,
          title: 'Start the next dishes?',
          body: `Table ${ticketTableLabel({ order })} has been served. Start the next group when the guests are ready.`,
          entity: NotificationEntity.ORDER,
          entityId: orderId,
          tableId: order.tableId,
        },
        { url: `/orders/tables/${order.tableId}`, tag: `next-group-${orderId}` },
      );
    });
  }

  async reservationCreated(restaurantId: string, reservation: Reservation): Promise<void> {
    await this.bestEffort(() =>
      this.notify(restaurantId, Permission.RESERVATION_WRITE, {
        type: NotificationType.RESERVATION_CREATED,
        title: 'New reservation',
        body: `${reservation.guest.guestName} — party of ${reservation.partySize}, ${reservation.reservationAt}`,
        entity: NotificationEntity.RESERVATION,
        entityId: reservation.id,
        tableId: reservation.tableId,
      }),
    );
  }

  private async notify(
    restaurantId: string,
    permission: Permission,
    payload: NewNotification,
    recipientId?: string,
    eligibility?: Permission,
  ): Promise<void> {
    const ids = await this.recipients(restaurantId, permission, recipientId, eligibility);
    if (ids.length === 0) return;
    await this.repository.createForUsers(restaurantId, ids, payload);
    await this.publisher.publish(restaurantId, ids, { kind: 'created' });
  }

  private async recipients(
    restaurantId: string,
    permission: Permission,
    recipientId?: string,
    eligibility?: Permission,
  ): Promise<string[]> {
    const users = await this.repository.findActiveUsers(restaurantId);
    return users
      .filter(
        (user) =>
          (!recipientId || user.id === recipientId) &&
          roleCan(user.role, permission) &&
          (!eligibility || roleCan(user.role, eligibility)),
      )
      .map((user) => user.id);
  }

  private async bestEffort(action: () => Promise<void>): Promise<void> {
    try {
      await action();
    } catch (error) {
      this.logger.warn(
        'Notification creation failed after a committed operation',
        errorDiagnostics(error),
      );
    }
  }
}

function ticketTableLabel(ticket: {
  order: { table: { tableNumber: string; mergedTables: { tableNumber: string }[] } };
}): string {
  const { tableNumber, mergedTables } = ticket.order.table;
  return formatTableLabel(
    tableNumber,
    mergedTables.map((merged) => merged.tableNumber),
  );
}
