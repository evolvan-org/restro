import type { Feature } from '@rms/entitlements';
import { Permission } from '@rms/permissions';

import { canSeePage } from '@/components/ProductTour/tour-stops';

/** A tip pinned to a feature the user hasn't tried yet. */
export type FeatureHint = {
  id: string;
  /** `data-tour` id of the control the dot sits on. */
  anchor: string;
  /** The page it lives on, for the permission check (none = in the app shell). */
  href?: string;
  /** The role must hold all of these. */
  requires?: readonly Permission[];
  title: string;
  description: string;
};

export const FEATURE_HINTS: readonly FeatureHint[] = [
  {
    id: 'help-menu',
    anchor: 'help-menu',
    title: 'Help is one click away',
    description:
      'Continue or replay the product tour, take just one part of it, bring these tips back, or reach support.',
  },
  {
    id: 'menu-import',
    anchor: 'menu-import',
    href: '/menu/items',
    requires: [Permission.MENU_WRITE, Permission.MENU_SCAN],
    title: 'Import a menu from a photo',
    description:
      'Snap your printed menu and Restro reads every dish and price for you to check, instead of typing them in.',
  },
  {
    id: 'inventory-scan',
    anchor: 'inventory-scan',
    href: '/inventory',
    requires: [Permission.INVENTORY_SCAN_INVOICE],
    title: 'Scan supplier invoices',
    description:
      'Photograph an invoice to receive the stock and update ingredient costs in one go.',
  },
  {
    id: 'loss',
    anchor: 'loss-sections',
    href: '/inventory/loss',
    title: 'Find where stock goes',
    description:
      'After two stock counts, Loss Detective compares them with sales, receipts and voids and flags what’s missing.',
  },
  {
    id: 'tasks-assign',
    anchor: 'tasks-assign',
    href: '/operating-tasks',
    requires: [Permission.TASK_MANAGE],
    title: 'Never miss a daily check',
    description:
      'Assign opening, closing, cleaning, temperature and expiry checks so they get done and recorded.',
  },
  {
    id: 'waste-log',
    anchor: 'waste-log',
    href: '/waste',
    requires: [Permission.WASTE_LOG],
    title: 'Log waste with a photo',
    description: 'Two taps from your phone: a photo and a reason, recorded against stock.',
  },
  {
    id: 'feedback',
    anchor: 'feedback-customize',
    href: '/guest-feedback',
    title: 'Ask guests what matters',
    description: 'Choose the questions guests answer after their meal from the QR menu.',
  },
];

/** The tips this role (and plan) can use that the user hasn't seen or tried yet. */
export function visibleFeatureHints(
  can: (permission: Permission) => boolean,
  has: (feature: Feature) => boolean,
  dismissed: ReadonlySet<string>,
): FeatureHint[] {
  return FEATURE_HINTS.filter(
    (hint) =>
      !dismissed.has(hint.id) &&
      canSeePage(hint.href, can, has) &&
      (hint.requires ?? []).every((permission) => can(permission)),
  );
}

const dismissedKey = (userId: string): string => `rms-hints-dismissed:${userId}`;

export function readDismissedHints(userId: string): Set<string> {
  try {
    const raw = window.localStorage.getItem(dismissedKey(userId));
    const ids: unknown = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(ids) ? ids.filter((id) => typeof id === 'string') : []);
  } catch {
    return new Set();
  }
}

export function writeDismissedHints(userId: string, ids: ReadonlySet<string>): void {
  try {
    if (ids.size) window.localStorage.setItem(dismissedKey(userId), JSON.stringify([...ids]));
    else window.localStorage.removeItem(dismissedKey(userId));
  } catch {
    // Storage unavailable: tips just come back next visit.
  }
}
