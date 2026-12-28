import { type Notification, notificationSchema } from '@rms/api-contract';
import { NotificationEntity, NotificationType } from '@rms/db';

import type { NotificationRecord } from './notifications.repository';

const notificationTypes = {
  [NotificationType.KOT_SENT]: 'kot.sent',
  [NotificationType.KOT_READY]: 'kot.ready',
  [NotificationType.RESERVATION_CREATED]: 'reservation.created',
  [NotificationType.QR_ORDER_SUBMITTED]: 'qr.order.submitted',
  [NotificationType.QR_ORDER_ESCALATED]: 'qr.order.escalated',
  [NotificationType.QR_NO_CAPTAIN]: 'qr.no-captain',
  [NotificationType.QR_BILL_REQUESTED]: 'qr.bill.requested',
  [NotificationType.QR_CALL_SERVER]: 'qr.call-server',
  [NotificationType.QR_PAYMENT_REQUESTED]: 'qr.payment.requested',
  [NotificationType.WASTE_NEEDS_REVIEW]: 'waste.needs-review',
  [NotificationType.WASTE_REVIEWED]: 'waste.reviewed',
  [NotificationType.KOT_ITEM_VOIDED]: 'kot.item-voided',
  [NotificationType.LOSS_CASE_OPENED]: 'loss.case-opened',
  [NotificationType.LOSS_FLAG]: 'loss.flag',
  [NotificationType.STOCK_COUNT_RECOUNT]: 'stock-count.recount-requested',
  [NotificationType.TABLE_MOVED]: 'table.moved',
  [NotificationType.KOT_ITEM_WASTED]: 'kot.item-wasted',
  [NotificationType.DAY_CLOSED]: 'day-closing.closed',
  [NotificationType.PAYMENT_RECEIVED]: 'payment.received',
  [NotificationType.SUBSCRIPTION_EXPIRING]: 'subscription.expiring',
  [NotificationType.ORDER_NEXT_GROUP]: 'order.next-group',
} satisfies Record<NotificationType, Notification['type']>;

const notificationEntities = {
  [NotificationEntity.ORDER]: 'order',
  [NotificationEntity.RESERVATION]: 'reservation',
  [NotificationEntity.QR_ROUND]: 'qr-round',
  [NotificationEntity.QR_SESSION]: 'qr-session',
  [NotificationEntity.TABLE]: 'table',
  [NotificationEntity.WASTE_ENTRY]: 'waste-entry',
  [NotificationEntity.KOT_ITEM_VOID]: 'kot-item-void',
  [NotificationEntity.LOSS_CASE]: 'loss-case',
  [NotificationEntity.LOSS_FLAG]: 'loss-flag',
  [NotificationEntity.STOCK_COUNT]: 'stock-count',
  [NotificationEntity.DAY_CLOSING]: 'day-closing',
  [NotificationEntity.BILL]: 'bill',
  [NotificationEntity.SUBSCRIPTION]: 'subscription',
} satisfies Record<NotificationEntity, Notification['entity']>;

export function toNotification(record: NotificationRecord): Notification {
  return notificationSchema.parse({
    ...record,
    type: notificationTypes[record.type],
    entity: notificationEntities[record.entity],
    readAt: record.readAt?.toISOString() ?? null,
    createdAt: record.createdAt.toISOString(),
  });
}
