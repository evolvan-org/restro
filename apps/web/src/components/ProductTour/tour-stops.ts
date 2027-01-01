import { Feature } from '@rms/entitlements';
import { Permission } from '@rms/permissions';
import type { DriveStep } from 'driver.js';

import { isNavItemVisible, NAV_ITEMS } from '@/components/AppSidebar/navigation';

import { renderTourInstruction, renderTourPreview, type TourPreviewId } from './previews';

/** The parts of the tour a user can take on their own; `finish` closes every tour. */
export type TourSection = 'service' | 'manage' | 'settings';
export type TourGroup = TourSection | 'finish';

export const TOUR_SECTIONS: readonly { id: TourSection; label: string; description: string }[] = [
  {
    id: 'service',
    label: 'Running service',
    description: 'Floor, orders, QR orders, reservations, billing and waste',
  },
  {
    id: 'manage',
    label: 'Managing the restaurant',
    description: 'Checks, menu, inventory, losses, margins and feedback',
  },
  { id: 'settings', label: 'Settings', description: 'Your restaurant setup and station displays' },
];

/** Rough reading time per stop, for the welcome screen's estimates. */
const SECONDS_PER_STOP = 8;

/**
 * An interactive stop: the user clicks the real control, the panel it opens is explained, then the
 * tour closes it again. Nothing is saved.
 */
export type TourInteraction = {
  /** Selector of the panel the control opens. */
  panel: string;
  /** How the tour closes the panel: Escape, or a button inside it. */
  close: 'escape' | { button: string };
  title: string;
  description: string;
};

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
  /** The restaurant's package must include this module (on top of seeing its page). */
  feature?: Feature;
  /** Left out below this viewport width (px), where its control is hidden by the layout. */
  minWidth?: number;
  title: string;
  description: string;
  /** An animation shown above the text. */
  preview?: TourPreviewId;
  interaction?: TourInteraction;
};

/**
 * What every step carries, read by the tour: the page to open before moving, and for interactive
 * stops whether this is the "click it" step (`action`) or the opened panel (`panel`).
 */
export type TourStepData = {
  stopId: string;
  href?: string;
  kind?: 'action' | 'panel';
  panel?: string;
  close?: TourInteraction['close'];
};

/**
 * The product tour, in order: the service loop first, then running the restaurant, then settings.
 * Stops only point at controls that are always on the page; anything that needs data (table
 * tiles, orders, bills) is explained in the text instead.
 */
export const TOUR_STOPS: readonly TourStop[] = [
  // ---- Service --------------------------------------------------------------------------------
  {
    id: 'floor',
    preview: 'floor',
    group: 'service',
    href: '/dashboard',
    anchor: 'page-title',
    title: 'Floor board',
    description:
      'Your live floor. Each tile is a table with its status and how long it has been seated. Tap a free table to seat guests, or a busy one to open its order. Owners and managers can switch to Reporting for today’s numbers.',
  },
  {
    id: 'floor-walk-in',
    interaction: {
      panel: '[data-slot="sheet-content"]',
      close: 'escape',
      title: 'The walk-in panel',
      description:
        'Pick the table and the party size, then seat them. The table turns occupied and its timer starts. We’ll close this for you; nothing is saved.',
    },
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
    preview: 'attention',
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
    preview: 'orders',
    group: 'service',
    href: '/orders',
    anchor: 'orders-title',
    title: 'Orders',
    description:
      'An order starts from a table: open it from the floor board and add dishes. Send to kitchen creates a ticket (KOT) for each station. Once the food is served, Generate bill. Every order is listed here.',
  },
  {
    id: 'qr-orders',
    preview: 'qr',
    group: 'service',
    href: '/qr-orders',
    anchor: 'qr-orders-title',
    title: 'QR orders',
    description:
      'Guests can order from the QR code on their table. Each round waits here until you review it, then Approve & send to kitchen or reject it. Turn on notifications so you never miss one.',
  },
  {
    id: 'reservations',
    preview: 'reservations',
    group: 'service',
    href: '/reservations',
    anchor: 'reservations-tabs',
    title: 'Reservations',
    description:
      'Bookings for the day, filtered by status. Move between days to plan ahead; when guests arrive, seat them on a table.',
  },
  {
    id: 'reservations-new',
    interaction: {
      panel: 'aside[aria-label="New reservation"]',
      close: { button: '[aria-label="Close form"]' },
      title: 'Booking a table',
      description:
        'Guest name, phone, party size, date and time, and a table if you want one. Book reservation saves it to that day’s list. We’ll close this for you; nothing is saved.',
    },
    group: 'service',
    href: '/reservations',
    anchor: 'reservations-new',
    requires: [Permission.RESERVATION_WRITE],
    title: 'Take a booking',
    description: 'Add a reservation with the guest’s name, phone, party size and time.',
  },
  {
    id: 'billing',
    preview: 'billing',
    group: 'service',
    href: '/billing',
    anchor: 'billing-title',
    title: 'Billing',
    description:
      'Bills are generated from a table’s order. Record the payment by cash, card or UPI, split it or add a tip; paying closes the bill and frees the table. Here you see revenue by table for any period.',
  },
  {
    id: 'waste',
    preview: 'waste',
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
    preview: 'tasks',
    group: 'manage',
    href: '/operating-tasks',
    anchor: 'tasks-title',
    title: 'Operating checks',
    description:
      'Daily opening, closing, cleaning, temperature and expiry checks. Staff record each outcome; exceptions stay open until someone resolves them.',
  },
  {
    id: 'tasks-assign',
    interaction: {
      panel: '[data-slot="dialog-content"]',
      close: 'escape',
      title: 'Assigning a check',
      description:
        'Choose the type of check, who does it, when it’s due and any instructions. It then shows in their list of checks. We’ll close this for you; nothing is saved.',
    },
    group: 'manage',
    href: '/operating-tasks',
    anchor: 'tasks-assign',
    requires: [Permission.TASK_MANAGE],
    title: 'Assign a check',
    description: 'Create a check, choose who does it and when.',
  },
  {
    id: 'menu',
    preview: 'menu',
    group: 'manage',
    href: '/menu/items',
    anchor: 'menu-categories',
    title: 'Menu',
    description:
      'Your dishes by category, with prices, variants and add-ons. Changes show at once on orders and the guest QR menu.',
  },
  {
    id: 'menu-add',
    interaction: {
      panel: '[data-slot="sheet-content"]',
      close: 'escape',
      title: 'A new dish',
      description:
        'Name, price, category and variants, plus the recipe that deducts stock as it sells. Once saved, the dish is live on orders and the QR menu. We’ll close this for you; nothing is saved.',
    },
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
    feature: Feature.AI_SCANS,
    title: 'Import from a photo',
    description: 'Snap your printed menu and Restro reads the dishes and prices for you to check.',
  },
  {
    id: 'inventory',
    preview: 'inventory',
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
    feature: Feature.AI_SCANS,
    title: 'Scan a supplier invoice',
    description:
      'Photograph an invoice to receive the stock and update ingredient costs in one step.',
  },
  {
    id: 'loss',
    preview: 'loss',
    group: 'manage',
    href: '/inventory/loss',
    anchor: 'loss-sections',
    title: 'Loss Detective',
    description:
      'Compares your stock counts with what recipes, receipts and voids say you should have, and opens a case when stock goes missing.',
  },
  {
    id: 'margins',
    preview: 'margins',
    group: 'manage',
    href: '/margins',
    anchor: 'margins-title',
    title: 'Margins',
    description:
      'Food cost and margin per dish, worked out from each recipe and your latest ingredient prices.',
  },
  {
    id: 'feedback',
    preview: 'feedback',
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
    preview: 'settings',
    group: 'settings',
    href: '/restaurant/settings',
    anchor: 'settings-nav',
    title: 'Settings',
    description:
      'Your profile and security, restaurant details, team and roles, floor and tables, taxes, printing, QR ordering and more. Each section shows only what your role can change.',
  },
  {
    id: 'stations',
    preview: 'stations',
    group: 'settings',
    anchor: 'nav-stations',
    // The account row at the foot of the sidebar, which is a drawer below the `md` breakpoint.
    minWidth: 768,
    requires: [Permission.KOT_READ],
    title: 'Kitchen and bar displays',
    description:
      'Open them from your account menu, on the kitchen and bar screens. Tickets arrive the moment an order is sent; cooks mark them preparing, ready and complete.',
  },
  // ---- Finish ---------------------------------------------------------------------------------
  {
    id: 'done',
    preview: 'done',
    group: 'finish',
    title: 'You’re ready for service',
    description:
      'Your next steps are in the Getting started checklist at the bottom right; each item has a Show me guide. Replay this tour, or just one part of it, any time from the ? menu at the top.',
  },
];

/**
 * Whether the user can open the page a stop lives on: the role holds its permission and the
 * package includes its module (pages outside the sidebar are open).
 */
export function canSeePage(
  href: string | undefined,
  can: (permission: Permission) => boolean,
  has: (feature: Feature) => boolean,
): boolean {
  if (!href) return true;
  const item = NAV_ITEMS.find((candidate) => candidate.href === href);
  return !item || isNavItemVisible(item, can, has);
}

export type TourOptions = {
  /** Only these sections (plus the closing card); all of the role's sections when omitted. */
  sections?: readonly TourSection[];
  /** Viewport width in px: stops whose control the layout hides at this width are left out. */
  viewportWidth?: number;
};

/**
 * The stops this role sees, in tour order. Empty when it sees no service or manage page (a
 * kitchen or bar station role): settings alone isn't worth a tour.
 */
export function visibleTourStops(
  can: (permission: Permission) => boolean,
  has: (feature: Feature) => boolean,
  { sections, viewportWidth = Number.POSITIVE_INFINITY }: TourOptions = {},
): TourStop[] {
  const stops = TOUR_STOPS.filter(
    (stop) =>
      canSeePage(stop.href, can, has) &&
      (stop.requires ?? []).every((permission) => can(permission)) &&
      (!stop.feature || has(stop.feature)) &&
      viewportWidth >= (stop.minWidth ?? 0),
  );
  if (!stops.some((stop) => stop.group === 'service' || stop.group === 'manage')) return [];
  return sections
    ? stops.filter((stop) => stop.group === 'finish' || sections.includes(stop.group))
    : stops;
}

export type TourSectionSummary = {
  id: TourSection;
  label: string;
  description: string;
  stops: number;
  minutes: number;
};

/** The sections this role's tour has, with stop counts and a rough time each, for the welcome screen. */
export function tourSections(
  can: (permission: Permission) => boolean,
  has: (feature: Feature) => boolean,
  viewportWidth?: number,
): TourSectionSummary[] {
  const stops = visibleTourStops(can, has, { viewportWidth });
  return TOUR_SECTIONS.flatMap((section) => {
    const count = stops.filter((stop) => stop.group === section.id).length;
    return count
      ? [
          {
            ...section,
            stops: count,
            minutes: Math.max(1, Math.round((count * SECONDS_PER_STOP) / 60)),
          },
        ]
      : [];
  });
}

/**
 * driver.js steps for the role's stops. An interactive stop becomes two steps: "click the real
 * control" (it advances when clicked) and the panel that control opens.
 */
export function buildTourSteps(
  can: (permission: Permission) => boolean,
  has: (feature: Feature) => boolean,
  translate: (message: string) => string = (message) => message,
  options: TourOptions = {},
): DriveStep[] {
  return visibleTourStops(can, has, options).flatMap((stop): DriveStep[] => {
    const element = stop.anchor ? `[data-tour="${stop.anchor}"]` : undefined;
    const base: TourStepData = { stopId: stop.id, ...(stop.href && { href: stop.href }) };
    const preview = stop.preview;
    const instruction = stop.interaction
      ? translate('Click the highlighted button to try it.')
      : undefined;
    const main: DriveStep = {
      ...(element && { element }),
      data: stop.interaction ? { ...base, kind: 'action' } : base,
      popover: {
        title: translate(stop.title),
        description: translate(stop.description),
        onPopoverRender: (popover) => {
          renderTourPreview(popover, preview);
          renderTourInstruction(popover, instruction);
        },
        ...(stop.interaction && { nextBtnText: translate('Skip') }),
      },
    };
    if (!stop.interaction) return [main];

    const { panel, close, title, description } = stop.interaction;
    const panelStep: DriveStep = {
      element: panel,
      data: { ...base, kind: 'panel', panel, close } satisfies TourStepData,
      popover: {
        title: translate(title),
        description: translate(description),
        onPopoverRender: (popover) => {
          renderTourPreview(popover);
          renderTourInstruction(popover);
        },
      },
    };
    return [main, panelStep];
  });
}
