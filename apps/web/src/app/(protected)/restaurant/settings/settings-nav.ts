import { Permission } from '@rms/permissions';

export const SETTINGS_PATH = '/restaurant/settings';

export type SettingsNavItem = {
  label: string;
  segment: string;
  permission?: Permission;
};

type SettingsNavGroup = {
  label: string;
  items: readonly (SettingsNavItem & { tabs?: readonly SettingsNavItem[] })[];
};

export const SETTINGS_NAV_GROUPS: readonly SettingsNavGroup[] = [
  {
    label: 'Account',
    items: [
      { label: 'Profile', segment: 'profile' },
      { label: 'Security', segment: 'security' },
    ],
  },
  {
    label: 'Restaurant',
    items: [
      { label: 'General', segment: 'general', permission: Permission.SETTINGS_READ },
      { label: 'WhatsApp', segment: 'whatsapp', permission: Permission.SETTINGS_READ },
      {
        label: 'Team & roles',
        segment: 'team',
        tabs: [
          { label: 'Team', segment: 'team', permission: Permission.USER_READ },
          { label: 'Roles', segment: 'roles', permission: Permission.ROLE_READ },
        ],
      },
    ],
  },
  {
    label: 'Service setup',
    items: [
      {
        label: 'Floor',
        segment: 'dining-sections',
        tabs: [
          {
            label: 'Dining sections',
            segment: 'dining-sections',
            permission: Permission.SETTINGS_READ,
          },
          { label: 'Tables', segment: 'tables', permission: Permission.SETTINGS_READ },
          { label: 'Floor board', segment: 'floor-board', permission: Permission.SETTINGS_READ },
        ],
      },
      { label: 'Menu categories', segment: 'menu-categories', permission: Permission.MENU_READ },
      { label: 'Peg sizes', segment: 'peg-sizes', permission: Permission.SETTINGS_READ },
      { label: 'QR ordering', segment: 'qr-ordering', permission: Permission.SETTINGS_READ },
      { label: 'Void reasons', segment: 'void-reasons', permission: Permission.SETTINGS_READ },
    ],
  },
  {
    label: 'Billing',
    items: [
      { label: 'Payments', segment: 'payments', permission: Permission.SETTINGS_READ },
      { label: 'Tax & discounts', segment: 'tax-discounts', permission: Permission.SETTINGS_READ },
      {
        label: 'Thermal printing',
        segment: 'printing',
        permission: Permission.SETTINGS_READ,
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
    label: 'Waste',
    items: [
      {
        label: 'Waste policy',
        segment: 'waste-policy',
        permission: Permission.WASTE_SETTINGS,
      },
      {
        label: 'Waste reasons',
        segment: 'waste-reasons',
        permission: Permission.WASTE_SETTINGS,
      },
    ],
  },
  {
    label: 'Loss Detective',
    items: [
      { label: 'Loss Detective', segment: 'loss-detective', permission: Permission.LOSS_READ },
    ],
  },
];
