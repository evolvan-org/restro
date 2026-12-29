import { z } from 'zod';

import { okResponseSchema, paginatedResponseSchema, paginationQuerySchema } from './common';

export const notificationTypeSchema = z.enum([
  'kot.sent',
  'kot.ready',
  'reservation.created',
  'qr.order.submitted',
  'qr.order.escalated',
  'qr.no-captain',
  'qr.bill.requested',
  'qr.call-server',
  'qr.payment.requested',
  'waste.needs-review',
  'waste.reviewed',
  'kot.item-voided',
  'loss.case-opened',
  'loss.flag',
  'stock-count.recount-requested',
  'table.moved',
  /** The kitchen or bar wasted a dish (REST-151); `entityId` is the table, for its captain. */
  'kot.item-wasted',
  /** A business day was closed (REST-131); `entityId` is the day-closing record. */
  'day-closing.closed',
  /** A guest's online payment was captured (REST-162); `entityId` is the bill. */
  'payment.received',
  /** The plan or trial ends soon (REST-171); `entityId` is the restaurant. */
  'subscription.expiring',
  /** Everything started is served and another group waits (REST-182); `entityId` is the order. */
  'order.next-group',
]);
/** Low-key notification types: shown in the bell, but no chime or vibration. */
export const SILENT_NOTIFICATION_TYPES = ['qr.no-captain'] as const;
export const notificationSchema = z
  .object({
    id: z.string().uuid(),
    type: notificationTypeSchema,
    title: z.string(),
    body: z.string(),
    entity: z.enum([
      'order',
      'reservation',
      'qr-round',
      'qr-session',
      'table',
      'waste-entry',
      'kot-item-void',
      'loss-case',
      'loss-flag',
      'stock-count',
      'day-closing',
      'bill',
      'subscription',
    ]),
    entityId: z.string().uuid(),
    tableId: z.string().uuid().nullable(),
    readAt: z.string().datetime().nullable(),
    createdAt: z.string().datetime(),
  })
  .strict();

export const notificationListQuerySchema = paginationQuerySchema.strict();
export const notificationListResponseSchema = paginatedResponseSchema(notificationSchema).extend({
  unreadCount: z.number().int().nonnegative(),
});
export const markNotificationsReadResponseSchema = okResponseSchema;
export const notificationRealtimeConfigSchema = z
  .object({ key: z.string().min(1), cluster: z.string().min(1), channel: z.string().min(1) })
  .strict();
export const notificationChannelAuthRequestSchema = z
  .object({
    socket_id: z
      .string()
      .regex(/^\d+\.\d+$/)
      .max(100),
    channel_name: z.string().min(1).max(200),
  })
  .strict();
export const notificationChannelAuthResponseSchema = z.object({ auth: z.string() }).strict();
export const NOTIFICATION_CHANGED_EVENT = 'notifications.changed';
export const notificationChangedEventSchema = z
  .object({
    kind: z.enum(['created', 'read']),
    /** True for low-key alerts (e.g. a no-captain scan): no chime or vibration. */
    silent: z.boolean().optional(),
  })
  .strict();

export type Notification = z.infer<typeof notificationSchema>;
export type NotificationListQuery = z.infer<typeof notificationListQuerySchema>;
export type NotificationListResponse = z.infer<typeof notificationListResponseSchema>;
export type MarkNotificationsReadResponse = z.infer<typeof markNotificationsReadResponseSchema>;
export type NotificationRealtimeConfig = z.infer<typeof notificationRealtimeConfigSchema>;
export type NotificationChannelAuthRequest = z.infer<typeof notificationChannelAuthRequestSchema>;
export type NotificationChannelAuthResponse = z.infer<typeof notificationChannelAuthResponseSchema>;
export type NotificationChangedEvent = z.infer<typeof notificationChangedEventSchema>;
