import type { Permission } from '@rms/permissions';
import type { DriveStep } from 'driver.js';

import { isNavItemVisible, NAV_ITEMS, type NavItem } from '@/components/AppSidebar/navigation';

type Stop = NonNullable<NavItem['tour']>;

const COPY: Record<Stop, { title: string; description: string }> = {
  floor: {
    title: 'Floor board',
    description:
      'Your live floor: see every table’s status, seat guests and follow each table through service.',
  },
  orders: {
    title: 'Orders',
    description: 'Take orders, send them to the kitchen and track every order until it’s billed.',
  },
  menu: {
    title: 'Menu items',
    description:
      'Add and edit dishes, prices, variants and recipes. Changes show on orders and the guest QR menu.',
  },
};

const WELCOME = {
  title: 'Welcome to Restro',
  description: 'A quick look at where things are. It takes under a minute.',
};

/** Added on narrow screens, where the sidebar is a drawer and there's nothing to highlight. */
const DRAWER_HINT = 'Find it in the ☰ menu.';

/**
 * The welcome tour for a role: a welcome card, then one stop per tour-tagged sidebar item the role
 * can see, in sidebar order. Empty when the role sees none of them (no tour at all). On a wide
 * layout each stop highlights its sidebar item; on a narrow one it is a centred card.
 */
export function buildTourSteps(
  can: (permission: Permission) => boolean,
  wideLayout: boolean,
  translate: (message: string) => string = (message) => message,
): DriveStep[] {
  const stops = NAV_ITEMS.flatMap((item) =>
    item.tour && isNavItemVisible(item, can) ? [item.tour] : [],
  );
  if (stops.length === 0) return [];

  return [
    { popover: { title: translate(WELCOME.title), description: translate(WELCOME.description) } },
    ...stops.map((stop): DriveStep => ({
      ...(wideLayout && { element: `[data-tour="nav-${stop}"]` }),
      popover: {
        title: translate(COPY[stop].title),
        description: wideLayout
          ? translate(COPY[stop].description)
          : `${translate(COPY[stop].description)} ${translate(DRAWER_HINT)}`,
        side: 'right',
        align: 'start',
      },
    })),
  ];
}
