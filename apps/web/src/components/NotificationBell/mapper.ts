import type { Notification } from '@rms/api-contract';

import { PLANS_PATH } from '@/app/(protected)/restaurant/settings/settings-nav';

const CATEGORIES: Record<Notification['type'], string> = {
  'kot.sent': 'New KOT',
  'kot.ready': 'Ready to serve',
  'reservation.created': 'Reservation',
  'qr.order.submitted': 'QR order',
  'qr.order.escalated': 'Escalated',
  'qr.no-captain': 'Needs a captain',
  'qr.bill.requested': 'Bill requested',
  'qr.call-server': 'Guest calling',
  'qr.payment.requested': 'Wants to pay',
  'waste.needs-review': 'Waste review',
  'waste.reviewed': 'Waste',
  'kot.item-voided': 'Item voided',
  'loss.case-opened': 'Loss Detective',
  'loss.flag': 'Loss flag',
  'stock-count.recount-requested': 'Recount',
  'table.moved': 'Table moved',
  'kot.item-wasted': 'Kitchen waste',
  'day-closing.closed': 'Day closed',
  'payment.received': 'Payment received',
  'subscription.expiring': 'Plan ending',
  'order.next-group': 'Start next',
};

/**
 * Where a QR or waste notification opens in the staff app, or null when the viewer can't open it.
 * A waste alert only reaches its reviewers or the person who logged it, both of whom can open it.
 */
export function qrNotificationHref(
  notification: Notification,
  permissions: { canReadQrOrders: boolean; canManageQrOrders: boolean; canReadBills: boolean },
): string | null {
  // Table moves only reach captains of the party (who hold order:read); open the new table's order.
  if (notification.type === 'table.moved' || notification.type === 'kot.item-wasted') {
    return `/orders/tables/${notification.entityId}`;
  }
  if (notification.entity === 'waste-entry') return `/waste/entries/${notification.entityId}`;
  if (notification.entity === 'kot-item-void') return `/waste/voids/${notification.entityId}`;
  // Day-closing notices only go to day-closing:manage holders, who can open the page.
  if (notification.entity === 'day-closing') return '/day-closing';
  // Plan reminders only go to the owner; the Plans page is open to everyone anyway.
  if (notification.entity === 'subscription') return PLANS_PATH;
  // Loss Detective notices only go to loss:manage / stock-count:write holders.
  if (notification.entity === 'loss-case') return `/inventory/loss/cases/${notification.entityId}`;
  if (notification.entity === 'loss-flag') return '/inventory/loss?tab=flags';
  if (notification.entity === 'stock-count')
    return `/inventory/stock-count/${notification.entityId}`;
  if (notification.type === 'qr.order.escalated' || notification.type === 'qr.no-captain') {
    return permissions.canManageQrOrders ? '/qr-orders/alerts' : null;
  }
  if (notification.entity === 'bill') {
    return permissions.canReadBills ? `/billing/${notification.entityId}` : null;
  }
  if (!permissions.canReadQrOrders) return null;
  if (notification.entity === 'qr-round') return `/qr-orders/rounds/${notification.entityId}`;
  if (notification.entity === 'qr-session') {
    return notification.type === 'qr.call-server'
      ? '/qr-orders'
      : `/qr-orders/sessions/${notification.entityId}/bill`;
  }
  return null;
}

export function notificationView(
  notification: Notification,
  permissions: {
    canReadOrders: boolean;
    canWriteReservations: boolean;
    canReadQrOrders?: boolean;
    canManageQrOrders?: boolean;
    canReadBills?: boolean;
  },
): { category: string; tone: string; action: string | null } {
  const category = CATEGORIES[notification.type];
  const qrHref = qrNotificationHref(notification, {
    canReadQrOrders: permissions.canReadQrOrders ?? false,
    canManageQrOrders: permissions.canManageQrOrders ?? false,
    canReadBills: permissions.canReadBills ?? false,
  });
  const action =
    notification.type === 'subscription.expiring'
      ? 'See plans'
      : notification.type === 'payment.received'
        ? qrHref
          ? 'Open bill'
          : null
        : notification.type === 'table.moved' || notification.type === 'kot.item-wasted'
          ? 'View order'
          : notification.type.startsWith('waste.')
            ? notification.type === 'waste.needs-review'
              ? 'Review'
              : 'Open'
            : notification.type.startsWith('qr.')
              ? qrHref
                ? notification.type === 'qr.order.submitted'
                  ? 'Review order'
                  : notification.type === 'qr.bill.requested' ||
                      notification.type === 'qr.payment.requested'
                    ? 'Open bill'
                    : 'Open'
                : null
              : notification.entity === 'order' && notification.tableId && permissions.canReadOrders
                ? 'View order'
                : notification.entity === 'reservation' && permissions.canWriteReservations
                  ? 'View reservation'
                  : null;
  return {
    category,
    tone:
      notification.type === 'kot.ready'
        ? 'ready'
        : notification.entity === 'reservation'
          ? 'reservation'
          : 'ticket',
    action,
  };
}

export function notificationPanelDescription(permissions: {
  canManageRestaurant: boolean;
  canManageReservations: boolean;
  canUpdateKots: boolean;
}): string {
  if (permissions.canManageRestaurant) return 'Restaurant and service updates';
  if (permissions.canManageReservations) return 'Guest bookings and service updates';
  if (permissions.canUpdateKots) return 'Kitchen and bar ticket updates';
  return 'Your recent updates';
}

export function notificationBody(notification: Notification): string {
  if (notification.type !== 'reservation.created') return notification.body;
  const boundary = notification.body.lastIndexOf(', ');
  if (boundary < 0) return notification.body;
  const date = new Date(notification.body.slice(boundary + 2));
  if (Number.isNaN(date.getTime())) return notification.body;
  return (
    notification.body.slice(0, boundary + 2) +
    new Intl.DateTimeFormat(undefined, {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(date)
  );
}

export function notificationTimeAgo(iso: string, now: number = Date.now()): string {
  const seconds = Math.max(0, Math.floor((now - new Date(iso).getTime()) / 1000));
  if (seconds < 60) return 'Just now';
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
  return `${Math.floor(seconds / 86400)}d ago`;
}
