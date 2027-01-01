/**
 * Fine-grained permissions expressed as `resource:action`.
 * Add new permissions here as sprints introduce new domains.
 *
 * Only `user:*`, `restaurant:*` and `dashboard:read` back modules that exist
 * today; the operational domains below (reservations, orders, KOT, billing,
 * payments) are defined and seeded ahead of their modules so the role matrix
 * is the single source of truth and enforcement is ready when they land.
 */
export const Permission = {
  // App shell
  DASHBOARD_READ: 'dashboard:read',

  // Reporting (revenue, GST, today's sales summary)
  REPORT_READ: 'report:read',

  // Identity & Access
  USER_READ: 'user:read',
  USER_WRITE: 'user:write',
  USER_DELETE: 'user:delete',

  // Role management (Settings → Roles)
  ROLE_READ: 'role:read',
  ROLE_WRITE: 'role:write',

  // Guided restaurant setup after signup (owner only)
  ONBOARDING_MANAGE: 'onboarding:manage',

  // Restaurant configuration
  /** See the floor: floor board, tables, sections and table statuses. */
  FLOOR_READ: 'floor:read',
  /** Open Restaurant settings and its tabs. */
  SETTINGS_READ: 'settings:read',
  RESTAURANT_WRITE: 'restaurant:write',
  TABLE_UPDATE_STATUS: 'table:update-status',
  /** Authority to set or clear a table's captain. */
  TABLE_ASSIGN_CAPTAIN: 'table:assign-captain',
  /** Eligibility to be a table's captain (not an authority; only the CAPTAIN role). */
  TABLE_BE_CAPTAIN: 'table:be-captain',

  // Menu
  MENU_READ: 'menu:read',
  MENU_WRITE: 'menu:write',
  /** Read a paper menu from photos (AI); results still need menu:write to save. */
  MENU_SCAN: 'menu:scan',

  // Daily operating checks. Existing roles receive these only through explicit role configuration.
  TASK_READ: 'task:read',
  TASK_MANAGE: 'task:manage',
  TASK_COMPLETE: 'task:complete',

  // Stock
  STOCK_READ: 'stock:read',
  INVENTORY_MANAGE: 'inventory:manage',
  /** Read a supplier invoice from photos (AI) into a purchase receipt. */
  INVENTORY_SCAN_INVOICE: 'inventory:scan-invoice',
  /** Run physical stock counts (blind by default) and apply them to stock. */
  STOCK_COUNT_WRITE: 'stock-count:write',

  // Reservations
  RESERVATION_READ: 'reservation:read',
  RESERVATION_WRITE: 'reservation:write',
  RESERVATION_ASSIGN_TABLE: 'reservation:assign-table',
  /** Move booked or seated guests, with their order and QR session, to another table (REST-118). */
  RESERVATION_MOVE_TABLE: 'reservation:move-table',
  /** Let a walk-in or reservation continue without the guest's phone code (REST-179). */
  RESERVATION_APPROVE_UNVERIFIED: 'reservation:approve-unverified',

  // Guest statistics (top spenders, lapsed regulars, no-shows; shows phone numbers)
  GUEST_READ: 'guest:read',

  // Orders
  ORDER_READ: 'order:read',
  ORDER_WRITE: 'order:write',
  ORDER_UPDATE: 'order:update',
  /** Void a whole order before prep, and void unsent or still-pending items (with a reason). */
  ORDER_VOID: 'order:void',
  /** Void items the kitchen or bar has started (preparing, ready or served). */
  ORDER_VOID_SENT: 'order:void-sent',

  // Kitchen order tickets
  KOT_READ: 'kot:read',
  KOT_WRITE: 'kot:write',
  KOT_UPDATE_STATUS: 'kot:update-status',
  /** Send ready orders from the dispatch table to the guest's table. */
  KOT_DISPATCH: 'kot:dispatch',

  // Billing
  BILL_READ: 'bill:read',
  BILL_WRITE: 'bill:write',
  BILL_GENERATE: 'bill:generate',
  BILL_UPDATE: 'bill:update',
  BILL_CANCEL: 'bill:cancel',
  BILL_DISCOUNT: 'bill:discount',
  /** Approve discounts above the staff limit and complimentary items (REST-133). */
  BILL_APPROVE_DISCOUNT: 'bill:approve-discount',
  /** Reprint a paid invoice (marked DUPLICATE); approve others' reprints (REST-134). */
  BILL_REPRINT: 'bill:reprint',

  // Payments
  PAYMENT_READ: 'payment:read',
  PAYMENT_WRITE: 'payment:write',

  // Day closing
  DAY_CLOSING_MANAGE: 'day-closing:manage',

  // QR table ordering (guest orders that go through captain approval)
  /** See the QR orders queue (all guest orders are visible; notifications stay targeted). */
  QR_ORDER_READ: 'qr-order:read',
  /** Approve, edit, reject or acknowledge guest rounds on the tables you captain. */
  QR_ORDER_APPROVE: 'qr-order:approve',
  /** Act on any table: approve escalated rounds, assign/reassign captains, handle alerts. */
  QR_ORDER_MANAGE: 'qr-order:manage',
  /** QR ordering settings, the UPI QR image, table cards and token rotation. */
  QR_SETTINGS_WRITE: 'qr-settings:write',

  // Waste management
  /** Log waste with one photo; without `waste:read` a user sees only their own entries. */
  WASTE_LOG: 'waste:log',
  /** See every waste entry, the log and the overview. */
  WASTE_READ: 'waste:read',
  /** Acknowledge or dispute escalated entries. Holders receive the escalations. */
  WASTE_REVIEW: 'waste:review',
  /** Edit the waste policy, waste reasons and buffer percentages. */
  WASTE_SETTINGS: 'waste:settings',

  // Loss Detective (case files name staff, so these stay with owners and managers)
  /** See variance reports, case files, evidence and live flags. */
  LOSS_READ: 'loss:read',
  /** Change case status, assignee, notes and actions; edit Loss Detective settings. Receives alerts. */
  LOSS_MANAGE: 'loss:manage',

  // Subscription
  /** See the invoices Restro sends the restaurant. */
  SUBSCRIPTION_READ: 'subscription:read',
  /** Pay those invoices. */
  SUBSCRIPTION_PAY: 'subscription:pay',
  /** Choose or change the restaurant's plan (Account Owner by default). */
  SUBSCRIPTION_MANAGE: 'subscription:manage',

  // AI assistant (Chotu)
  /** Ask Chotu questions about restaurant data (read-only; answers still limited by the user's other permissions). */
  ASSISTANT_USE: 'assistant:use',
} as const;

export type Permission = (typeof Permission)[keyof typeof Permission];

export const ALL_PERMISSIONS: readonly Permission[] = Object.values(Permission);
