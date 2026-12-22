import type { SetupChecklistResponse } from '@rms/api-contract';
import { Feature } from '@rms/entitlements';
import { Permission } from '@rms/permissions';

/** A short "Show me" guide: open the page, then point at one control (or a centred card). */
export type ChecklistGuide = {
  href: string;
  /** `data-tour` id to highlight; none = a centred card. */
  anchor?: string;
  title: string;
  description: string;
};

export type ChecklistEntry = {
  id: string;
  group: 'setup' | 'service' | 'learn';
  title: string;
  description: string;
  done: boolean;
  /** Replays the product tour instead of showing a guide. */
  replaysTour?: true;
  /** The tour was left halfway: this item continues it from that step. */
  resumeAt?: { step: number; total: number };
  guide?: ChecklistGuide;
};

type ChecklistDefinition = Omit<ChecklistEntry, 'done'> & {
  /** The role must hold all of these to see the item. */
  requires: readonly Permission[];
  /** The restaurant's package must include this module (REST-167); hidden otherwise. */
  feature?: Feature;
  isDone: (data: SetupChecklistResponse) => boolean;
};

/** Setup items keep the rules of the old dashboard card: for roles that can edit the menu. */
const SETUP = [Permission.MENU_WRITE] as const;

const DEFINITIONS: readonly ChecklistDefinition[] = [
  {
    id: 'details',
    group: 'setup',
    requires: SETUP,
    title: 'Add your restaurant details',
    description: 'Address and GST number, printed on every bill.',
    isDone: (data) => data.details,
    guide: {
      href: '/restaurant/settings/general',
      title: 'Restaurant details',
      description:
        'Fill in your address and GST number here, then save. They appear on your bills and receipts.',
    },
  },
  {
    id: 'floor',
    group: 'setup',
    requires: SETUP,
    title: 'Set up your floor',
    description: 'Dining sections and tables, so you can seat guests.',
    isDone: (data) => data.floor,
    guide: {
      href: '/restaurant/settings/tables',
      title: 'Floor and tables',
      description:
        'Add your dining sections, then the tables in each with their seats. They appear on the floor board right away.',
    },
  },
  {
    id: 'menu',
    group: 'setup',
    requires: SETUP,
    title: 'Add your menu',
    description: 'The dishes and prices you sell.',
    isDone: (data) => data.menu,
    guide: {
      href: '/menu/items',
      anchor: 'menu-add',
      title: 'Add your first dish',
      description:
        'Add a dish with its price and category. Have a printed menu? Import from photo reads it for you.',
    },
  },
  {
    id: 'inventory',
    group: 'setup',
    requires: SETUP,
    feature: Feature.INVENTORY,
    title: 'Add your ingredients',
    description: 'Stock items your recipes use.',
    isDone: (data) => data.inventory,
    guide: {
      href: '/inventory',
      anchor: 'inventory-views',
      title: 'Your ingredients',
      description:
        'Add ingredients one by one, import a CSV, or scan a supplier invoice to add them with their costs.',
    },
  },
  {
    id: 'team',
    group: 'setup',
    requires: SETUP,
    title: 'Invite your team',
    description: 'Accounts for your managers, captains and kitchen.',
    isDone: (data) => data.team,
    guide: {
      href: '/restaurant/settings/team',
      title: 'Invite your team',
      description:
        'Add each person with their role. They get an email to set their password and see only what their role allows.',
    },
  },
  {
    id: 'recipes',
    group: 'setup',
    requires: SETUP,
    // Recipes deduct stock, so they belong to the inventory module.
    feature: Feature.INVENTORY,
    title: 'Add recipes to your dishes',
    description: 'Recipes track stock as dishes sell and give you food cost.',
    // Recipes only count once there's a menu to give recipes to.
    isDone: (data) => data.menu && data.missingRecipeCount === 0,
    guide: {
      href: '/menu/items',
      anchor: 'menu-categories',
      title: 'Add recipes',
      description:
        'Open a dish and add its recipe: the ingredients and quantities one plate uses. Dishes without a recipe are flagged in the sidebar.',
    },
  },
  {
    id: 'reservation',
    group: 'service',
    requires: [Permission.RESERVATION_WRITE],
    title: 'Take a reservation',
    description: 'Book a table for a guest.',
    isDone: (data) => data.firstReservation,
    guide: {
      href: '/reservations',
      anchor: 'reservations-new',
      title: 'New reservation',
      description: 'Enter the guest’s name, phone, party size and time, then save.',
    },
  },
  {
    id: 'order',
    group: 'service',
    requires: [Permission.ORDER_WRITE],
    title: 'Start an order',
    description: 'Seat a table and add its first dishes.',
    isDone: (data) => data.firstOrder,
    guide: {
      href: '/dashboard',
      anchor: 'page-title',
      title: 'Start an order',
      description:
        'On the floor board, tap a table and choose Start order (seat a walk-in first if it’s free). Then add dishes from the menu.',
    },
  },
  {
    id: 'kot',
    group: 'service',
    requires: [Permission.ORDER_WRITE],
    title: 'Send an order to the kitchen',
    description: 'Turn an order into tickets for each station.',
    isDone: (data) => data.firstKot,
    guide: {
      href: '/orders',
      anchor: 'orders-title',
      title: 'Send to kitchen',
      description:
        'Open a table’s order and press Send to kitchen. Each station gets a ticket (KOT) on its kitchen or bar display.',
    },
  },
  {
    id: 'bill',
    group: 'service',
    requires: [Permission.PAYMENT_WRITE],
    title: 'Close your first bill',
    description: 'Generate a bill and record its payment.',
    isDone: (data) => data.firstPaidBill,
    guide: {
      href: '/billing',
      anchor: 'billing-title',
      title: 'Close a bill',
      description:
        'From a served order, press Generate bill. Record the payment by cash, card or UPI, and the bill closes and the table frees up.',
    },
  },
];

const TOUR_ITEM = {
  id: 'tour',
  group: 'learn',
  title: 'Take the product tour',
  description: 'A walk through every page you use.',
  replaysTour: true,
} as const;

/**
 * The checklist for a role: setup and first-service items it has the permissions for, done from
 * what exists in the restaurant, plus the product tour when the role has one. Empty when the role
 * has nothing to do (no checklist at all).
 */
export function buildChecklistItems(
  can: (permission: Permission) => boolean,
  has: (feature: Feature) => boolean,
  data: SetupChecklistResponse,
  tour: {
    available: boolean;
    done: boolean;
    /** Where the user left an unfinished tour, if they did. */
    progress?: { step: number; total: number } | null;
  },
): ChecklistEntry[] {
  const items: ChecklistEntry[] = DEFINITIONS.filter(
    (item) =>
      item.requires.every((permission) => can(permission)) && (!item.feature || has(item.feature)),
  ).map(({ requires: _requires, feature: _feature, isDone, ...item }) => ({
    ...item,
    done: isDone(data),
  }));
  if (tour.available) {
    // Closing the tour halfway marks it seen, but the item only ticks once it's finished.
    items.push(
      tour.progress
        ? {
            ...TOUR_ITEM,
            title: 'Continue the product tour',
            description: 'Pick up where you stopped.',
            resumeAt: { step: tour.progress.step, total: tour.progress.total },
            done: false,
          }
        : { ...TOUR_ITEM, done: tour.done },
    );
  }
  // A lone tour item isn't a checklist: the tour itself already ran on the first visit.
  return items.some((item) => !item.replaysTour) ? items : [];
}
