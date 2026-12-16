import { Permission } from '@rms/permissions';
import type { DriveStep } from 'driver.js';

import { isNavItemVisible, NAV_ITEMS } from '@/components/AppSidebar/navigation';

export type TourGroup = 'welcome' | 'service' | 'manage' | 'settings' | 'finish';

/**
 * One stop of the product tour. A stop with an `href` opens that page first; one without stays on
 * the current page. `anchor` is the `data-tour` id it highlights (none = a centred card).
 */
export type TourStop = {
  id: string;
  group: TourGroup;
  href?: string;
  anchor?: string;
  /** The role must hold all of these to see the stop (on top of seeing its page). */
  requires?: readonly Permission[];
  /** Left out below this viewport width (px), where its control is hidden by the layout. */
  minWidth?: number;
  title: string;
  description: string;
};

/** What every step carries, read by the tour to open the right page before moving. */
export type TourStepData = { stopId: string; href?: string };

/**
 * The product tour, in order: the service loop first, then running the restaurant, then settings.
 * Stops only point at controls that are always on the page; anything that needs data (table
 * tiles, orders, bills) is explained in the text instead.
 */
export const TOUR_STOPS: readonly TourStop[] = [
  {
    id: 'welcome',
    group: 'welcome',
    title: 'Welcome to Restro',
    description:
      'Let’s walk through the app page by page: running service first, then managing the restaurant. Use Next and Back, or press Esc to skip.',
  },
  // ---- Service --------------------------------------------------------------------------------
  {
    id: 'floor',
    group: 'service',
    href: '/dashboard',
    anchor: 'page-title',
    title: 'Floor board',
    description:
      'Your live floor. Each tile is a table with its status and how long it has been seated. Tap a free table to seat guests, or a busy one to open its order. Owners and managers can switch to Reporting for today’s numbers.',
  },
  {
    id: 'floor-walk-in',
    group: 'service',
    href: '/dashboard',
    anchor: 'floor-seat-walk-in',
    requires: [Permission.RESERVATION_WRITE],
    title: 'Seat a walk-in',
    description:
      'Guests without a booking? Pick a table and the party size; the table turns occupied and its timer starts.',
  },
  {
    id: 'floor-attention',
    group: 'service',
    href: '/dashboard',
    anchor: 'floor-attention',
    // The rail only shows from the `lg` breakpoint; below it lives in a sheet.
    minWidth: 1024,
    title: 'Needs attention',
    description:
      'Tables waiting too long, bills requested and reservations arriving soon, most urgent first. Clear this list and service runs smoothly.',
  },
  {
    id: 'orders',
    group: 'service',
    href: '/orders',
    anchor: 'orders-title',
    title: 'Orders',
    description:
      'An order starts from a table: open it from the floor board and add dishes. Send to kitchen creates a ticket (KOT) for each station. Once the food is served, Generate bill. Every order is listed here.',
  },
  {
    id: 'qr-orders',
    group: 'service',
    href: '/qr-orders',
    anchor: 'qr-orders-title',
    title: 'QR orders',
    description:
      'Guests can order from the QR code on their table. Each round waits here until you review it, then Approve & send to kitchen or reject it. Turn on notifications so you never miss one.',
  },
  {
    id: 'reservations',
    group: 'service',
    href: '/reservations',
    anchor: 'reservations-tabs',
    title: 'Reservations',
    description:
      'Bookings for the day, filtered by status. Move between days to plan ahead; when guests arrive, seat them on a table.',
  },
  {
    id: 'reservations-new',
    group: 'service',
    href: '/reservations',
    anchor: 'reservations-new',
    requires: [Permission.RESERVATION_WRITE],
    title: 'Take a booking',
    description: 'Add a reservation with the guest’s name, phone, party size and time.',
  },
  {
    id: 'billing',
    group: 'service',
    href: '/billing',
    anchor: 'billing-title',
    title: 'Billing',
    description:
      'Bills are generated from a table’s order. Record the payment by cash, card or UPI, split it or add a tip; paying closes the bill and frees the table. Here you see revenue by table for any period.',
  },
  {
    id: 'waste',
    group: 'service',
    href: '/waste',
    anchor: 'waste-tabs',
    title: 'Waste',
    description:
      'Track what gets thrown away and why. Entries over your limit go to a manager for review.',
  },
  {
    id: 'waste-log',
    group: 'service',
    href: '/waste',
    anchor: 'waste-log',
    requires: [Permission.WASTE_LOG],
    title: 'Log waste',
    description: 'Take a photo of the waste, pick a reason, and it’s recorded against stock.',
  },
  // ---- Manage ---------------------------------------------------------------------------------
  {
    id: 'tasks',
    group: 'manage',
    href: '/operating-tasks',
    anchor: 'tasks-title',
    title: 'Operating checks',
    description:
      'Daily opening, closing, cleaning, temperature and expiry checks. Staff record each outcome; exceptions stay open until someone resolves them.',
  },
  {
    id: 'tasks-assign',
    group: 'manage',
    href: '/operating-tasks',
    anchor: 'tasks-assign',
    requires: [Permission.TASK_MANAGE],
    title: 'Assign a check',
    description: 'Create a check, choose who does it and when.',
  },
  {
    id: 'menu',
    group: 'manage',
    href: '/menu/items',
    anchor: 'menu-categories',
    title: 'Menu',
    description:
      'Your dishes by category, with prices, variants and add-ons. Changes show at once on orders and the guest QR menu.',
  },
  {
    id: 'menu-add',
    group: 'manage',
    href: '/menu/items',
    anchor: 'menu-add',
    requires: [Permission.MENU_WRITE],
    title: 'Add a dish',
    description:
      'Add a dish and its recipe. Recipes deduct ingredients from stock as dishes sell and drive your food cost.',
  },
  {
    id: 'menu-import',
    group: 'manage',
    href: '/menu/items',
    anchor: 'menu-import',
    requires: [Permission.MENU_WRITE, Permission.MENU_SCAN],
    title: 'Import from a photo',
    description: 'Snap your printed menu and Restro reads the dishes and prices for you to check.',
  },
  {
    id: 'inventory',
    group: 'manage',
    href: '/inventory',
    anchor: 'inventory-views',
    title: 'Inventory',
    description:
      'Ingredients and stock levels, batches, every stock movement, suppliers, purchase orders and goods received.',
  },
  {
    id: 'inventory-scan',
    group: 'manage',
    href: '/inventory',
    anchor: 'inventory-scan',
    requires: [Permission.INVENTORY_SCAN_INVOICE],
    title: 'Scan a supplier invoice',
    description:
      'Photograph an invoice to receive the stock and update ingredient costs in one step.',
  },
  {
    id: 'loss',
    group: 'manage',
    href: '/inventory/loss',
    anchor: 'loss-sections',
    title: 'Loss Detective',
    description:
      'Compares your stock counts with what recipes, receipts and voids say you should have, and opens a case when stock goes missing.',
  },
  {
    id: 'margins',
    group: 'manage',
    href: '/margins',
    anchor: 'margins-title',
    title: 'Margins',
    description:
      'Food cost and margin per dish, worked out from each recipe and your latest ingredient prices.',
  },
  {
    id: 'feedback',
    group: 'manage',
    href: '/guest-feedback',
    anchor: 'feedback-customize',
    title: 'Guest feedback',
    description:
      'Guests rate their visit from the QR menu. Customize the questions here and follow the ratings over time.',
  },
  // ---- Settings -------------------------------------------------------------------------------
  {
    id: 'settings',
    group: 'settings',
    href: '/restaurant/settings',
    anchor: 'settings-nav',
    title: 'Settings',
    description:
      'Your profile and security, restaurant details, team and roles, floor and tables, taxes, printing, QR ordering and more. Each section shows only what your role can change.',
  },
  {
    id: 'stations',
    group: 'settings',
    anchor: 'nav-stations',
    // In the sidebar, which is a drawer below the `md` breakpoint.
    minWidth: 768,
    requires: [Permission.KOT_READ],
    title: 'Kitchen and bar displays',
    description:
      'Open these on the kitchen and bar screens. Tickets arrive the moment an order is sent; cooks mark them preparing, ready and complete.',
  },
  // ---- Finish ---------------------------------------------------------------------------------
  {
    id: 'done',
    group: 'finish',
    title: 'That’s the tour',
    description:
      'Your next steps are in the Getting started checklist at the bottom right. Each item has a Show me guide and ticks itself off once you’ve done it. You can replay this tour from there too.',
  },
];

/** Whether the role can open the page a stop lives on (pages outside the sidebar are open). */
function canSeePage(href: string | undefined, can: (permission: Permission) => boolean): boolean {
  if (!href) return true;
  const item = NAV_ITEMS.find((candidate) => candidate.href === href);
  return !item || isNavItemVisible(item, can);
}

/**
 * The stops this role sees, in tour order. Empty when it sees no service or manage page (a
 * kitchen or bar station role): settings alone isn't worth a tour.
 */
export function visibleTourStops(
  can: (permission: Permission) => boolean,
  viewportWidth: number = Number.POSITIVE_INFINITY,
): TourStop[] {
  const stops = TOUR_STOPS.filter(
    (stop) =>
      canSeePage(stop.href, can) &&
      (stop.requires ?? []).every((permission) => can(permission)) &&
      viewportWidth >= (stop.minWidth ?? 0),
  );
  return stops.some((stop) => stop.group === 'service' || stop.group === 'manage') ? stops : [];
}

/** driver.js steps for the role's stops. */
export function buildTourSteps(
  can: (permission: Permission) => boolean,
  translate: (message: string) => string = (message) => message,
  viewportWidth: number = Number.POSITIVE_INFINITY,
): DriveStep[] {
  return visibleTourStops(can, viewportWidth).map((stop): DriveStep => {
    const element = stop.anchor ? `[data-tour="${stop.anchor}"]` : undefined;
    const data: TourStepData = { stopId: stop.id, ...(stop.href && { href: stop.href }) };
    return {
      ...(element && { element }),
      data,
      popover: {
        title: translate(stop.title),
        description: translate(stop.description),
      },
    };
  });
}
