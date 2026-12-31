import { Feature } from '@rms/entitlements';
import { Permission } from '@rms/permissions';
import {
  BookOpen,
  LayoutGrid,
  type LucideIcon,
  Receipt,
  Store,
  Trash2,
  UserRound,
  Users,
} from 'lucide-react';

export const SETTINGS_PATH = '/restaurant/settings';
export const PLANS_PATH = `${SETTINGS_PATH}/plans`;

export type SettingsNavItem = {
  label: string;
  segment: string;
  permission?: Permission;
  /** Hidden (not locked) when the restaurant's package doesn't include this module. */
  feature?: Feature;
};

/** A card on the Settings home; its items are also the tabs on each of its pages. */
export type SettingsNavGroup = {
  id: 'account' | 'restaurant' | 'team' | 'floor' | 'menu' | 'billing' | 'waste';
  label: string;
  icon: LucideIcon;
  /** Background of the card's icon circle. */
  iconClassName: string;
  items: readonly SettingsNavItem[];
};

export const SETTINGS_NAV_GROUPS: readonly SettingsNavGroup[] = [
  {
    // Reached from the profile card on the Settings home, not from a card of links.
    id: 'account',
    label: 'Your account',
    icon: UserRound,
    iconClassName: '',
    items: [
      { label: 'Profile', segment: 'profile' },
      { label: 'Security', segment: 'security' },
    ],
  },
  {
    id: 'restaurant',
    label: 'Restaurant',
    icon: Store,
    iconClassName: 'bg-[#b45309]',
    items: [
      { label: 'General', segment: 'general', permission: Permission.SETTINGS_READ },
      {
        label: 'WhatsApp',
        segment: 'whatsapp',
        permission: Permission.SETTINGS_READ,
        feature: Feature.WHATSAPP,
      },
      { label: 'Plans and billing', segment: 'plans', permission: Permission.SUBSCRIPTION_READ },
    ],
  },
  {
    id: 'team',
    label: 'Team and access',
    icon: Users,
    iconClassName: 'bg-[#3f6b8c]',
    items: [
      { label: 'Team', segment: 'team', permission: Permission.USER_READ },
      { label: 'Roles', segment: 'roles', permission: Permission.ROLE_READ },
    ],
  },
  {
    id: 'floor',
    label: 'Floor and tables',
    icon: LayoutGrid,
    iconClassName: 'bg-[#4d7352]',
    items: [
      {
        label: 'Dining sections',
        segment: 'dining-sections',
        permission: Permission.SETTINGS_READ,
      },
      { label: 'Tables', segment: 'tables', permission: Permission.SETTINGS_READ },
      { label: 'Floor board', segment: 'floor-board', permission: Permission.SETTINGS_READ },
      {
        label: 'QR ordering',
        segment: 'qr-ordering',
        permission: Permission.SETTINGS_READ,
        feature: Feature.QR_ORDERING,
      },
    ],
  },
  {
    id: 'menu',
    label: 'Menu and orders',
    icon: BookOpen,
    iconClassName: 'bg-[#8a4b6b]',
    items: [
      { label: 'Menu categories', segment: 'menu-categories', permission: Permission.MENU_READ },
      { label: 'Peg sizes', segment: 'peg-sizes', permission: Permission.SETTINGS_READ },
      { label: 'Order dispatch', segment: 'dispatch', permission: Permission.SETTINGS_READ },
      {
        label: 'Void reasons',
        segment: 'void-reasons',
        permission: Permission.SETTINGS_READ,
        feature: Feature.VOID_CONTROLS,
      },
    ],
  },
  {
    id: 'billing',
    label: 'Billing and payments',
    icon: Receipt,
    iconClassName: 'bg-[#8a6a12]',
    items: [
      { label: 'Payments', segment: 'payments', permission: Permission.SETTINGS_READ },
      { label: 'Tax & discounts', segment: 'tax-discounts', permission: Permission.SETTINGS_READ },
      {
        label: 'Thermal printing',
        segment: 'printing',
        permission: Permission.SETTINGS_READ,
        feature: Feature.THERMAL_PRINTING,
      },
      {
        label: 'Cancellation reasons',
        segment: 'cancellation-reasons',
        permission: Permission.SETTINGS_READ,
      },
      { label: 'Day closing', segment: 'day-closing', permission: Permission.SETTINGS_READ },
    ],
  },
  {
    id: 'waste',
    label: 'Waste and losses',
    icon: Trash2,
    iconClassName: 'bg-[#7a4a35]',
    items: [
      {
        label: 'Waste policy',
        segment: 'waste-policy',
        permission: Permission.WASTE_SETTINGS,
        feature: Feature.WASTE,
      },
      {
        label: 'Waste reasons',
        segment: 'waste-reasons',
        permission: Permission.WASTE_SETTINGS,
        feature: Feature.WASTE,
      },
      {
        label: 'Loss Detective',
        segment: 'loss-detective',
        permission: Permission.LOSS_READ,
        feature: Feature.LOSS_DETECTIVE,
      },
    ],
  },
];

/** The groups the user can open: hidden items are dropped, then groups with nothing left. */
export function visibleSettingsGroups(
  can: (permission: Permission) => boolean,
  has: (feature: Feature) => boolean,
): SettingsNavGroup[] {
  return SETTINGS_NAV_GROUPS.map((group) => ({
    ...group,
    items: group.items.filter(
      (item) => (!item.permission || can(item.permission)) && (!item.feature || has(item.feature)),
    ),
  })).filter((group) => group.items.length > 0);
}

/** Looks in the full catalog, whatever the role: some pages open without a visible link. */
export function findSettingsItem(segment: string): SettingsNavItem | undefined {
  return SETTINGS_NAV_GROUPS.flatMap((group) => group.items).find(
    (item) => item.segment === segment,
  );
}
